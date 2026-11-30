import { describe, expect, it } from "vitest";
import { cleanUrl, MusicSessions, MusicWatcher, parsePlayerLine } from "../src/music.js";
import type { SourceEvent } from "../src/types.js";
import { fakeChild } from "./fake.js";

const line = (status: string, title: string, artist = "Made Up Band", length = "200000000") =>
  ["nada", status, artist, title, "First Album", length, "https://example.com/x.webm?sig=abc"].join(
    "\t",
  );

describe("parsePlayerLine", () => {
  it("reads playerctl's fields", () => {
    expect(parsePlayerLine(line("Playing", "Song One"))).toEqual({
      player: "nada",
      status: "Playing",
      artist: "Made Up Band",
      title: "Song One",
      album: "First Album",
      lengthUs: 200_000_000,
      url: "https://example.com/x.webm",
    });
  });
  it("rejects lines that aren't player lines", () => {
    expect(parsePlayerLine("")).toBeNull();
    expect(parsePlayerLine("No players found")).toBeNull();
    expect(parsePlayerLine(["nada", "Weird", "", "", "", "", ""].join("\t"))).toBeNull();
  });
  it("takes a missing length as unknown", () => {
    expect(parsePlayerLine(line("Paused", "x", "a", ""))!.lengthUs).toBeNull();
  });
  it("keeps file urls and strips signed query strings", () => {
    expect(cleanUrl("file:///music/a.flac")).toBe("file:///music/a.flac");
    expect(cleanUrl("https://h.example/p?expire=1&sig=2")).toBe("https://h.example/p");
  });
});

describe("MusicSessions", () => {
  const t0 = Date.parse("2026-11-19T10:00:00Z");
  it("one session per track, ended by the next track", () => {
    const s = new MusicSessions();
    expect(s.feed(parsePlayerLine(line("Playing", "Song One"))!, t0)).toEqual([]);
    // the same line again (playerctl repeats) changes nothing
    expect(s.feed(parsePlayerLine(line("Playing", "Song One"))!, t0 + 5_000)).toEqual([]);
    const out = s.feed(parsePlayerLine(line("Playing", "Song Two"))!, t0 + 60_000);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      source: "music",
      kind: "play",
      at: new Date(t0),
      endAt: new Date(t0 + 60_000),
      data: { title: "Song One", artist: "Made Up Band", listenedMs: 60_000, player: "nada" },
    });
    expect(s.playing).toBe(1);
  });

  it("pause ends a session; resuming starts a new one", () => {
    const s = new MusicSessions();
    s.feed(parsePlayerLine(line("Playing", "Song One"))!, t0);
    const a = s.feed(parsePlayerLine(line("Paused", "Song One"))!, t0 + 30_000);
    expect(a.map((e) => e.data.listenedMs)).toEqual([30_000]);
    expect(s.playing).toBe(0);
    s.feed(parsePlayerLine(line("Playing", "Song One"))!, t0 + 90_000);
    const b = s.feed(parsePlayerLine(line("Stopped", "Song One"))!, t0 + 100_000);
    expect(b[0]!.at).toEqual(new Date(t0 + 90_000));
    expect(b[0]!.data.listenedMs).toBe(10_000);
  });

  it("drops plays of a few seconds (skipping through)", () => {
    const s = new MusicSessions();
    s.feed(parsePlayerLine(line("Playing", "A"))!, t0);
    expect(s.feed(parsePlayerLine(line("Playing", "B"))!, t0 + 1_000)).toEqual([]);
  });

  it("caps a session at the track's length (a lost stop)", () => {
    const s = new MusicSessions();
    s.feed(parsePlayerLine(line("Playing", "A", "x", "60000000"))!, t0);
    const [e] = s.closeAll(t0 + 3_600_000);
    expect(e!.data.listenedMs).toBe(90_000);
    expect(e!.endAt).toEqual(new Date(t0 + 90_000));
  });

  it("keeps players apart", () => {
    const s = new MusicSessions();
    s.feed(parsePlayerLine(line("Playing", "A"))!, t0);
    s.feed(parsePlayerLine(`firefox\tPlaying\tSomeone\tVideo\t\t\t`)!, t0 + 1_000);
    expect(s.playing).toBe(2);
    expect(s.closeAll(t0 + 20_000).map((e) => e.data.player)).toEqual(["nada", "firefox"]);
  });

  it("ignores a playing player with no title", () => {
    const s = new MusicSessions();
    s.feed(parsePlayerLine(`firefox\tPlaying\t\t\t\t\t`)!, t0);
    expect(s.playing).toBe(0);
  });
});

describe("MusicWatcher", () => {
  it("stays off without playerctl", () => {
    const w = new MusicWatcher({ sink: async () => {}, which: () => null });
    w.start();
    expect(w.status()).toMatchObject({ state: "off", why: "playerctl isn't installed" });
  });

  it("writes sessions from a fake playerctl, and closes open ones on stop", async () => {
    const got: SourceEvent[] = [];
    let now = Date.parse("2026-11-19T10:00:00Z");
    const w = new MusicWatcher({
      sink: async (l) => void got.push(...l),
      which: () => "/usr/bin/playerctl",
      clock: () => now,
      spawn: () => fakeChild(),
    });
    w.start();
    w.line(line("Playing", "A"));
    now += 10_000;
    w.line(line("Playing", "B"));
    now += 20_000;
    await w.stop();
    expect(got.map((e) => [e.data.title, e.data.listenedMs])).toEqual([
      ["A", 10_000],
      ["B", 20_000],
    ]);
  });
});
