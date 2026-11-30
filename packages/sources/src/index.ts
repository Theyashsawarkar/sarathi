/**
 * Sākṣī (the witness): every watcher, started and stopped together. A
 * watcher that fails to start is logged and left off; nothing here throws
 * into the daemon.
 */
import { AgentWatcher, type AgentWatcherOpts } from "./agent.js";
import { MusicWatcher } from "./music.js";
import { ScreenWatcher } from "./screen.js";
import type { Log, Sink, Watcher, WatcherStatus } from "./types.js";

export * from "./agent.js";
export * from "./batch.js";
export * from "./music.js";
export * from "./proc.js";
export * from "./screen.js";
export * from "./types.js";

export const WATCHERS = ["music", "agent", "screen"] as const;

export class Sakshi {
  readonly watchers: Watcher[];

  constructor(
    sink: Sink,
    private readonly log: Log = () => {},
    opts: { only?: string[]; agent?: Partial<AgentWatcherOpts> } = {},
  ) {
    const all: Watcher[] = [
      new MusicWatcher({ sink, log }),
      new AgentWatcher({ sink, log, ...opts.agent }),
      new ScreenWatcher({ sink, log }),
    ];
    this.watchers = opts.only ? all.filter((w) => opts.only!.includes(w.name)) : all;
  }

  async start() {
    for (const w of this.watchers) {
      try {
        await w.start();
      } catch (e) {
        this.log(`${w.name}: didn't start: ${String(e)}`);
      }
    }
    this.log(
      `watchers: ${this.watchers.map((w) => `${w.name} ${w.status().state}`).join(", ") || "no watchers"}`,
    );
  }

  async stop() {
    await Promise.all(
      this.watchers.map((w) => w.stop().catch((e) => this.log(`${w.name}: ${String(e)}`))),
    );
  }

  status(): WatcherStatus[] {
    return this.watchers.map((w) => w.status());
  }
}
