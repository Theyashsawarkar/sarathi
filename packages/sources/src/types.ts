/** What every watcher produces: one row of the events table. */
export interface SourceEvent {
  source: string;
  kind: string;
  at: Date;
  endAt?: Date;
  data: Record<string, unknown>;
}

/** Where events go (the daemon passes `store.addEvents`). */
export type Sink = (list: SourceEvent[]) => Promise<unknown>;

export type Log = (msg: string) => void;

/** Milliseconds since the epoch; injectable so tests control time. */
export type Clock = () => number;

/** Timers, injectable so tests can fire them by hand. */
export interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realTimers: Timers = {
  set: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clear: (h) => clearTimeout(h as NodeJS.Timeout),
};

/** A watcher's state, for `sarathi watch status`. */
export interface WatcherStatus {
  name: string;
  state: "on" | "off" | "starting" | "restarting";
  why?: string;
  events: number;
  lastAt?: string;
}

export interface Watcher {
  readonly name: string;
  start(): Promise<void> | void;
  stop(): Promise<void>;
  status(): WatcherStatus;
}
