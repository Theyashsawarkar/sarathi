import { describe, expect, it } from "vitest";
import { FocusSessions, JsonStream, parseWindowEvent, ScreenWatcher } from "../src/screen.js";
import type { SourceEvent } from "../src/types.js";
import { FakeTimers, fakeChild } from "./fake.js";

const ev = (change: string, id: number, app: string, title: string, focused = true) => ({
  change,
  container: { id, app_id: app, name: title, focused, pid: 100 + id, window_properties: {} },
});
const xwayland = (id: number, cls: string, title: string) => ({
  change: "focus",
  container: { id, app_id: null, name: title, focused: true, window_properties: { class: cls } },
});

describe("JsonStream", () => {
  it("splits pretty and compact JSON values across chunks", () => {
    const got: unknown[] = [];
    const s = new JsonStream((v) => got.push(v));
    const pretty = JSON.stringify(ev("focus", 1, "kitty", 'a "quoted" {brace}'), null, 2);
    s.push(pretty.slice(0, 20));
    s.push(`${pretty.slice(20)}\n`);
    s.push(
      `${JSON.stringify(ev("focus", 2, "zen", "b"))}${JSON.stringify(ev("close", 2, "zen", "b"))}\n`,
    );
    expect(got).toHaveLength(3);
    expect((got[0] as { container: { name: string } }).container.name).toBe('a "quoted" {brace}');
  });
  it("skips garbage between values", () => {
    const got: unknown[] = [];
    const s = new JsonStream((v) => got.push(v));
    s.push('noise {"change":"focus"} more');
    expect(got).toEqual([{ change: "focus" }]);
  });
});

describe("parseWindowEvent", () => {
  it("uses app_id, or the X11 class", () => {
    expect(parseWindowEvent(ev("focus", 1, "kitty", "nvim"))).toMatchObject({
      app: "kitty",
      appId: "kitty",
      title: "nvim",
      focused: true,
      pid: 101,
    });
    expect(parseWindowEvent(xwayland(2, "Steam", "Library"))).toMatchObject({
      app: "Steam",
      appId: null,
      class: "Steam",
    });
    expect(parseWindowEvent({ change: "run" })).toBeNull();
    expect(parseWindowEvent([1, 2])).toBeNull();
  });
});

describe("FocusSessions", () => {
  const t0 = Date.parse("2026-11-19T10:00:00Z");
  const w = (...a: Parameters<typeof ev>) => parseWindowEvent(ev(...a))!;

  it("a focus ends the last session", () => {
    const s = new FocusSessions();
    expect(s.feed(w("focus", 1, "kitty", "nvim"), t0)).toEqual([]);
    const out = s.feed(w("focus", 2, "zen", "Docs"), t0 + 120_000);
    expect(out).toEqual([
      {
        source: "screen",
        kind: "focus",
        at: new Date(t0),
        endAt: new Date(t0 + 120_000),
        data: { app: "kitty", appId: "kitty", class: null, title: "nvim", pid: 101 },
      },
    ]);
    expect(s.current?.app).toBe("zen");
  });

  it("a title change of the focused window starts a new session; others are ignored", () => {
    const s = new FocusSessions();
    s.feed(w("focus", 2, "zen", "Docs"), t0);
    expect(s.feed(w("title", 3, "kitty", "other", false), t0 + 5_000)).toEqual([]);
    const out = s.feed(w("title", 2, "zen", "Mail"), t0 + 10_000);
    expect(out.map((e) => e.data.title)).toEqual(["Docs"]);
    expect(s.current?.title).toBe("Mail");
  });

  it("refocusing the same window and title changes nothing", () => {
    const s = new FocusSessions();
    s.feed(w("focus", 1, "kitty", "a"), t0);
    expect(s.feed(w("focus", 1, "kitty", "a"), t0 + 5_000)).toEqual([]);
  });

  it("closing the focused window ends its session", () => {
    const s = new FocusSessions();
    s.feed(w("focus", 1, "kitty", "a"), t0);
    expect(s.feed(w("close", 1, "kitty", "a", false), t0 + 5_000)).toHaveLength(1);
    expect(s.current).toBeNull();
  });

  it("drops sub-second flicker", () => {
    const s = new FocusSessions();
    s.feed(w("focus", 1, "kitty", "a"), t0);
    expect(s.feed(w("focus", 2, "zen", "b"), t0 + 300)).toEqual([]);
  });

  it("the idle cap ends a session and marks it", () => {
    const s = new FocusSessions();
    s.feed(w("focus", 1, "kitty", "a"), t0);
    const [e] = s.idle(t0 + 1_800_000);
    expect(e!.endAt).toEqual(new Date(t0 + 1_800_000));
    expect(e!.data.idleCapped).toBe(true);
    expect(s.current).toBeNull();
  });
});

