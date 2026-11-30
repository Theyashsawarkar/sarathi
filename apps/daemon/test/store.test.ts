/**
 * The store and the API against a real Postgres: the sarathi_test database
 * (never the user's). Made-up person and data only. Skipped without a database.
 */
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chat, planDay } from "../src/brain.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_DATABASE_URL ?? databaseUrl().replace(/\/sarathi$/, "/sarathi_test");
} catch {}
if (url && !url.endsWith("_test")) url = null; // never run against a real database

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let clock = new Date("2026-11-19T10:00:00+05:30");
let store: Store;

d("store", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    clock = new Date("2026-11-19T10:00:00+05:30");
    await conn.db.execute(
      sql`truncate users, profile_facts, visions, goals, plans, karma, karma_feedback, day_reviews, messages, events, budgets, expenses, deviations, model_calls restart identity cascade`,
    );
    await store.updateUser({ name: "Test Person" });
  });

  it("knows today in the user's timezone", async () => {
    clock = new Date("2026-11-19T20:00:00Z"); // 01:30 on the 20th in Kolkata
    expect(await store.today()).toBe("2026-11-20");
  });

  it("supersedes a fact with the same key", async () => {
    await store.learn([{ area: "body", key: "weight", value: "80 kg" }]);
    await store.learn([{ area: "body", key: "weight", value: "78 kg" }]);
    const now = await store.facts();
    expect(now.map((f) => f.value)).toEqual(["78 kg"]);
    expect((await store.facts({ history: true })).length).toBe(2);
  });

  it("searches and sorts facts", async () => {
    await store.learn([
      { area: "career", key: "role", value: "Backend developer" },
      { area: "body", key: "sleep", value: "6 hours, late" },
    ]);
    expect((await store.facts({ q: "DEVELOPER backend" })).map((f) => f.key)).toEqual(["role"]);
    expect((await store.facts({ q: "nothing like this" })).length).toBe(0);
    expect((await store.facts({ sort: "area" })).map((f) => f.area)).toEqual(["body", "career"]);
  });

  it("runs a day: karma, done with feedback, skip as a deviation, puṇya, level", async () => {
    const a = await store.addKarma("2026-11-19", {
      area: "body",
      title: "Walk",
      minutes: 30,
      at: "07:00",
    });
    const b = await store.addKarma("2026-11-19", { area: "mind", title: "Read", minutes: 15 });
    await store.complete(a.id, { effort: 3, mood: 4 });
    await store.skip(b.id, "too tired");
    const v = await store.todayView();
    expect(v.karma.map((k) => k.status)).toEqual(["done", "skipped"]);
    expect(v.punyaToday).toBe(20);
    expect(v.level).toMatchObject({ adhyaya: 1, into: 20 });
    expect((await store.deviations({ open: true }))[0]!.what).toContain("too tired");
    expect((await store.feedbackFor("2026-11-19")).length).toBe(2);
  });

  it("setDay replaces only pending karma", async () => {
    const a = await store.addKarma("2026-11-20", {
      area: "body",
      title: "Old pending",
      minutes: 10,
    });
    const b = await store.addKarma("2026-11-20", {
      area: "body",
      title: "Done early",
      minutes: 10,
    });
    await store.complete(b.id);
    const list = await store.setDay("2026-11-20", [{ area: "mind", title: "New", minutes: 20 }]);
    expect(list.map((k) => k.title).sort()).toEqual(["Done early", "New"]);
    expect(list.find((k) => k.id === a.id)).toBeUndefined();
  });

  it("moves karma to another day", async () => {
    const a = await store.addKarma("2026-11-19", {
      area: "career",
      title: "Write the doc",
      minutes: 45,
    });
    const moved = await store.move(a.id, "2026-11-21", "10:00");
    expect(moved).toMatchObject({ day: "2026-11-21", at: "10:00", status: "pending" });
    expect((await store.day("2026-11-19"))[0]!.status).toBe("moved");
  });

  it("counts tapas over kept days", async () => {
    for (const day of ["2026-11-17", "2026-11-18"]) {
      const k = await store.addKarma(day, { area: "body", title: "x", minutes: 5 });
      await store.complete(k.id);
    }
    await store.addKarma("2026-11-19", { area: "body", title: "not yet", minutes: 5 });
    expect((await store.todayView()).tapas).toBe(2);
  });

  it("micro-manages money: allowance, categories, the nightly log", async () => {
    await store.setBudget({ month: "2026-11", kind: "income", category: "salary", amount: 85000 });
    await store.setBudget({ month: "2026-11", kind: "flex", category: "food", amount: 6000 });
    await store.setBudget({ month: "2026-11", kind: "flex", category: "fun", amount: 6000 });
    await store.addExpense({ day: "2026-11-10", amount: 3600, category: "Food" });
    await store.addExpense({ amount: 120, category: "food", note: "lunch" });
    const m = await store.money("2026-11-19");
    expect(m.income).toBe(8_500_000);
    expect(m.flex).toBe(1_200_000);
    // (12,000 − 3,600) over the 12 days left
    expect(m.today!.allowance).toBe(Math.floor(840_000 / 12));
    expect(m.today!.spentToday).toBe(12_000);
    expect(m.byCategory.find((c) => c.category === "food")).toMatchObject({
      paise: 372_000,
      budget: 600_000,
    });
    expect(await store.unloggedDays("2026-11-19", "2026-11-19")).toEqual([]);
    // the budget carries into a month without its own
    expect((await store.money("2026-12-02")).flex).toBe(1_200_000);
  });

  it("searches and sorts expenses", async () => {
    await store.addExpense({ amount: 50, category: "tea", note: "chai with Ravi" });
    await store.addExpense({ amount: 900, category: "shopping", note: "shirt" });
    await store.addExpense({ amount: 300, category: "food", note: "dinner" });
    expect((await store.expenses({ q: "ravi CHAI" })).map((e) => e.note)).toEqual([
      "chai with Ravi",
    ]);
    expect((await store.expenses({ sort: "amount" })).map((e) => e.amountPaise)).toEqual([
      90000, 30000, 5000,
    ]);
    expect((await store.expenses({ sort: "amount-asc", q: "d" })).map((e) => e.note)).toEqual([
      "dinner",
    ]);
    expect((await store.expenses({ sort: "name" })).map((e) => e.note)).toEqual([
      "chai with Ravi",
      "dinner",
      "shirt",
    ]);
  });

  it("keeps plan versions", async () => {
    await store.commitPlan({ summary: "First", reason: "Intake", author: "test" });
    await store.commitPlan({ summary: "Second", reason: "Skipped reading", author: "test" });
    expect((await store.plans()).map((p) => p.version)).toEqual([2, 1]);
    expect((await store.plans({ q: "reading" })).map((p) => p.summary)).toEqual(["Second"]);
  });

  it("chat applies actions and learnt facts, and shows only real verses", async () => {
    const k = await store.addKarma("2026-11-19", { area: "body", title: "Walk", minutes: 20 });
    const models = new Models({
      config: { providers: {}, jobs: { chat: ["fake"], plan: ["fake"] }, dailyUsdCap: 1 },
      custom: {
        fake: async () => ({
          text: JSON.stringify({
            reply: "Well done, Pārtha.",
            mode: "sakha",
            verse: "BG 99.99",
            learnt: [{ area: "habits", key: "wake_time", value: "6:30" }],
            actions: [
              { type: "add_expense", amount: 60, category: "travel", note: "auto" },
              { type: "complete_karma", id: k.id, mood: 4 },
              { type: "nonsense" },
            ],
          }),
          provider: "fake",
          model: "x",
          ms: 1,
        }),
      },
    });
    const r = await chat(store, models, "walked, and 60 on an auto");
    expect(r.verse).toBeNull();
    expect(r.actions.map((a) => a.ok)).toEqual([true, true, false]);
    expect((await store.day("2026-11-19"))[0]!.status).toBe("done");
    expect((await store.expenses()).length).toBe(1);
    expect((await store.facts())[0]!.value).toBe("6:30");
    expect((await store.messages()).map((m) => m.role)).toEqual(["user", "sarathi"]);
  });

  it("the planner's day is checked and saved as a plan version", async () => {
    const models = new Models({
      config: { providers: {}, jobs: { plan: ["fake"] }, dailyUsdCap: 1 },
      custom: {
        fake: async () => ({
          text:
            "```json\n" +
            JSON.stringify({
              summary: "Light day",
              reason: "New",
              message: "Rest well.",
              karma: [
                { area: "body", title: "Walk", minutes: 20, at: "07:00", goalId: null, detail: "" },
                { area: "nowhere", title: "Bad area" },
              ],
            }) +
            "\n```",
          provider: "fake",
          model: "m1",
          ms: 1,
        }),
      },
    });
    const r = await planDay(store, models);
    expect(r.day).toBe("2026-11-20");
    expect(r.karma.map((k) => k.title)).toEqual(["Walk"]);
    expect(r.plan.author).toBe("fake:m1");
  });

  it("the API refuses other hosts and non-JSON writes, and serves search", async () => {
    const app = api(
      store,
      new Models({ config: { providers: {}, jobs: { chat: ["none"] }, dailyUsdCap: 1 } }),
      null,
    );
    const h = { host: "127.0.0.1:4317" };
    expect((await app.request("/api/today", { headers: { host: "evil.example" } })).status).toBe(
      421,
    );
    expect(
      (await app.request("/api/expenses", { method: "POST", headers: h, body: "{}" })).status,
    ).toBe(415);
    const post = await app.request("/api/expenses", {
      method: "POST",
      headers: { ...h, "content-type": "application/json" },
      body: JSON.stringify({ amount: 99, category: "Books", note: "Gita" }),
    });
    expect(post.status).toBe(200);
    const bad = await app.request("/api/expenses", {
      method: "POST",
      headers: { ...h, "content-type": "application/json" },
      body: JSON.stringify({ amount: -1, category: "" }),
    });
    expect(bad.status).toBe(400);
    const list = (await (
      await app.request("/api/expenses?q=gita", { headers: h })
    ).json()) as unknown[];
    expect(list.length).toBe(1);
    expect((await app.request("/api/nothing", { headers: h })).status).toBe(404);
  });

  it("Sākṣī: searches and sorts events, and sums a day per source", async () => {
    // Kolkata is UTC+5:30: the 19th runs from 18:30Z on the 18th to 18:30Z on the 19th
    const at = (iso: string) => new Date(iso);
    await store.addEvents([
      // a song that started before midnight counts only its minutes inside the day
      {
        source: "music",
        kind: "play",
        at: at("2026-11-18T18:25:00Z"),
        endAt: at("2026-11-18T18:35:00Z"),
        data: { artist: "Made Up Band", title: "Late Song", player: "nada" },
      },
      {
        source: "music",
        kind: "play",
        at: at("2026-11-19T04:00:00Z"),
        endAt: at("2026-11-19T04:04:00Z"),
        data: { artist: "Other Artist", title: "Morning", player: "nada" },
      },
      {
        source: "music",
        kind: "play",
        at: at("2026-11-19T04:10:00Z"),
        endAt: at("2026-11-19T04:13:00Z"),
        data: { artist: "Made Up Band", title: "Second", player: "nada" },
      },
      {
        source: "agent",
        kind: "user",
        at: at("2026-11-19T05:00:00Z"),
        data: { agent: "claude", project: "/w/demo", text: "Fix the LOGIN bug please" },
      },
      {
        source: "agent",
        kind: "assistant",
        at: at("2026-11-19T05:01:00Z"),
        data: { agent: "claude", project: "/w/demo", text: "Fixed." },
      },
      {
        source: "agent",
        kind: "user",
        at: at("2026-11-19T06:00:00Z"),
        data: { agent: "codex", project: "/w/other", text: "add tests" },
      },
      // the next day: not counted
      {
        source: "agent",
        kind: "user",
        at: at("2026-11-19T19:00:00Z"),
        data: { agent: "claude", project: "/w/demo", text: "tomorrow" },
      },
      {
        source: "screen",
        kind: "focus",
        at: at("2026-11-19T05:00:00Z"),
        endAt: at("2026-11-19T05:30:00Z"),
        data: { app: "kitty", title: "nvim" },
      },
      {
        source: "screen",
        kind: "focus",
        at: at("2026-11-19T05:30:00Z"),
        endAt: at("2026-11-19T05:45:00Z"),
        data: { app: "zen", title: "Docs" },
      },
      {
        source: "screen",
        kind: "focus",
        at: at("2026-11-19T06:00:00Z"),
        endAt: at("2026-11-19T06:10:00Z"),
        data: { app: "kitty", title: "shell" },
      },
    ]);

    const s = await store.sakshiSummary("2026-11-19");
    expect(s.music.minutes).toBe(12); // 5 (after midnight) + 4 + 3
    expect(s.music.plays).toBe(3);
    expect(s.music.topArtists).toEqual([
      { artist: "Made Up Band", minutes: 8, plays: 2 },
      { artist: "Other Artist", minutes: 4, plays: 1 },
    ]);
    expect(s.agent).toEqual({
      prompts: 2,
      replies: 1,
      projects: [
        { project: "/w/demo", prompts: 1, replies: 1 },
        { project: "/w/other", prompts: 1, replies: 0 },
      ],
    });
    expect(s.screen.minutes).toBe(55);
    expect(s.screen.apps).toEqual([
      { app: "kitty", minutes: 40, sessions: 2 },
      { app: "zen", minutes: 15, sessions: 1 },
    ]);
    expect((await store.sakshiSummary("2026-11-21")).music.minutes).toBe(0);

    // search: case-insensitive, every word in any order, over the data
    const hit = await store.events({ source: "agent", q: "login FIX" });
    expect(hit.map((e) => e.data.text)).toEqual(["Fix the LOGIN bug please"]);
    expect((await store.events({ q: "100%_" })).length).toBe(0);
    const newest = await store.events({ source: "screen" });
    expect(newest.map((e) => e.data.title)).toEqual(["shell", "Docs", "nvim"]);
    const oldest = await store.events({ source: "screen", sort: "oldest", limit: 2 });
    expect(oldest.map((e) => e.data.title)).toEqual(["nvim", "Docs"]);
    expect((await store.events({ source: "agent", q: "tests", kind: "user" })).length).toBe(1);

    const sources = await store.sakshiSources();
    expect(sources.map((r) => [r.source, r.total])).toEqual([
      ["agent", 4],
      ["music", 3],
      ["screen", 3],
    ]);

    const app = api(
      store,
      new Models({ config: { providers: {}, jobs: { chat: ["none"] }, dailyUsdCap: 1 } }),
      null,
      () => [{ name: "music", state: "on", events: 0 }],
    );
    const h = { host: "127.0.0.1:4317" };
    const sum = (await (
      await app.request("/api/sakshi/summary?day=2026-11-19", { headers: h })
    ).json()) as { screen: { minutes: number } };
    expect(sum.screen.minutes).toBe(55);
    const ev = (await (
      await app.request("/api/events?source=music&q=band&sort=oldest", { headers: h })
    ).json()) as { data: { title: string } }[];
    expect(ev.map((e) => e.data.title)).toEqual(["Late Song", "Second"]);
    expect((await app.request("/api/events?from=garbage", { headers: h })).status).toBe(400);
    const st = (await (await app.request("/api/sakshi/status", { headers: h })).json()) as {
      watchers: unknown[];
    };
    expect(st.watchers).toHaveLength(1);
  });
});
