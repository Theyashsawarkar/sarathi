/**
 * The dashboard's aggregates (features/dash.ts): the pure arithmetic, then
 * the routes against the sarathi_test_dash database with a made-up person
 * and made-up events. Skipped without a database.
 */
import { connect, databaseUrl, dayReviews, metrics, modelCalls } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  agentSessions,
  correlate,
  dayStart,
  deepIds,
  isSkip,
  localOf,
  pearson,
  projectName,
  projectOfTitle,
  spread,
} from "../src/features/dash/calc.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

const TZ = "Asia/Kolkata";
const at = (s: string) => new Date(`${s}+05:30`).getTime();
const MIN = 60_000;

describe("dash arithmetic", () => {
  it("finds local days and hours, and the start of a day", () => {
    expect(localOf(TZ, at("2026-11-19T23:30:00"))).toEqual({
      day: "2026-11-19",
      hour: 23,
      minute: 30,
    });
    expect(new Date(dayStart(TZ, "2026-11-19")).toISOString()).toBe("2026-11-18T18:30:00.000Z");
  });

  it("splits a span across midnight", () => {
    const parts: [string, number, number][] = [];
    spread(TZ, at("2026-11-19T23:40:00"), at("2026-11-20T00:20:00"), (d, h, m) =>
      parts.push([d, h, Math.round(m)]),
    );
    expect(parts).toEqual([
      ["2026-11-19", 23, 20],
      ["2026-11-20", 0, 20],
    ]);
  });

  it("calls a play a skip under half the track", () => {
    expect(isSkip({ listenedMs: 40_000, lengthMs: 200_000 })).toBe(true);
    expect(isSkip({ listenedMs: 150_000, lengthMs: 200_000 })).toBe(false);
    expect(isSkip({ listenedMs: 20_000, lengthMs: null })).toBe(true);
  });

  it("marks 25+ unbroken minutes in work apps as deep", () => {
    const s = at("2026-11-19T10:00:00");
    const deep = deepIds([
      { id: 1, at: s, end: s + 15 * MIN, app: "kitty", title: "" },
      { id: 2, at: s + 15 * MIN, end: s + 17 * MIN, app: "firefox", title: "" }, // a short look away
      { id: 3, at: s + 17 * MIN, end: s + 30 * MIN, app: "dev.zed.Zed", title: "" },
      { id: 4, at: s + 60 * MIN, end: s + 70 * MIN, app: "kitty", title: "" }, // alone, too short
    ]);
    expect([...deep].sort()).toEqual([1, 3]);
  });

  it("names projects and finds them in window titles", () => {
    expect(projectName("/home/test/code/kalpa/")).toBe("kalpa");
    expect(projectName("/home/test", "/home/test")).toBe("~");
    expect(projectOfTitle("nvim ~/code/kalpa/src/main.ts", ["kalpa", "web"])).toBe("kalpa");
    expect(projectOfTitle("Kalpavriksha - docs", ["kalpa"])).toBeNull();
  });

  it("counts an agent session's active time, not its wall time", () => {
    const s = at("2026-11-19T10:00:00");
    const [one] = agentSessions(TZ, [
      { at: s, kind: "user", session: "a", project: "kalpa" },
      { at: s + 4 * MIN, kind: "assistant", session: "a", project: "kalpa" },
      { at: s + 120 * MIN, kind: "user", session: "a", project: "kalpa" }, // after a long break
    ]);
    expect(one!.prompts).toBe(2);
    expect(one!.replies).toBe(1);
    expect(one!.minutes).toBe(6); // 1 + 4 + 1
  });

  it("works out Pearson's r and words it only with enough data", () => {
    expect(
      pearson([
        [1, 2],
        [2, 4],
        [3, 6],
      ]),
    ).toBeCloseTo(1);
    expect(
      pearson([
        [1, 3],
        [2, 2],
        [3, 1],
      ]),
    ).toBeCloseTo(-1);
    expect(
      pearson([
        [1, 1],
        [2, 1],
        [3, 1],
      ]),
    ).toBeNull();
    const base = {
      id: "x",
      label: "x",
      x: "sleep",
      y: "mood",
      unit: "days",
      more: "On days after more sleep, mood",
      up: "tended to be higher",
      down: "tended to be lower",
    };
    const few = correlate({
      ...base,
      pairs: [
        [1, 1],
        [2, 2],
      ],
    });
    expect(few.r).toBeNull();
    expect(few.text).toMatch(/Not enough yet: 2 of the 10/);
    const pairs = Array.from({ length: 12 }, (_, i) => [i, i * 2 + (i % 2)] as [number, number]);
    const strong = correlate({ ...base, pairs });
    expect(strong.text).toMatch(
      /^On days after more sleep, mood tended to be higher \(strong link, r = \d\.\d\d, 12 days\)\.$/,
    );
  });
});

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_DATABASE_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_dash");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null; // never run against a real database

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
const clock = new Date("2026-11-19T21:00:00+05:30");
let store: Store;
let app: ReturnType<typeof api>;
const models = new Models({
  config: {
    providers: { local: { kind: "cli", command: "true", args: [], timeoutMs: 1000 } },
    jobs: { chat: ["local"] },
    dailyUsdCap: 2,
  },
  which: () => true,
});
const getJson = async <T>(path: string): Promise<T> => {
  const res = await app.request(path, { headers: { host: "127.0.0.1" } });
  expect(res.status).toBe(200);
  return (await res.json()) as T;
};

