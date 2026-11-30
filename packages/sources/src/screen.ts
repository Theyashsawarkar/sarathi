/**
 * Laptop screen time: sway's IPC (`swaymsg -t subscribe -m '["window"]'`)
 * tells us every focus change. A focus session is one stretch of one window
 * focused (with one title: a browser tab or an editor file switch starts a
 * new one). It ends on the next focus or title change, when its window
 * closes, or after 30 minutes with no window event at all (a timer armed
 * only by events; nothing polls), so a laptop left alone isn't counted.
 * One event per session: source "screen", kind "focus".
 */
import { existsSync, type FSWatcher, watch as fsWatch, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Batcher } from "./batch.js";
import { type SpawnFn, Supervisor, which } from "./proc.js";
import {
  type Clock,
  type Log,
  realTimers,
  type Sink,
  type SourceEvent,
  type Timers,
  type Watcher,
  type WatcherStatus,
} from "./types.js";

/**
 * Splits a stream of JSON values (pretty or compact, any line breaks) into
 * whole values, by tracking brace depth outside strings.
 */
export class JsonStream {
  private buf = "";
  private depth = 0;
  private inStr = false;
  private esc = false;
  constructor(private readonly onValue: (v: unknown) => void) {}

  push(chunk: string) {
    // buf, when kept, starts at the open value and has been scanned already
    let start = this.depth > 0 ? 0 : -1;
    const s = this.buf + chunk;
    const from = this.buf.length;
    for (let i = from; i < s.length; i++) {
      const c = s[i];
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (c === "\\") this.esc = true;
        else if (c === '"') this.inStr = false;
        continue;
      }
      if (c === '"') this.inStr = true;
      else if (c === "{" || c === "[") {
        if (this.depth === 0) start = i;
        this.depth++;
      } else if (c === "}" || c === "]") {
        this.depth--;
        if (this.depth === 0 && start >= 0) {
          const text = s.slice(start, i + 1);
          start = -1;
          try {
            this.onValue(JSON.parse(text));
          } catch {}
        }
        if (this.depth < 0) this.depth = 0;
      }
    }
    this.buf = this.depth > 0 && start >= 0 ? s.slice(start) : "";
    if (this.buf.length > 8_000_000) {
      this.buf = "";
      this.depth = 0;
      this.inStr = false;
    }
  }
}

export interface WindowEvent {
  change: string;
  id: number;
  app: string;
  appId: string | null;
  class: string | null;
  title: string;
  focused: boolean;
  pid: number | null;
}

/** Reads a sway window event (or null for anything else). */
export function parseWindowEvent(v: unknown): WindowEvent | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { change?: unknown; container?: Record<string, unknown> };
  const c = o.container;
  if (typeof o.change !== "string" || !c || typeof c !== "object") return null;
  const props = (c.window_properties ?? {}) as Record<string, unknown>;
  const appId = typeof c.app_id === "string" && c.app_id ? c.app_id : null;
  const cls = typeof props.class === "string" && props.class ? props.class : null;
  const title =
    (typeof c.name === "string" ? c.name : null) ??
    (typeof props.title === "string" ? props.title : "");
  return {
    change: o.change,
    id: typeof c.id === "number" ? c.id : -1,
    app: appId ?? cls ?? "unknown",
    appId,
    class: cls,
    title,
    focused: c.focused === true,
    pid: typeof c.pid === "number" ? c.pid : null,
  };
}

interface Focus {
  w: WindowEvent;
  since: number;
}

/**
 * Turns window events into focus sessions. Pure apart from the times passed
 * in; `feed`, `idle` and `closeAll` return the sessions that just ended.
 */
export class FocusSessions {
  private cur: Focus | null = null;
  constructor(private readonly minMs = 1_000) {}

  get current(): WindowEvent | null {
    return this.cur?.w ?? null;
  }

  feed(w: WindowEvent, now: number): SourceEvent[] {
    const out: SourceEvent[] = [];
    const cur = this.cur;
    const begin = () => {
      if (cur) push(out, this.end(cur, now));
      this.cur = { w, since: now };
    };
    switch (w.change) {
      case "focus":
        if (!cur || cur.w.id !== w.id || cur.w.title !== w.title) begin();
        break;
      case "title":
        // only the focused window's title matters; a new title is a new session
        if (w.focused && (!cur || cur.w.id === w.id) && cur?.w.title !== w.title) begin();
        break;
      case "close":
        if (cur && cur.w.id === w.id) {
          push(out, this.end(cur, now));
          this.cur = null;
        }
        break;
      default:
        // new, move, fullscreen_mode, urgent, mark…: a new focused window counts as focus
        if (w.focused && (!cur || cur.w.id !== w.id)) begin();
    }
    return out;
  }

  /** No window event for a long time: the session ends where the quiet began plus the cap. */
  idle(endAt: number): SourceEvent[] {
    const out: SourceEvent[] = [];
    if (this.cur) push(out, this.end(this.cur, endAt, true));
    this.cur = null;
    return out;
  }

  closeAll(now: number): SourceEvent[] {
    return this.idle(now);
  }

  private end(f: Focus, now: number, capped = false): SourceEvent | null {
    if (now - f.since < this.minMs) return null;
    return {
      source: "screen",
      kind: "focus",
      at: new Date(f.since),
      endAt: new Date(now),
      data: {
        app: f.w.app,
        appId: f.w.appId,
        class: f.w.class,
        title: f.w.title,
        ...(f.w.pid !== null ? { pid: f.w.pid } : {}),
        ...(capped ? { idleCapped: true } : {}),
      },
    };
  }
}

const push = (out: SourceEvent[], e: SourceEvent | null) => {
  if (e) out.push(e);
};

