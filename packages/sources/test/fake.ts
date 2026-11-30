/** Fakes for the watchers: a child process with a writable stdout, and hand-fired timers. */
import { PassThrough } from "node:stream";
import type { ChildLike } from "../src/proc.js";
import type { Timers } from "../src/types.js";

export interface FakeChild extends ChildLike {
  stdout: PassThrough;
  exit(code?: number): void;
  killed: boolean;
}

export function fakeChild(): FakeChild {
  const listeners: Record<string, ((...a: unknown[]) => void)[]> = {};
  const c: FakeChild = {
    stdout: new PassThrough(),
    killed: false,
    on(ev: string, fn: (...a: never[]) => void) {
      listeners[ev] = [...(listeners[ev] ?? []), fn as (...a: unknown[]) => void];
      return c;
    },
    kill() {
      c.killed = true;
      c.exit();
    },
    exit(code = 0) {
      for (const f of listeners.exit ?? []) f(code, null);
    },
  } as FakeChild;
  return c;
}

export class FakeTimers implements Timers {
  next = 1;
  pending = new Map<number, { fn: () => void; ms: number }>();
  set(fn: () => void, ms: number) {
    const id = this.next++;
    this.pending.set(id, { fn, ms });
    return id;
  }
  clear(h: unknown) {
    this.pending.delete(h as number);
  }
  /** Fires every pending timer once (timers set while firing wait for the next call). */
  fire() {
    const now = [...this.pending];
    this.pending.clear();
    for (const [, t] of now) t.fn();
    return now.map(([, t]) => t.ms);
  }
}
