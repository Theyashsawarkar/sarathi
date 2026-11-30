/**
 * Music on the laptop: every MPRIS player (nāda, browsers, Spotify, mpv…)
 * through `playerctl --all-players --follow`, which prints a line whenever a
 * player's track or status changes (D-Bus PropertiesChanged; no polling).
 * A play session is one stretch of one track playing: it ends when the track
 * changes, the player pauses or stops, or the player goes away. One event per
 * session: source "music", kind "play".
 */
import { Batcher } from "./batch.js";
import { type SpawnFn, Supervisor, which } from "./proc.js";
import type { Clock, Log, Sink, SourceEvent, Timers, Watcher, WatcherStatus } from "./types.js";

const FIELDS = [
  "{{playerName}}",
  "{{status}}",
  "{{artist}}",
  "{{title}}",
  "{{album}}",
  "{{mpris:length}}",
  "{{xesam:url}}",
];
export const PLAYERCTL_ARGS = [
  "--all-players",
  "--follow",
  "metadata",
  "--format",
  FIELDS.join("\t"),
];

export interface PlayerLine {
  player: string;
  status: "Playing" | "Paused" | "Stopped";
  artist: string;
  title: string;
  album: string;
  lengthUs: number | null;
  url: string;
}

/** One line of playerctl's output, or null when it isn't one. */
export function parsePlayerLine(line: string): PlayerLine | null {
  const f = line.split("\t");
  if (f.length < 7) return null;
  const [player, status, artist, title, album, length, ...url] = f as [
    string,
    string,
    string,
    string,
    string,
    string,
    ...string[],
  ];
  if (!player || !["Playing", "Paused", "Stopped"].includes(status)) return null;
  const n = Number(length);
  return {
    player,
    status: status as PlayerLine["status"],
    artist: artist.trim(),
    title: title.trim(),
    album: album.trim(),
    lengthUs: length && Number.isFinite(n) && n > 0 ? n : null,
    url: cleanUrl(url.join("\t")),
  };
}

/** Streaming URLs carry signed, expiring query strings: keep only the address. */
export function cleanUrl(u: string): string {
  const s = u.trim();
  if (/^https?:\/\//i.test(s)) {
    const q = s.search(/[?#]/);
    return q < 0 ? s : s.slice(0, q);
  }
  return s;
}

interface Open {
  key: string;
  line: PlayerLine;
  since: number;
}

const trackKey = (l: PlayerLine) => `${l.artist}\u0000${l.title}\u0000${l.album}`;

/**
 * Turns player lines into play sessions. Pure apart from the clock passed in:
 * `feed` and `closeAll` return the sessions that just ended.
 */
export class MusicSessions {
  private open = new Map<string, Open>();
  constructor(private readonly minMs = 3_000) {}

  feed(l: PlayerLine, now: number): SourceEvent[] {
    const out: SourceEvent[] = [];
    const cur = this.open.get(l.player);
    const key = trackKey(l);
    if (cur && (cur.key !== key || l.status !== "Playing")) {
      this.open.delete(l.player);
      const e = this.end(cur, now);
      if (e) out.push(e);
    }
    if (l.status === "Playing" && l.title && !this.open.has(l.player))
      this.open.set(l.player, { key, line: l, since: now });
    else if (l.status === "Playing" && this.open.has(l.player)) {
      // the same track: keep the start, take any metadata that arrived late
      const o = this.open.get(l.player)!;
      o.line = { ...l, lengthUs: l.lengthUs ?? o.line.lengthUs, url: l.url || o.line.url };
    }
    return out;
  }

  /** Ends every open session (the player list went away, or the watcher stops). */
  closeAll(now: number): SourceEvent[] {
    const out: SourceEvent[] = [];
    for (const o of this.open.values()) {
      const e = this.end(o, now);
      if (e) out.push(e);
    }
    this.open.clear();
    return out;
  }

  get playing(): number {
    return this.open.size;
  }

  private end(o: Open, now: number): SourceEvent | null {
    let ms = Math.max(0, now - o.since);
    // a track can't be heard for longer than it lasts (a lost "stopped", a loop): cap it
    if (o.line.lengthUs) ms = Math.min(ms, Math.round(o.line.lengthUs / 1000) + 30_000);
    if (ms < this.minMs) return null;
    return {
      source: "music",
      kind: "play",
      at: new Date(o.since),
      endAt: new Date(o.since + ms),
      data: {
        player: o.line.player,
        artist: o.line.artist,
        title: o.line.title,
        album: o.line.album,
        lengthUs: o.line.lengthUs,
        url: o.line.url,
        listenedMs: ms,
      },
    };
  }
}

export interface MusicWatcherOpts {
  sink: Sink;
  log?: Log;
  spawn?: SpawnFn;
  clock?: Clock;
  timers?: Timers;
  env?: NodeJS.ProcessEnv;
  /** Finds a program; defaults to a PATH lookup. */
  which?: (cmd: string) => string | null;
}

export class MusicWatcher implements Watcher {
  readonly name = "music";
  private sessions = new MusicSessions();
  private batch: Batcher;
  private sup: Supervisor | null = null;
  private why: string | undefined;
  private last: Date | undefined;
  private count = 0;

  constructor(private readonly o: MusicWatcherOpts) {
    this.batch = new Batcher(o.sink, {
      log: (m) => o.log?.(`music: ${m}`),
      ...(o.timers ? { timers: o.timers } : {}),
    });
  }

  private now() {
    return (this.o.clock ?? Date.now)();
  }

  private emit(list: SourceEvent[]) {
    if (!list.length) return;
    this.count += list.length;
    this.last = list.at(-1)!.at;
    this.batch.push(...list);
  }

  start() {
    const find = this.o.which ?? ((c: string) => which(c, this.o.env));
    if (!find("playerctl")) {
      this.why = "playerctl isn't installed";
      this.o.log?.("music: off (playerctl isn't installed)");
      return;
    }
    this.why = undefined;
    this.sup = new Supervisor({
      cmd: "playerctl",
      args: PLAYERCTL_ARGS,
      ...(this.o.env ? { env: this.o.env } : {}),
      onLine: (line) => this.line(line),
      onExit: () => this.emit(this.sessions.closeAll(this.now())),
      ...(this.o.spawn ? { spawn: this.o.spawn } : {}),
      ...(this.o.timers ? { timers: this.o.timers } : {}),
      ...(this.o.clock ? { clock: this.o.clock } : {}),
      log: (m) => this.o.log?.(`music: ${m}`),
    });
    this.sup.start();
  }

  /** One line from playerctl (public for tests). */
  line(line: string) {
    const p = parsePlayerLine(line);
    if (p) this.emit(this.sessions.feed(p, this.now()));
  }

  async stop() {
    this.sup?.stop();
    this.emit(this.sessions.closeAll(this.now()));
    await this.batch.flush();
  }

  /** Writes what is queued now (tests, and the daemon before it exits). */
  flush() {
    return this.batch.flush();
  }

  status(): WatcherStatus {
    const s = this.sup?.state;
    return {
      name: this.name,
      state: !this.sup ? "off" : s === "running" ? "on" : s === "waiting" ? "restarting" : "off",
      ...(this.why ? { why: this.why } : {}),
      ...(this.sup && this.sessions.playing ? { why: `${this.sessions.playing} playing` } : {}),
      events: this.count,
      ...(this.last ? { lastAt: this.last.toISOString() } : {}),
    };
  }
}
