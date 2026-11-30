/**
 * Runs a long-lived child (playerctl --follow, swaymsg subscribe) and feeds
 * its stdout to a handler line by line. When it exits it is started again
 * with a growing pause (1 s doubling to 60 s; back to 1 s after a minute of
 * running). Nothing here can throw into the daemon.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";
import type { Readable } from "node:stream";
import { type Clock, type Log, realTimers, type Timers } from "./types.js";

export interface ChildLike {
  stdout: Readable | null;
  stderr?: Readable | null;
  on(ev: "exit", fn: (code: number | null, signal: string | null) => void): unknown;
  on(ev: "error", fn: (e: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): unknown;
}

export type SpawnFn = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => ChildLike;

export const realSpawn: SpawnFn = (cmd, args, env) =>
  nodeSpawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], env: env ?? process.env });

/** The full path of a program on PATH, or null. */
export function which(cmd: string, env: NodeJS.ProcessEnv = process.env): string | null {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, cmd);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

/** Splits a byte stream into lines; a partial last line waits for its end. */
export class LineSplitter {
  private rest = "";
  constructor(private readonly onLine: (line: string) => void) {}
  push(chunk: Buffer | string) {
    const s = this.rest + chunk.toString();
    const parts = s.split("\n");
    this.rest = parts.pop() ?? "";
    if (this.rest.length > 4_000_000) this.rest = ""; // a runaway line
    for (const p of parts) this.onLine(p.endsWith("\r") ? p.slice(0, -1) : p);
  }
}

export interface SupervisorOpts {
  cmd: string;
  /** The arguments, or a function giving them at each start (null: can't start now, try later). */
  args: string[] | (() => string[] | null);
  env?: NodeJS.ProcessEnv;
  onLine: (line: string) => void;
  /** Called when the child is gone (exit or error), before any restart. */
  onExit?: () => void;
  spawn?: SpawnFn;
  timers?: Timers;
  clock?: Clock;
  log?: Log;
}

export class Supervisor {
  private child: ChildLike | null = null;
  private stopped = true;
  private backoff = 1_000;
  private startedAt = 0;
  private timer: unknown = null;
  restarts = 0;
  state: "running" | "waiting" | "stopped" = "stopped";

  constructor(private readonly o: SupervisorOpts) {}

  start() {
    this.stopped = false;
    this.run();
  }

  private run() {
    if (this.stopped) return;
    const spawn = this.o.spawn ?? realSpawn;
    const clock = this.o.clock ?? Date.now;
    let child: ChildLike;
    try {
      const args = typeof this.o.args === "function" ? this.o.args() : this.o.args;
      if (!args) throw new Error("not ready");
      child = spawn(this.o.cmd, args, this.o.env);
    } catch (e) {
      this.o.log?.(`${this.o.cmd}: ${String(e)}`);
      this.again();
      return;
    }
    this.child = child;
    this.state = "running";
    this.startedAt = clock();
    const lines = new LineSplitter((l) => {
      try {
        this.o.onLine(l);
      } catch (e) {
        this.o.log?.(`${this.o.cmd}: bad line: ${String(e)}`);
      }
    });
    child.stdout?.on("data", (c: Buffer) => lines.push(c));
    child.stderr?.on("data", () => {});
    let gone = false;
    const done = (why: string) => {
      if (gone) return;
      gone = true;
      if (this.child === child) this.child = null;
      try {
        this.o.onExit?.();
      } catch {}
      if (this.stopped) return;
      this.o.log?.(`${this.o.cmd} ${why}; again in ${Math.round(this.nextDelay() / 1000)} s`);
      this.again();
    };
    child.on("error", (e) => done(`failed: ${e.message}`));
    child.on("exit", (code, signal) => done(`exited (${signal ?? code})`));
  }

  private nextDelay() {
    const clock = this.o.clock ?? Date.now;
    if (clock() - this.startedAt > 60_000) this.backoff = 1_000;
    return this.backoff;
  }

  private again() {
    const delay = this.nextDelay();
    this.backoff = Math.min(this.backoff * 2, 60_000);
    this.state = "waiting";
    this.restarts++;
    const t = this.o.timers ?? realTimers;
    this.timer = t.set(() => {
      this.timer = null;
      this.run();
    }, delay);
  }

  stop() {
    this.stopped = true;
    this.state = "stopped";
    if (this.timer !== null) (this.o.timers ?? realTimers).clear(this.timer);
    this.timer = null;
    const c = this.child;
    this.child = null;
    try {
      c?.kill("SIGTERM");
    } catch {}
  }
}
