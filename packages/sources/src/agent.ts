/**
 * Agent chats: the user's prompts and the agent's text replies from Claude
 * Code transcripts (`~/.claude/projects/<project>/<session>.jsonl`, and each
 * vesha profile's `projects`) and Codex sessions (`~/.codex/sessions/**`).
 * Files are watched with inotify (fs.watch); only new bytes are read, from a
 * byte offset kept per file in a small state file, so a restart never imports
 * twice. Tool calls, tool results, thinking and other records are skipped.
 * One event per message: source "agent", kind "user" or "assistant".
 */
import { type FSWatcher, watch as fsWatch, readdirSync, realpathSync, statSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { Batcher } from "./batch.js";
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

export const MAX_TEXT = 4_000;
/** Lines longer than this are blobs (pasted images, huge outputs): never parsed. */
export const MAX_LINE = 1_000_000;

/** What a file has told us so far (Codex puts the session and model in early lines). */
export interface FileMeta {
  sessionId?: string;
  project?: string;
  model?: string;
}

export interface AgentMessage {
  kind: "user" | "assistant";
  at: Date;
  text: string;
  sessionId: string | null;
  /** The folder the session started in (sessions that `cd` around stay one project). */
  project: string | null;
  /** Where the agent was when this message came. */
  cwd?: string;
  model: string | null;
  uuid?: string;
}

const truncate = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

/** "-home-yash-personal-sarathi" → "/home/yash/personal/sarathi" (lossy: dashes in names). */
export function decodeProjectDir(dir: string): string {
  return dir.startsWith("-") ? dir.replace(/-/g, "/") : dir;
}

const textOf = (content: unknown): string | null => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const c of content)
    if (c && typeof c === "object" && (c as { type?: unknown }).type === "text") {
      const t = (c as { text?: unknown }).text;
      if (typeof t === "string") parts.push(t);
    }
  return parts.length ? parts.join("\n") : null;
};