d("dash routes", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
    app = api(store, models, null);
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    await conn.db.execute(
      sql`truncate users, karma, karma_feedback, day_reviews, events, metrics, workouts, expenses, budgets, model_calls restart identity cascade`,
    );
    await store.updateUser({ name: "Test Person", timezone: TZ });
  });

  const play = (start: string, minutes: number, artist: string, title: string, lengthMin = 4) => ({
    source: "music",
    kind: "play",
    at: new Date(at(start)),
    endAt: new Date(at(start) + minutes * MIN),
    data: { artist, title, listenedMs: minutes * MIN, lengthUs: lengthMin * MIN * 1000 },
  });

  it("sums music by artist, track, hour, skips and late night", async () => {
    await store.addEvents([
      play("2026-11-18T09:00:00", 4, "Made Up Band", "First Song"),
      play("2026-11-18T09:04:00", 4, "Made Up Band", "First Song"),
      play("2026-11-18T09:08:00", 1, "Other Singer", "Skipped One"),
      play("2026-11-18T23:30:00", 4, "Other Singer", "Night Tune"),
    ]);
    const m = await getJson<{
      totals: { minutes: number; plays: number; skips: number; lateMinutes: number };
      hours: { hour: number; minutes: number }[];
      artists: { artist: string; minutes: number; plays: number; skips: number }[];
      tracks: { title: string; plays: number }[];
    }>("/api/dash/music?from=2026-11-18&to=2026-11-19");
    expect(m.totals).toEqual({ minutes: 13, plays: 4, skips: 1, lateMinutes: 4 });
    expect(m.hours[9]!.minutes).toBe(9);
    expect(m.artists[0]).toMatchObject({ artist: "Made Up Band", minutes: 8, plays: 2, skips: 0 });
    expect(m.artists[1]).toMatchObject({ artist: "Other Singer", plays: 2, skips: 1 });
    expect(m.tracks[0]).toMatchObject({ title: "First Song", plays: 2 });
    // outside the range: nothing
    const none = await getJson<{ totals: { plays: number } }>(
      "/api/dash/music?from=2026-11-01&to=2026-11-02",
    );
    expect(none.totals.plays).toBe(0);
  });

  it("splits laptop time into deep and shallow, per app and project, and reads phone time", async () => {
    const focus = (start: string, minutes: number, app: string, title: string) => ({
      source: "screen",
      kind: "focus",
      at: new Date(at(start)),
      endAt: new Date(at(start) + minutes * MIN),
      data: { app, title },
    });
    await store.addEvents([
      focus("2026-11-19T10:00:00", 30, "kitty", "nvim ~/code/kalpa"),
      focus("2026-11-19T10:30:00", 10, "firefox", "Some page"),
      focus("2026-11-18T23:50:00", 20, "kitty", "kalpa build"),
      {
        source: "agent",
        kind: "user",
        at: new Date(at("2026-11-19T10:01:00")),
        data: { project: "/home/test/code/kalpa", sessionId: "s1", agent: "claude" },
      },
      {
        source: "phone",
        kind: "usage",
        at: new Date(at("2026-11-19T08:00:00")),
        data: { app: "Chat App", minutes: 12 },
      },
    ]);
    const s = await getJson<{
      laptop: {
        minutes: number;
        deepMinutes: number;
        shallowMinutes: number;
        lateMinutes: number;
        apps: { name: string; minutes: number }[];
        projects: { name: string; minutes: number }[];
      };
      phone: { present: boolean; minutes: number; apps: { name: string }[] };
      days: { day: string; minutes: number; late: number }[];
    }>("/api/dash/screen?from=2026-11-18&to=2026-11-19");
    expect(s.laptop.minutes).toBe(60);
    expect(s.laptop.deepMinutes).toBe(30);
    expect(s.laptop.shallowMinutes).toBe(30);
    expect(s.laptop.lateMinutes).toBe(20);
    expect(s.laptop.apps.map((a) => [a.name, a.minutes])).toEqual([
      ["kitty", 50],
      ["firefox", 10],
    ]);
    expect(s.laptop.projects).toMatchObject([{ name: "kalpa", minutes: 50 }]);
    expect(s.days.find((x) => x.day === "2026-11-18")).toMatchObject({ minutes: 10, late: 10 });
    expect(s.phone).toMatchObject({ present: true, minutes: 12, apps: [{ name: "Chat App" }] });
  });

  it("counts agent prompts, sessions and hours per project", async () => {
    const msg = (t: string, kind: string, project: string, sessionId: string) => ({
      source: "agent",
      kind,
      at: new Date(at(t)),
      data: { project, sessionId, agent: "claude", text: "made up" },
    });
    await store.addEvents([
      msg("2026-11-19T09:00:00", "user", "/home/test/code/kalpa", "s1"),
      msg("2026-11-19T09:05:00", "assistant", "/home/test/code/kalpa", "s1"),
      msg("2026-11-19T09:09:00", "user", "/home/test/code/kalpa", "s1"),
      msg("2026-11-19T11:00:00", "user", "/home/test/code/notes", "s2"),
    ]);
    const a = await getJson<{
      totals: { prompts: number; replies: number; sessions: number; minutes: number };
      projects: {
        project: string;
        prompts: number;
        sessions: number;
        minutes: number;
        days: Record<string, number>;
      }[];
      days: { day: string; prompts: number }[];
    }>("/api/dash/agent?from=2026-11-19&to=2026-11-19");
    expect(a.totals).toEqual({ prompts: 3, replies: 1, sessions: 2, minutes: 11 });
    expect(a.projects[0]).toMatchObject({
      project: "kalpa",
      prompts: 2,
      sessions: 1,
      minutes: 10,
      days: { "2026-11-19": 10 },
    });
    expect(a.days).toEqual([{ day: "2026-11-19", minutes: 11, prompts: 3 }]);
  });

  it("builds the overview: series, streaks, status and a correlation once there is enough", async () => {
    const u = await store.user();
    for (let i = 1; i <= 12; i++) {
      const day = new Date(Date.UTC(2026, 10, 19 - i)).toISOString().slice(0, 10);
      const hours = 5 + (i % 4);
      await conn.db.insert(dayReviews).values({
        userId: u.id,
        day,
        mood: hours - 4,
        energy: 3,
        closedAt: new Date(`${day}T22:00:00+05:30`),
      });
      await conn.db.insert(metrics).values({
        userId: u.id,
        kind: "sleep",
        at: new Date(`${day}T07:00:00+05:30`),
        value: hours,
        unit: "h",
      });
    }
    await store.addKarma("2026-11-18", { area: "body", title: "Walk", minutes: 30 });
    const k = await store.day("2026-11-18");
    await store.complete(k[0]!.id);
    const o = await getJson<{
      series: { day: string; mood: number | null; sleepH: number | null; pct: number | null }[];
      streaks: { tapas: { now: number; best: number }; sandhya: { now: number; best: number } };
      status: { title: string; toNext: number; level: { adhyaya: number } };
      correlations: { id: string; n: number; r: number | null; text: string }[];
    }>("/api/dash/overview?days=30");
    expect(o.series).toHaveLength(30);
    expect(o.series.find((s) => s.day === "2026-11-18")).toMatchObject({
      mood: 2,
      sleepH: 6,
      pct: 100,
    });
    expect(o.streaks.tapas.now).toBe(1);
    expect(o.streaks.sandhya).toEqual({ now: 12, best: 12 });
    expect(o.status.title).toMatch(/Vṛkodara/);
    expect(o.status.level.adhyaya).toBe(1);
    const sm = o.correlations.find((c) => c.id === "sleep-mood")!;
    expect(sm.n).toBe(12);
    expect(sm.r).toBe(1);
    expect(sm.text).toMatch(/mood tended to be higher \(strong link/);
    const ms = o.correlations.find((c) => c.id === "music-focus")!;
    expect(ms.r).toBeNull();
    expect(ms.text).toMatch(/Not enough yet/);
  });

  it("adds up AI costs per day, job and provider, with the cap and no keys in the config", async () => {
    await conn.db.insert(modelCalls).values([
      {
        job: "chat",
        provider: "local",
        model: "m1",
        ms: 900,
        ok: true,
        costUsd: 0.02,
        createdAt: new Date(at("2026-11-19T09:00:00")),
      },
      {
        job: "chat",
        provider: "local",
        model: "m1",
        ms: 1100,
        ok: false,
        error: "timeout",
        createdAt: new Date(at("2026-11-19T09:10:00")),
      },
      {
        job: "plan",
        provider: "other",
        model: "m2",
        ms: 3000,
        ok: true,
        costUsd: 0.1,
        createdAt: new Date(at("2026-11-17T23:30:00")),
      },
    ]);
    const c = await getJson<{
      cap: number;
      total: { usd: number; calls: number; failed: number };
      days: { day: string; usd: number }[];
      jobs: { job: string; usd: number; calls: number; failed: number; ms: number }[];
      providers: { provider: string; usd: number }[];
    }>("/api/dash/costs?days=7");
    expect(c.cap).toBe(2);
    expect(c.total.calls).toBe(3);
    expect(c.total.failed).toBe(1);
    expect(c.total.usd).toBeCloseTo(0.12);
    expect(c.days.find((x) => x.day === "2026-11-17")!.usd).toBeCloseTo(0.1);
    expect(c.jobs.map((j) => j.job)).toEqual(["plan", "chat"]);
    expect(c.jobs[1]).toMatchObject({ calls: 2, failed: 1, ms: 1000 });
    expect(c.providers[0]!.provider).toBe("other");
    const m = await getJson<{
      dailyUsdCap: number;
      jobs: { job: string; targets: { target: string }[] }[];
      providers: { name: string; kind: string }[];
    }>("/api/dash/models");
    expect(m.dailyUsdCap).toBe(2);
    expect(m.jobs[0]).toMatchObject({ job: "chat", targets: [{ target: "local" }] });
    expect(JSON.stringify(m)).not.toMatch(/key"\s*:\s*"/i);
  });
});
