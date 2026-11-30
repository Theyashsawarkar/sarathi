/**
 * Sārathi's emit client for TypeScript / Node (one file, no dependencies).
 * Copy it into a tool. Fire and forget: it never throws, never blocks, and
 * does nothing when Sārathi isn't running.
 *
 *   import { emit } from "./emit.js";
 *   emit("darshan", "open", { file: "notes.pdf", pages: 12 });
 *
 * Events in the same tick go together on one connection. The socket is
 * $SARATHI_EMIT_SOCKET, else $XDG_RUNTIME_DIR/sarathi/emit.sock. See
 * docs/emit.md in the Sārathi repo for what each tool should send.
 */
import { connect } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

export interface EmitEvent {
  source: string;
  kind: string;
  /** when it happened (default: now) */
  at?: Date | string;
  /** when it ended, for things with a duration */
  endAt?: Date | string;
  data?: Record<string, unknown>;
}

export function emitSocket(env: NodeJS.ProcessEnv = process.env): string {
  if (env.SARATHI_EMIT_SOCKET) return env.SARATHI_EMIT_SOCKET;
  if (env.XDG_RUNTIME_DIR) return join(env.XDG_RUNTIME_DIR, "sarathi", "emit.sock");
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local/state"), "sarathi", "run", "emit.sock");
}

let queue: string[] = [];
let scheduled = false;

function line(e: EmitEvent): string | null {
  try {
    const iso = (t: Date | string | undefined) => (t instanceof Date ? t.toISOString() : t);
    return `${JSON.stringify({
      source: e.source,
      kind: e.kind,
      at: iso(e.at) ?? new Date().toISOString(),
      ...(e.endAt ? { endAt: iso(e.endAt) } : {}),
      data: e.data ?? {},
    })}\n`;
  } catch {
    return null; // data that can't be JSON: dropped
  }
}

function flush(): void {
  scheduled = false;
  const body = queue.join("");
  queue = [];
  if (!body) return;
  try {
    const s = connect(emitSocket());
    s.on("error", () => s.destroy());
    s.setTimeout(1000, () => s.destroy());
    s.on("connect", () => s.end(body));
    s.unref();
  } catch {
    // Sārathi is off, or the path is wrong: nothing to do.
  }
}

/** Sends one event (fire and forget). */
export function emit(
  source: string,
  kind: string,
  data: Record<string, unknown> = {},
  at?: Date,
): void {
  emitEvent({ source, kind, data, ...(at ? { at } : {}) });
}

export function emitEvent(e: EmitEvent): void {
  const l = line(e);
  if (!l || queue.length > 1000) return;
  queue.push(l);
  if (!scheduled) {
    scheduled = true;
    setImmediate(flush).unref?.();
  }
}