describe("ScreenWatcher", () => {
  it("stays off without sway", () => {
    const w = new ScreenWatcher({
      sink: async () => {},
      env: { XDG_RUNTIME_DIR: "/nonexistent" },
      which: () => "/usr/bin/swaymsg",
    });
    w.start();
    expect(w.status()).toMatchObject({ state: "off" });
  });

  it("reads a fake swaymsg stream, arms the idle timer, restarts after an exit", async () => {
    const got: SourceEvent[] = [];
    let now = Date.parse("2026-11-19T10:00:00Z");
    const timers = new FakeTimers();
    const children = [fakeChild(), fakeChild()];
    let spawned = 0;
    const w = new ScreenWatcher({
      sink: async (l) => void got.push(...l),
      env: {},
      findSocket: () => "/run/fake/sway-ipc.sock",
      which: () => "/usr/bin/swaymsg",
      clock: () => now,
      timers,
      idleMs: 60_000,
      spawn: (cmd, args) => {
        expect(cmd).toBe("swaymsg");
        expect(args).toEqual([
          "-s",
          "/run/fake/sway-ipc.sock",
          "-t",
          "subscribe",
          "-m",
          '["window"]',
        ]);
        return children[spawned++]!;
      },
    });
    w.start();
    expect(w.status().state).toBe("on");
    children[0]!.stdout.write(`${JSON.stringify(ev("focus", 1, "kitty", "a"), null, 2)}\n`);
    await tick();
    now += 10_000;
    children[0]!.stdout.write(`${JSON.stringify(ev("focus", 2, "zen", "b"))}\n`);
    await tick();
    // the idle timer (60 s) fires: zen's session ends 60 s after the last event
    const fired = timers.fire();
    expect(fired).toContain(60_000);
    await w.flush();
    expect(got.map((e) => [e.data.app, (e.endAt!.getTime() - e.at.getTime()) / 1000])).toEqual([
      ["kitty", 10],
      ["zen", 60],
    ]);
    // swaymsg dies: the watcher waits, then starts it again
    children[0]!.exit(1);
    expect(w.status().state).toBe("restarting");
    timers.fire();
    expect(spawned).toBe(2);
    expect(w.status().state).toBe("on");
    await w.stop();
    expect(children[1]!.killed).toBe(true);
  });
});

const tick = () => new Promise((r) => setImmediate(r));

describe("findSwaySocket", () => {
  it("prefers a live SWAYSOCK, else the newest socket in the runtime folder", async () => {
    const { mkdtempSync, writeFileSync, utimesSync, rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { findSwaySocket } = await import("../src/screen.js");
    const dir = mkdtempSync(join(tmpdir(), "sarathi-run-"));
    try {
      expect(findSwaySocket({ XDG_RUNTIME_DIR: dir })).toBeNull();
      const a = join(dir, "sway-ipc.1000.10.sock");
      const b = join(dir, "sway-ipc.1000.20.sock");
      writeFileSync(a, "");
      writeFileSync(b, "");
      utimesSync(a, 1000, 1000);
      writeFileSync(join(dir, "other.sock"), "");
      expect(findSwaySocket({ XDG_RUNTIME_DIR: dir, SWAYSOCK: join(dir, "gone.sock") })).toBe(b);
      expect(findSwaySocket({ XDG_RUNTIME_DIR: dir, SWAYSOCK: a })).toBe(a);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
