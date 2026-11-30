/**
 * Batches events into few writes: a flush after `ms` from the first queued
 * event, or at once when `max` are waiting. A failed write keeps the events
 * for the next try (up to `keep`, oldest dropped first), so a database
 * restart loses nothing short.
 */
import { type Log, realTimers, type Sink, type SourceEvent, type Timers } from "./types.js";

export class Batcher {
  private queue: SourceEvent[] = [];
  private timer: unknown = null;
  private flushing: Promise<void> | null = null;
  written = 0;

  constructor(
    private readonly sink: Sink,
    private readonly opts: {
      ms?: number;
      max?: number;
      keep?: number;
      log?: Log;
      timers?: Timers;
    } = {},
  ) {}

  push(...list: SourceEvent[]) {
    if (!list.length) return;
    this.queue.push(...list);
    const keep = this.opts.keep ?? 20_000;
    if (this.queue.length > keep) this.queue.splice(0, this.queue.length - keep);
    if (this.queue.length >= (this.opts.max ?? 100)) void this.flush();
    else if (this.timer === null) {
      const t = this.opts.timers ?? realTimers;
      this.timer = t.set(() => {
        this.timer = null;
        void this.flush();
      }, this.opts.ms ?? 5_000);
    }
  }

  get pending() {
    return this.queue.length;
  }

  /** Writes everything queued; resolves when done (never throws). */
  async flush(): Promise<void> {
    if (this.flushing) await this.flushing;
    if (!this.queue.length) return;
    if (this.timer !== null) {
      (this.opts.timers ?? realTimers).clear(this.timer);
      this.timer = null;
    }
    const batch = this.queue.splice(0);
    this.flushing = (async () => {
      try {
        for (let i = 0; i < batch.length; i += 500) await this.sink(batch.slice(i, i + 500));
        this.written += batch.length;
      } catch (e) {
        this.opts.log?.(`write failed, ${batch.length} events kept: ${String(e)}`);
        this.queue.unshift(...batch);
        if (this.timer === null) {
          const t = this.opts.timers ?? realTimers;
          this.timer = t.set(() => {
            this.timer = null;
            void this.flush();
          }, 30_000);
        }
      }
    })();
    await this.flushing;
    this.flushing = null;
  }
}
