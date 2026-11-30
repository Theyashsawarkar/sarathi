/**
 * The emit socket: every Vayu tool sends events to Sārathi as they happen.
 * `$XDG_RUNTIME_DIR/sarathi/emit.sock` (0600, in a 0700 folder) takes
 * newline-delimited JSON `{ source, kind, at?, endAt?, data }`; each line is
 * checked (names, sizes, times) and good ones go to `events` in batches.
 * Nothing is answered: clients send and go (docs/emit.md, clients/).
 */
import { chmodSync, existsSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { prepareSocketDir, socketIsDead } from "../mcpSocket.js";
import { type EmitEvent, MAX_LINE, parseEmitLine } from "./emit/parse.js";
import type { Feature } from "./types.js";

export function emitSocketPath(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SARATHI_EMIT_SOCKET) return env.SARATHI_EMIT_SOCKET;
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, "sarathi", "emit.sock");
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "sarathi", "run", "emit.sock");
}

/** A connection may send this many events a minute; more are dropped. */
export const PER_MINUTE = 1200;
const BATCH = 500;
const FLUSH_MS = 1000;
const MAX_CONNECTIONS = 64;

export interface EmitStats {
  socket: string | null;
  received: number;
  stored: number;
  rejected: number;
  lastError: string | null;
  bySource: Record<string, { count: number; lastAt: string }>;
}

export interface EmitServer {
  stats: EmitStats;
  /** stores what's buffered now */
  flush: () => Promise<void>;
  stop: () => Promise<void>;
}

/** Listens on `path`; `sink` stores a batch. Resolves once listening (or with why not). */
export async function startEmitServer(
  path: string,
  sink: (list: EmitEvent[]) => Promise<unknown>,
  log: (m: string) => void = () => {},
  now: () => Date = () => new Date(),
): Promise<EmitServer> {
  const stats: EmitStats = {
    socket: null,
    received: 0,
    stored: 0,
    rejected: 0,
    lastError: null,
    bySource: {},
  };
  let buf: EmitEvent[] = [];
  let timer: NodeJS.Timeout | null = null;
  let writing: Promise<void> = Promise.resolve();
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    const list = buf;
    buf = [];
    if (!list.length) return writing;
    writing = writing.then(async () => {
      try {
        await sink(list);
        stats.stored += list.length;
      } catch (e) {
        stats.lastError = `couldn't store ${list.length} events: ${String(e)}`;
        log(`emit: ${stats.lastError}`);
      }
    });
    return writing;
  };
  const take = (e: EmitEvent) => {
    buf.push(e);
    let s = stats.bySource[e.source];
    if (!s) {
      s = { count: 0, lastAt: "" };
      stats.bySource[e.source] = s;
    }
    s.count++;
    s.lastAt = e.at.toISOString();
    if (buf.length >= BATCH) void flush();
    else if (!timer) {
      timer = setTimeout(() => void flush(), FLUSH_MS);
      timer.unref();
    }
  };

  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    if (sockets.size >= MAX_CONNECTIONS) return socket.destroy();
    sockets.add(socket);
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("close", () => sockets.delete(socket));
    // Idle connections are closed: tools send and go.
    socket.setTimeout(60_000, () => socket.destroy());
    let pending = "";
    let skipping = false;
    let windowStart = Date.now();
    let inWindow = 0;
    const line = (l: string) => {
      if (!l.trim()) return;
      stats.received++;
      if (Date.now() - windowStart > 60_000) {
        windowStart = Date.now();
        inWindow = 0;
      }
      if (++inWindow > PER_MINUTE) {
        stats.rejected++;
        stats.lastError = "a client sent too fast";
        return;
      }
      const r = parseEmitLine(l, now());
      if ("error" in r) {
        stats.rejected++;
        stats.lastError = r.error;
        return;
      }
      take(r);
    };
    socket.on("data", (chunk: string) => {
      let s = pending + chunk;
      pending = "";
      for (;;) {
        const nl = s.indexOf("\n");
        if (nl < 0) break;
        const l = s.slice(0, nl);
        s = s.slice(nl + 1);
        if (skipping) skipping = false;
        else line(l);
      }
      if (s.length > MAX_LINE) {
        // a line too long: drop it up to its newline
        stats.rejected++;
        stats.lastError = "line too long";
        skipping = true;
        s = "";
      }
      pending = s;
    });
    socket.on("end", () => {
      if (pending && !skipping) line(pending);
      pending = "";
      socket.end();
    });
  });

  const wrong = prepareSocketDir(path);
  if (wrong) {
    stats.lastError = wrong.replace("MCP", "emit");
    log(`no emit socket: ${stats.lastError}`);
  } else {
    if (existsSync(path)) {
      if (await socketIsDead(path)) rmSync(path, { force: true });
      else {
        stats.lastError = `${path} is in use`;
        log(`no emit socket: ${stats.lastError}`);
      }
    }
    if (!stats.lastError)
      await new Promise<void>((resolve) => {
        const old = process.umask(0o177);
        server.once("error", (e) => {
          process.umask(old);
          stats.lastError = String(e);
          log(`no emit socket: ${String(e)}`);
          resolve();
        });
        server.listen(path, () => {
          process.umask(old);
          chmodSync(path, 0o600);
          stats.socket = path;
          resolve();
        });
      });
  }

  return {
    stats,
    flush,
    stop: async () => {
      for (const s of sockets) s.destroy();
      await new Promise<void>((r) => (stats.socket ? server.close(() => r()) : r()));
      if (stats.socket) rmSync(stats.socket, { force: true });
      await flush();
    },
  };
}

let running: EmitServer | null = null;

export const emit: Feature = {
  name: "emit",
  async start(ctx) {
    if (process.env.SARATHI_EMIT === "off") return;
    running = await startEmitServer(emitSocketPath(), (list) => ctx.store.addEvents(list), ctx.log);
    if (running.stats.socket) ctx.log(`emit socket for Vayu tools: ${running.stats.socket}`);
    const r = running;
    return async () => {
      await r.stop();
      running = null;
    };
  },
  routes(app) {
    app.get("/api/emit/status", (c) =>
      c.json(running?.stats ?? { socket: null, received: 0, stored: 0, rejected: 0, bySource: {} }),
    );
  },
  cli(program) {
    program
      .command("emit")
      .description("Send one event to the running daemon's emit socket (as a Vayu tool would)")
      .argument("<source>", "the tool, e.g. darshan")
      .argument("<kind>", "what happened, e.g. open")
      .argument("[data]", "a JSON object", "{}")
      .action(async (source: string, kind: string, data: string) => {
        const { connect } = await import("node:net");
        const line = `${JSON.stringify({ source, kind, at: new Date().toISOString(), data: JSON.parse(data) })}\n`;
        await new Promise<void>((resolve) => {
          const s = connect(emitSocketPath());
          s.on("error", (e) => {
            console.error(`Sārathi isn't listening: ${e.message}`);
            process.exitCode = 1;
            resolve();
          });
          s.on("connect", () => s.end(line, () => resolve()));
        });
      });
  },
};