/** Noise that comes as a "user" line but isn't something the user wrote. */
const NOT_TYPED = [/^\[Request interrupted/, /^<local-command-/, /^<task-notification>/];

/**
 * One Claude Code transcript line → a message, or null. `projectDir` names the
 * folder; `meta` remembers the session's first folder across lines.
 */
export function parseClaudeLine(
  line: string,
  projectDir: string,
  meta: FileMeta = {},
): AgentMessage | null {
  if (line.length > MAX_LINE || !line.includes('"message"')) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const type = o.type;
  if (type !== "user" && type !== "assistant") return null;
  const cwd = typeof o.cwd === "string" ? o.cwd : undefined;
  if (cwd && !meta.project) meta.project = cwd;
  if (o.isMeta || o.isSidechain || o.isCompactSummary) return null;
  const origin = o.origin as { kind?: unknown } | undefined;
  if (type === "user" && origin && origin.kind !== "human") return null;
  const m = o.message as { role?: unknown; content?: unknown; model?: unknown } | undefined;
  if (!m) return null;
  const raw = textOf(m.content)?.trim();
  if (!raw) return null;
  if (type === "user" && NOT_TYPED.some((r) => r.test(raw))) return null;
  const at = new Date(typeof o.timestamp === "string" ? o.timestamp : Number.NaN);
  if (Number.isNaN(at.getTime())) return null;
  const model = typeof m.model === "string" && m.model !== "<synthetic>" ? m.model : null;
  if (type === "assistant" && m.model === "<synthetic>") return null; // Claude Code's own notices
  return {
    kind: type,
    at,
    text: truncate(raw),
    sessionId: typeof o.sessionId === "string" ? o.sessionId : null,
    project: meta.project ?? cwd ?? decodeProjectDir(projectDir),
    ...(cwd ? { cwd } : {}),
    model,
    ...(typeof o.uuid === "string" ? { uuid: o.uuid } : {}),
  };
}

/**
 * One Codex rollout line → a message, or null. Codex writes the session id and
 * folder (`session_meta`) and the model (`turn_context`) on their own lines, so
 * `meta` carries them across lines (and across restarts, in the state file).
 */
export function parseCodexLine(line: string, meta: FileMeta): AgentMessage | null {
  if (line.length > MAX_LINE) return null;
  let o: { timestamp?: unknown; type?: unknown; payload?: Record<string, unknown> };
  try {
    o = JSON.parse(line);
  } catch {
    return null;
  }
  const p = o.payload ?? {};
  if (o.type === "session_meta") {
    if (typeof p.id === "string") meta.sessionId = p.id;
    if (typeof p.cwd === "string") meta.project = p.cwd;
    return null;
  }
  if (o.type === "turn_context") {
    if (typeof p.model === "string") meta.model = p.model;
    if (typeof p.cwd === "string") meta.project = p.cwd;
    return null;
  }
  if (o.type !== "event_msg") return null;
  const kind = p.type === "user_message" ? "user" : p.type === "agent_message" ? "assistant" : null;
  const text = typeof p.message === "string" ? p.message.trim() : "";
  if (!kind || !text) return null;
  const at = new Date(typeof o.timestamp === "string" ? o.timestamp : Number.NaN);
  if (Number.isNaN(at.getTime())) return null;
  return {
    kind,
    at,
    text: truncate(text),
    sessionId: meta.sessionId ?? null,
    project: meta.project ?? null,
    model: meta.model ?? null,
  };
}

export const toEvent = (agent: string, m: AgentMessage): SourceEvent => ({
  source: "agent",
  kind: m.kind,
  at: m.at,
  data: {
    agent,
    project: m.project,
    ...(m.cwd && m.cwd !== m.project ? { cwd: m.cwd } : {}),
    sessionId: m.sessionId,
    text: m.text,
    model: m.model,
    ...(m.uuid ? { uuid: m.uuid } : {}),
  },
});

/** Where transcripts live: one root per agent folder. */
export interface Root {
  agent: "claude" | "codex";
  dir: string;
}

/** Every Claude config folder's projects (main, vesha profiles, CLAUDE_CONFIG_DIR) and Codex. */
export function defaultRoots(env: NodeJS.ProcessEnv = process.env): Root[] {
  const home = env.HOME ?? homedir();
  const claude = [join(home, ".claude", "projects")];
  if (env.CLAUDE_CONFIG_DIR) claude.push(join(env.CLAUDE_CONFIG_DIR, "projects"));
  const state = env.XDG_STATE_HOME ?? join(home, ".local", "state");
  const share = env.XDG_DATA_HOME ?? join(home, ".local", "share");
  for (const base of [join(state, "vesha", "profiles"), join(share, "vesha", "profiles")]) {
    try {
      for (const p of readdirSync(base)) claude.push(join(base, p, "projects"));
    } catch {}
  }
  const roots: Root[] = [];
  const seen = new Set<string>();
  const add = (agent: Root["agent"], dir: string) => {
    let real: string;
    try {
      real = realpathSync(dir);
      if (!statSync(real).isDirectory()) return;
    } catch {
      return;
    }
    if (seen.has(real)) return; // vesha links each profile's history to ~/.claude/projects
    seen.add(real);
    roots.push({ agent, dir: real });
  };
  for (const d of claude) add("claude", d);
  add("codex", join(env.CODEX_HOME ?? join(home, ".codex"), "sessions"));
  return roots;
}

export function defaultStatePath(env: NodeJS.ProcessEnv = process.env): string {
  const state = env.XDG_STATE_HOME ?? join(env.HOME ?? homedir(), ".local", "state");
  return join(state, "sarathi", "agents.json");
}

interface FileState extends FileMeta {
  offset: number;
  ino: number;
}

interface StateFile {
  version: 1;
  files: Record<string, FileState>;
}

export interface AgentWatcherOpts {
  sink: Sink;
  log?: Log;
  roots?: Root[];
  statePath?: string;
  clock?: Clock;
  timers?: Timers;
  /** History older than this isn't imported on the first run (default 30 days). */
  backfillDays?: number;
  /** Set false in tests to read only on `scan()`. */
  watch?: boolean;
}

export class AgentWatcher implements Watcher {
  readonly name = "agent";
  private state: StateFile = { version: 1, files: {} };
  private batch: Batcher;
  private watchers: FSWatcher[] = [];
  private pending = new Map<string, unknown>();
  private reading = new Map<string, Promise<void>>();
  private saveTimer: unknown = null;
  private roots: Root[] = [];
  private running = false;
  private count = 0;
  private last: Date | undefined;
  private why: string | undefined;

  constructor(private readonly o: AgentWatcherOpts) {
    this.batch = new Batcher(o.sink, {
      log: (m) => o.log?.(`agent: ${m}`),
      ...(o.timers ? { timers: o.timers } : {}),
    });
  }

  private now() {
    return (this.o.clock ?? Date.now)();
  }
  private get timers() {
    return this.o.timers ?? realTimers;
  }
  private get statePath() {
    return this.o.statePath ?? defaultStatePath();
  }

  async start() {
    this.running = true;
    this.roots = this.o.roots ?? defaultRoots();
    if (!this.roots.length) {
      this.why = "no Claude Code or Codex history found";
      this.o.log?.(`agent: off (${this.why})`);
      return;
    }
    try {
      const s = JSON.parse(await readFile(this.statePath, "utf8")) as StateFile;
      if (s?.version === 1 && s.files) this.state = s;
    } catch {}
    if (this.o.watch !== false) for (const r of this.roots) this.watchRoot(r);
    await this.scan();
  }

  /** Reads every transcript's new lines (on start, and after a watch error). */
  async scan() {
    for (const r of this.roots) {
      for (const f of await listFiles(r)) await this.read(r, f);
    }
    await this.saveState();
  }

  private watchRoot(r: Root) {
    try {
      const w = fsWatch(r.dir, { recursive: true, persistent: false }, (_ev, name) => {
        if (!name) return;
        const file = join(r.dir, name.toString());
        if (!isTranscript(r, file)) return;
        this.soon(r, file);
      });
      w.on("error", (e) => {
        this.o.log?.(`agent: watch ${r.dir} failed: ${e.message}`);
        w.close();
        this.watchers = this.watchers.filter((x) => x !== w);
        const t = this.timers.set(() => {
          if (!this.running) return;
          this.watchRoot(r);
          void this.scan();
        }, 30_000);
        void t;
      });
      this.watchers.push(w);
    } catch (e) {
      this.o.log?.(`agent: can't watch ${r.dir}: ${String(e)}`);
    }
  }

  /** A file changed: read it shortly (writes come in bursts). */
  private soon(r: Root, file: string) {
    if (this.pending.has(file)) return;
    this.pending.set(
      file,
      this.timers.set(() => {
        this.pending.delete(file);
        void this.read(r, file).then(() => this.saveSoon());
      }, 300),
    );
  }

  private saveSoon() {
    if (this.saveTimer !== null) return;
    this.saveTimer = this.timers.set(() => {
      this.saveTimer = null;
      void this.saveState();
    }, 2_000);
  }

  /** Reads one file from its offset; one read at a time per file. */
  read(r: Root, file: string): Promise<void> {
    const prev = this.reading.get(file) ?? Promise.resolve();
    const next = prev
      .then(() => this.readNow(r, file))
      .catch((e) => {
        this.o.log?.(`agent: ${basename(file)}: ${String(e)}`);
      });
    this.reading.set(file, next);
    void next.then(() => {
      if (this.reading.get(file) === next) this.reading.delete(file);
    });
    return next;
  }

  private async readNow(r: Root, file: string) {
    let st: Awaited<ReturnType<typeof stat>>;
    try {
      st = await stat(file);
    } catch {
      delete this.state.files[file];
      return;
    }
    const cutoff = this.now() - (this.o.backfillDays ?? 30) * 86_400_000;
    let fs = this.state.files[file];
    if (!fs || fs.ino !== st.ino || st.size < fs.offset) {
      // new to us (or replaced): old history is skipped whole
      fs = { offset: 0, ino: st.ino };
      if (st.mtimeMs < cutoff) fs.offset = st.size;
      this.state.files[file] = fs;
    }
    if (st.size <= fs.offset) return;
    const out: SourceEvent[] = [];
    const project = basename(dirname(file));
    const fh = await open(file, "r");
    try {
      let pos = fs.offset;
      let carry = Buffer.alloc(0);
      const chunk = Buffer.alloc(4 * 1024 * 1024);
      while (pos < st.size) {
        const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, st.size - pos), pos);
        if (!bytesRead) break;
        pos += bytesRead;
        let buf = carry.length
          ? Buffer.concat([carry, chunk.subarray(0, bytesRead)])
          : chunk.subarray(0, bytesRead);
        let nl = buf.indexOf(10);
        let consumed = 0;
        while (nl >= 0) {
          const line = buf.toString("utf8", consumed, nl);
          const m =
            r.agent === "claude" ? parseClaudeLine(line, project, fs) : parseCodexLine(line, fs);
          if (m && m.at.getTime() >= cutoff) out.push(toEvent(r.agent, m));
          consumed = nl + 1;
          nl = buf.indexOf(10, consumed);
        }
        buf = buf.subarray(consumed);
        fs.offset = pos - buf.length;
        // a line still being written stays for next time; a giant one is skipped past
        carry = buf.length > MAX_LINE * 4 ? Buffer.alloc(0) : Buffer.from(buf);
        if (buf.length > MAX_LINE * 4) fs.offset = pos;
        if (out.length >= 500) this.emit(out.splice(0));
      }
    } finally {
      await fh.close();
    }
    this.emit(out);
  }

  private emit(list: SourceEvent[]) {
    if (!list.length) return;
    this.count += list.length;
    for (const e of list) if (!this.last || e.at > this.last) this.last = e.at;
    this.batch.push(...list);
  }

  private async saveState() {
    await this.batch.flush();
    if (this.batch.pending) return; // not written yet: keep the old offsets
    try {
      await mkdir(dirname(this.statePath), { recursive: true });
      const tmp = `${this.statePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
      await writeFile(tmp, JSON.stringify(this.state), { mode: 0o600 });
      await rename(tmp, this.statePath);
    } catch (e) {
      this.o.log?.(`agent: can't save state: ${String(e)}`);
    }
  }

  /**
   * The offsets are saved only after the events are written: a crash between
   * the two re-reads (duplicates) rather than losing lines.
   */
  async stop() {
    this.running = false;
    for (const w of this.watchers) w.close();
    this.watchers = [];
    for (const t of this.pending.values()) this.timers.clear(t);
    this.pending.clear();
    if (this.saveTimer !== null) this.timers.clear(this.saveTimer);
    this.saveTimer = null;
    await Promise.all(this.reading.values());
    await this.saveState();
  }

  flush() {
    return this.batch.flush();
  }

  status(): WatcherStatus {
    return {
      name: this.name,
      state: !this.running || !this.roots.length ? "off" : "on",
      ...(this.why
        ? { why: this.why }
        : this.roots.length
          ? {
              why: `${Object.keys(this.state.files).length} transcripts in ${this.roots.map((r) => r.dir).join(", ")}`,
            }
          : {}),
      events: this.count,
      ...(this.last ? { lastAt: this.last.toISOString() } : {}),
    };
  }
}

/** Claude: <root>/<project>/<session>.jsonl only (not subagents). Codex: any .jsonl below. */
export function isTranscript(r: Root, file: string): boolean {
  if (!file.endsWith(".jsonl")) return false;
  const rel = relative(r.dir, file);
  if (rel.startsWith("..")) return false;
  return r.agent === "claude" ? rel.split(sep).length === 2 : true;
}

async function listFiles(r: Root): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, depth: number) => {
    let ents: import("node:fs").Dirent[];
    try {
      ents = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = join(dir, e.name);
      if (e.isDirectory() && (r.agent === "codex" ? depth < 6 : depth < 1))
        await walk(p, depth + 1);
      else if (e.isFile() && isTranscript(r, p)) out.push(p);
    }
  };
  await walk(r.dir, 0);
  return out.sort();
}
