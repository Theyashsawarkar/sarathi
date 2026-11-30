import { describe, expect, it } from "vitest";
import { Batcher } from "../src/batch.js";
import { LineSplitter, Supervisor } from "../src/proc.js";
import type { SourceEvent } from "../src/types.js";
import { FakeTimers, fakeChild } from "./fake.js";

const e = (n: number): SourceEvent => ({ source: "t", kind: "k", at: new Date(n), data: { n } });

describe("Batcher", () => {
  it("writes after the delay, or at once when full", async () => {
    const writes: number[][] = [];
    const timers = new FakeTimers();
    const b = new Batcher(async (l) => void writes.push(l.map((x) => x.data.n as number)), {
      max: 3,
      ms: 5_000,
      timers,
    });
    b.push(e(1));
    expect(writes).toEqual([]);
    expect(timers.fire()).toEqual([5_000]);
    await b.flush();
    b.push(e(2), e(3), e(4));
    await b.flush();
    expect(writes).toEqual([[1], [2, 3, 4]]);
  });

  it("keeps events when a write fails and retries", async () => {
    let fail = true;
    const got: SourceEvent[] = [];
    const timers = new FakeTimers();
    const b = new Batcher(
      async (l) => {
        if (fail) throw new Error("db down");
        got.push(...l);
      },
      { timers, log: () => {} },
    );
    b.push(e(1), e(2));
    await b.flush();
    expect(b.pending).toBe(2);
    fail = false;
    await b.flush();
    expect(got).toHaveLength(2);
    expect(b.pending).toBe(0);
  });
});

describe("LineSplitter", () => {
  it("joins lines across chunks and strips CR", () => {
    const got: string[] = [];
    const s = new LineSplitter((l) => got.push(l));
    s.push("a\tb");
    s.push("\r\nc\nd");
    expect(got).toEqual(["a\tb", "c"]);
  });
});

describe("Supervisor", () => {
  it("restarts with a growing pause and stops cleanly", () => {
    const timers = new FakeTimers();
    const kids = [fakeChild(), fakeChild(), fakeChild()];
    let n = 0;
    let exits = 0;
    const lines: string[] = [];
    const s = new Supervisor({
      cmd: "x",
      args: [],
      spawn: () => kids[n++]!,
      timers,
      clock: () => 0,
      onLine: (l) => lines.push(l),
      onExit: () => exits++,
    });
    s.start();
    kids[0]!.stdout.emit("data", Buffer.from("hello\n"));
    expect(lines).toEqual(["hello"]);
    kids[0]!.exit(1);
    expect(timers.fire()).toEqual([1_000]);
    kids[1]!.exit(1);
    expect(timers.fire()).toEqual([2_000]);
    expect(n).toBe(3);
    s.stop();
    expect(kids[2]!.killed).toBe(true);
    expect(exits).toBe(3);
    expect(timers.pending.size).toBe(0);
  });

  it("survives a spawn that throws and a handler that throws", () => {
    const timers = new FakeTimers();
    let n = 0;
    const kid = fakeChild();
    const s = new Supervisor({
      cmd: "x",
      args: [],
      spawn: () => {
        if (n++ === 0) throw new Error("ENOENT");
        return kid;
      },
      timers,
      onLine: () => {
        throw new Error("bad");
      },
      log: () => {},
    });
    s.start();
    timers.fire();
    expect(() => kid.stdout.emit("data", Buffer.from("x\n"))).not.toThrow();
    s.stop();
  });
});