export interface ScreenWatcherOpts {
  sink: Sink;
  log?: Log;
  spawn?: SpawnFn;
  clock?: Clock;
  timers?: Timers;
  env?: NodeJS.ProcessEnv;
  which?: (cmd: string) => string | null;
  /** A session with no window event for this long ends (default 30 min). */
  idleMs?: number;
  /** Finds sway's IPC socket; defaults to `findSwaySocket`. */
  findSocket?: () => string | null;
}

const runtimeDir = (env: NodeJS.ProcessEnv) =>
  env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`;

/**
 * Sway's socket: SWAYSOCK when it still exists, else the newest
 * `sway-ipc.<uid>.<pid>.sock` in the runtime folder (sway restarted, or the
 * daemon started before sway shared its environment with systemd).
 */
export function findSwaySocket(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.SWAYSOCK && existsSync(env.SWAYSOCK)) return env.SWAYSOCK;
  const dir = runtimeDir(env);
  let best: { p: string; t: number } | null = null;
  try {
    for (const f of readdirSync(dir)) {
      if (!/^sway-ipc\.\d+\.\d+\.sock$/.test(f)) continue;
      const p = join(dir, f);
      const t = statSync(p).mtimeMs;
      if (!best || t > best.t) best = { p, t };
    }
  } catch {}
  return best?.p ?? null;
}

export const SWAYMSG_ARGS = ["-t", "subscribe", "-m", '["window"]'];

export class ScreenWatcher implements Watcher {
  readonly name = "screen";
  private sessions = new FocusSessions();
  private batch: Batcher;
  private sup: Supervisor | null = null;
  private why: string | undefined;
  private idleTimer: unknown = null;
  private lastEventAt = 0;
  private count = 0;
  private last: Date | undefined;
  private waiting: FSWatcher | null = null;

  constructor(private readonly o: ScreenWatcherOpts) {
    this.batch = new Batcher(o.sink, {
      log: (m) => o.log?.(`screen: ${m}`),
      ...(o.timers ? { timers: o.timers } : {}),
    });
  }

  private now() {
    return (this.o.clock ?? Date.now)();
  }
  private get timers() {
    return this.o.timers ?? realTimers;
  }

  private emit(list: SourceEvent[]) {
    if (!list.length) return;
    this.count += list.length;
    this.last = list.at(-1)!.at;
    this.batch.push(...list);
  }

  start() {
    const env = this.o.env ?? process.env;
    const find = this.o.which ?? ((c: string) => which(c, env));
    const sock = this.o.findSocket ?? (() => findSwaySocket(env));
    if (!find("swaymsg")) {
      this.why = "swaymsg isn't installed";
      this.o.log?.(`screen: off (${this.why})`);
      return;
    }
    if (!sock()) {
      this.why = "sway isn't running";
      this.o.log?.(`screen: off until sway starts`);
      // sway's socket appearing in the runtime folder starts the watcher (inotify, no polling)
      try {
        this.waiting = fsWatch(runtimeDir(env), { persistent: false }, (_e, f) => {
          if (!f || !String(f).startsWith("sway-ipc.") || !sock()) return;
          this.waiting?.close();
          this.waiting = null;
          this.begin(env, sock);
        });
        this.waiting.on("error", () => {});
      } catch {}
      return;
    }
    this.begin(env, sock);
  }

  private begin(env: NodeJS.ProcessEnv, sock: () => string | null) {
    this.why = undefined;
    const json = new JsonStream((v) => this.value(v));
    this.sup = new Supervisor({
      cmd: "swaymsg",
      args: () => {
        const s = sock();
        return s ? ["-s", s, ...SWAYMSG_ARGS] : null;
      },
      env,
      onLine: (line) => json.push(`${line}\n`),
      onExit: () => {
        this.disarm();
        this.emit(this.sessions.closeAll(this.now()));
      },
      ...(this.o.spawn ? { spawn: this.o.spawn } : {}),
      ...(this.o.timers ? { timers: this.o.timers } : {}),
      ...(this.o.clock ? { clock: this.o.clock } : {}),
      log: (m) => this.o.log?.(`screen: ${m}`),
    });
    this.sup.start();
  }

  /** One parsed JSON value from swaymsg (public for tests). */
  value(v: unknown) {
    const w = parseWindowEvent(v);
    if (!w) return;
    const now = this.now();
    this.lastEventAt = now;
    this.emit(this.sessions.feed(w, now));
    this.arm();
  }

  private disarm() {
    if (this.idleTimer !== null) this.timers.clear(this.idleTimer);
    this.idleTimer = null;
  }

  private arm() {
    this.disarm();
    if (!this.sessions.current) return;
    const ms = this.o.idleMs ?? 30 * 60_000;
    this.idleTimer = this.timers.set(() => {
      this.idleTimer = null;
      this.emit(this.sessions.idle(this.lastEventAt + ms));
    }, ms);
  }

  async stop() {
    this.waiting?.close();
    this.waiting = null;
    this.sup?.stop();
    this.disarm();
    this.emit(this.sessions.closeAll(this.now()));
    await this.batch.flush();
  }

  flush() {
    return this.batch.flush();
  }

  status(): WatcherStatus {
    const s = this.sup?.state;
    const cur = this.sessions.current;
    return {
      name: this.name,
      state: !this.sup ? "off" : s === "running" ? "on" : s === "waiting" ? "restarting" : "off",
      ...(this.why ? { why: this.why } : cur ? { why: `on ${cur.app}` } : {}),
      events: this.count,
      ...(this.last ? { lastAt: this.last.toISOString() } : {}),
    };
  }
}
