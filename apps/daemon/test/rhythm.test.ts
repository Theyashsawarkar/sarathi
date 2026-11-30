/**
 * The rhythm beyond the day against the sarathi_test_rhythm database, with a
 * custom model provider (no network). Made-up person and data only.
 */
import { connect, databaseUrl, metrics, verses } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chat, planDay } from "../src/brain.js";
import {
  extractPatterns,
  letterList,
  monthlyLetter,
  patternList,
  reportCard,
  weeklyReview,
} from "../src/features/rhythm/letters.js";
import { predictDay, predictionList, scoreDue, trend } from "../src/features/rhythm/predict.js";
import { rhythmState, whyNow } from "../src/features/rhythm/state.js";
import {
  addAssessment,
  addReward,
  checkRewards,
  expireLifeMode,
  rathi,
  rewards,
  setLifeMode,
} from "../src/features/rhythm/system.js";
import { afterPlanned, nightBeforePlan, rhythm } from "../src/features/rhythm.js";
import { type Ctx, silentCtx } from "../src/features/types.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_RHYTHM_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_rhythm");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null;

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let lock: ReturnType<typeof connect>;
let clock = new Date("2026-11-30T22:00:00+05:30");
let store: Store;
let ctx: Ctx;
/** what each fake job answers, by job; and the prompts it saw */
let answers: Record<string, unknown> = {};
let seen: Record<string, string[]> = {};

const models = () =>
  new Models({
    config: {
      providers: {},
      jobs: {
        chat: ["fake:chat"],
        plan: ["fake:plan"],
        review: ["fake:review"],
        letter: ["fake:letter"],
        patterns: ["fake:patterns"],
      },
      dailyUsdCap: 1,
    },
    custom: {
      fake: async (job, req) => {
        seen[job] = [
          ...(seen[job] ?? []),
          req.messages.map((m) => String(m.content)).join("\n---\n"),
        ];
        const a = answers[job];
        if (a === undefined) throw new Error(`no answer for ${job}`);
        return { text: JSON.stringify(a), provider: "fake", model: job, ms: 1, costUsd: 0.01 };
      },
    },
  });

const T = "2026-11-30";
const day = (n: number) => {
  const x = new Date(`${T}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

d("rhythm", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    await runMigrations(url!);
    lock = connect(url!, { max: 1 });
    await lock.sql`select pg_advisory_lock(4317001)`;
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
  }, 180_000);
  afterAll(async () => {
    if (lock) await lock.sql`select pg_advisory_unlock(4317001)`;
    await lock?.close();
    await conn?.close();
  });
  beforeEach(async () => {
    clock = new Date("2026-11-30T22:00:00+05:30");
    answers = {};
    seen = {};
    await conn.db.execute(sql`truncate users restart identity cascade`);
    await conn.db.execute(sql`truncate model_calls restart identity cascade`);
    await store.updateUser({ name: "Test Person", settings: { startedAt: "2026-10-01" } });
    ctx = { ...silentCtx(store, models()), log: () => {} };
  });

  it("predicts a day from history and scores it the next night, misses become deviations", async () => {
    for (let i = -10; i < 0; i++) {
      const g = await store.addKarma(day(i), {
        area: "body",
        title: "Gym",
        at: "07:00",
        minutes: 45,
      });
      const r = await store.addKarma(day(i), { area: "mind", title: "Read 20 pages", minutes: 20 });
      if (i % 3 === 0) await store.skip(g.id, "slept late");
      else await store.complete(g.id, { effort: 4, mood: 4 });
      await store.complete(r.id);
      await store.review({ day: day(i), mood: 4, energy: 3 }, true);
    }
    const gym = await store.addKarma(T, { area: "body", title: "Gym", at: "07:00", minutes: 45 });
    const read = await store.addKarma(T, { area: "mind", title: "Read 20 pages", minutes: 20 });
    clock = new Date(`${day(-1)}T22:00:00+05:30`);
    const made = await predictDay(ctx, T);
    expect(made.made).toBe(4); // 2 karma, mood, energy (no bedtime or screen data)
    const preds = await predictionList(ctx, { from: T, to: T, kind: "karma" });
    const pRead = Number(preds.find((p) => p.karmaId === read.id)!.expected.p);
    const pGym = Number(preds.find((p) => p.karmaId === gym.id)!.expected.p);
    expect(pRead).toBeGreaterThan(pGym);
    // the day happens
    clock = new Date(`${T}T22:00:00+05:30`);
    await store.complete(gym.id);
    await store.review({ day: T, mood: 2, energy: 3 }, true);
    const s = await scoreDue(ctx, { final: true });
    expect(s.scored).toBe(4);
    expect(s.misses.join(" ")).toContain("Read 20 pages");
    expect(s.misses.join(" ")).toContain("Mood was 2/5");
    expect((await store.deviations()).some((x) => x.karmaId === read.id)).toBe(true);
    const t = await trend(ctx);
    expect(t.at(-1)!.predictability).toBeGreaterThan(0);
    // nothing left to score twice
    expect((await scoreDue(ctx, { final: true })).scored).toBe(0);
  });

  it("plans light in observe-first, and the load is a rule", async () => {
    await store.updateUser({ settings: { startedAt: day(-2) } });
    answers.plan = {
      summary: "Day",
      reason: "r",
      karma: Array.from({ length: 7 }, (_, i) => ({ area: "habits", title: `K${i}`, minutes: 10 })),
    };
    const r = await planDay(store, ctx.models, day(1));
    expect(r.karma.map((k) => k.title)).toEqual(["K0", "K1", "K2", "K3"]);
    expect(seen.plan![0]).toContain("LOAD for 2026-12-01: light, at most 4 karma");
    expect(seen.plan![0]).toContain("observe-first");
    // the after-plan step predicted it
    expect((await predictionList(ctx, { from: day(1), to: day(1), kind: "karma" })).length).toBe(4);
  });

  it("guards against burnout: lighter plan, the friend's voice", async () => {
    const u = await store.user();
    for (let i = -7; i < 0; i++) {
      const late = i >= -3;
      await conn.db.insert(metrics).values({
        userId: u.id,
        kind: "sleep",
        at: new Date(`${day(i)}T07:00:00+05:30`),
        value: late ? 5 : 7.5,
        unit: "h",
      });
      await store.review({ day: day(i), mood: late ? 2 : 4 }, true);
      if (late)
        await store.addEvents([
          {
            source: "screen",
            kind: "focus",
            at: new Date(`${day(i)}T23:10:00+05:30`),
            endAt: new Date(`${day(i + 1)}T00:40:00+05:30`),
            data: { app: "browser" },
          },
        ]);
    }
    const st = await rhythmState(store, T);
    expect(st.burnout.overload).toBe(true);
    expect(st.load).toMatchObject({ voice: "sakha", maxKarma: 4 });
    answers.chat = { reply: "Rest tonight.", mode: "yoddha", actions: [] };
    await chat(store, ctx.models, "long day");
    expect(seen.chat![0]).toContain("VOICE: they're overloaded");
    expect(seen.chat![0]).toContain("Don't ask about misses now");
  });

  it("asks one Why? a day, never right after a bad moment", async () => {
    // the skip is stamped by the database's clock: ask four hours after it
    clock = new Date(Date.now() + 4 * 3600_000);
    const k = await store.addKarma(day(-1), { area: "body", title: "Gym", at: "07:00" });
    await store.skip(k.id, "late night");
    const w = await whyNow(store);
    expect(w.ok).toBe(true);
    answers.chat = {
      reply: "What happened with the gym?",
      mode: "sakha",
      asked_why: w.deviation!.id,
      actions: [],
    };
    await chat(store, ctx.models, "hi");
    expect(seen.chat![0]).toContain(`"id":${w.deviation!.id}`);
    expect((await whyNow(store)).ok).toBe(false); // asked today
  });

  it("holds the Why? right after a bad moment", async () => {
    clock = new Date(); // skips are stamped by the database's clock
    const old = await store.addKarma("2026-01-02", { area: "mind", title: "Old one" });
    await store.skip(old.id);
    const k = await store.addKarma(await store.today(), { area: "mind", title: "Read" });
    await store.skip(k.id, "too tired");
    expect((await whyNow(store)).why).toBe("right after a bad moment");
  });

  it("stops coaching at signs of crisis and shows the help line", async () => {
    const k = await store.addKarma(T, { area: "body", title: "Walk" });
    answers.chat = {
      reply: "I'm here with you.",
      mode: "yoddha",
      verse: "BG 2.3",
      actions: [{ type: "complete_karma", id: k.id }],
    };
    const r = await chat(store, ctx.models, "I don't want to live anymore");
    expect(r.mode).toBe("sakha");
    expect(r.verse).toBeNull();
    expect(r.actions).toEqual([]);
    expect(r.reply).toContain("14416");
    expect(seen.chat![0]).toContain("CRISIS:");
    expect((await store.day(T))[0]!.status).toBe("pending");
    const msg = (await store.messages()).at(-1)!;
    expect(msg.meta.helpline).toMatchObject({ phone: "14416" });
  });

  it("pins a voice when asked", async () => {
    answers.chat = {
      reply: "As you wish.",
      mode: "sakha",
      actions: [{ type: "pin_mode", mode: "guru" }],
    };
    await chat(store, ctx.models, "talk to me like an elder");
    expect((await store.user()).settings.persona).toBe("guru");
    answers.chat = { reply: "Steady now.", mode: "yoddha", actions: [] };
    const r = await chat(store, ctx.models, "ok");
    expect(r.mode).toBe("guru");
    expect(seen.chat![1]).toContain("VOICE: the user pinned");
  });

  it("writes the weekly review, lighter after a weak week, and a plain one without a model", async () => {
    for (let i = 0; i < 6; i++) {
      const k = await store.addKarma(day(-6 + i), { area: "body", title: `Karma ${i}` });
      if (i < 2) await store.complete(k.id);
    }
    answers.review = {
      body: "A hard week, Pārtha. Two of six done.",
      change: "Gym at 18:00 instead of 07:00.",
    };
    const w = await weeklyReview(ctx, day(-1));
    expect(w).toMatchObject({ kind: "weekly", period: "2026-W48" });
    expect(w.data.lighter).toBe(true);
    expect((await store.messages()).at(-1)!.content).toContain(
      "One change for next week: Gym at 18:00",
    );
    answers.review = undefined;
    const plain = await weeklyReview(ctx, day(-1));
    expect(plain.id).toBe(w.id); // one letter per week
    expect(plain.body).toContain("2 of 6 karma done (33%)");
    // the next plan is lighter
    expect((await rhythmState(store, day(1))).load.reasons.join()).toContain("lighter, not harder");
  });

  it("writes the monthly letter (only real verses) and Sārathi's report card", async () => {
    await conn.db
      .insert(verses)
      .values({
        id: "BG 6.5",
        work: "Bhagavad Gītā",
        chapter: 6,
        verse: 5,
        sanskrit: "(test text)",
        source: "test fixture",
      })
      .onConflictDoNothing();
    const k = await store.addKarma("2026-11-10", { area: "career", title: "Ship it" });
    await store.complete(k.id);
    answers.letter = { body: "November was a beginning.", verse: "BG 99.1" };
    const l = await monthlyLetter(ctx, "2026-11");
    expect(l.data.verse).toBeNull();
    answers.letter = { body: "November was a beginning.", verse: "BG 6.5" };
    expect((await monthlyLetter(ctx, "2026-11")).data.verse).toBe("BG 6.5");
    const card = await reportCard(ctx, "2026-11");
    expect(card.kind).toBe("report");
    expect(card.body).toContain("Plans followed: 100%");
    expect(card.body).toMatch(/Cost: \$0\.0\d over \d+ model calls/);
    expect((await letterList(ctx, { q: "NOVEMBER beginning" })).map((x) => x.kind)).toEqual([
      "monthly",
    ]);
    expect((await letterList(ctx, { sort: "name" })).map((x) => x.kind)).toEqual([
      "monthly",
      "report",
    ]);
    expect(await letterList(ctx, { q: "nothing like this" })).toEqual([]);
  });

  it("extracts patterns that stand on real deviations", async () => {
    const a = await store.addKarma(day(-8), { area: "body", title: "Gym" });
    const b = await store.addKarma(day(-1), { area: "body", title: "Gym" });
    await store.skip(a.id);
    await store.skip(b.id);
    const [d1, d2] = (await store.deviations()).sort((x, y) => x.id - y.id);
    await store.answerDeviation(d1!.id, "up till 2 after a Sunday film");
    await store.answerDeviation(d2!.id, "late Sunday again");
    answers.patterns = {
      patterns: [
        {
          area: "body",
          text: "The gym fails after late Sunday nights",
          confidence: 0.7,
          evidence: [d1!.id, d2!.id],
        },
        { area: "money", text: "Made up with no evidence", confidence: 0.9, evidence: [9999] },
      ],
    };
    expect(await extractPatterns(ctx)).toMatchObject({ added: 1 });
    const first = (await patternList(ctx, {}))[0]!;
    answers.patterns = {
      patterns: [
        {
          area: "body",
          text: "Morning gym fails after Sunday nights past 1 am",
          confidence: 0.8,
          evidence: [d2!.id],
          replaces: first.id,
        },
      ],
    };
    await extractPatterns(ctx);
    expect((await patternList(ctx, { q: "sunday GYM" })).map((p) => p.text)).toEqual([
      "Morning gym fails after Sunday nights past 1 am",
    ]);
    expect((await patternList(ctx, { all: true })).length).toBe(2);
    expect(await rhythm.context!(ctx, T)).toContain("PATTERNS");
  });

  it("keeps assessments, a life mode with an end, rewards and the status window", async () => {
    const u0 = await store.user();
    await store.updateUser({ settings: { ...u0.settings, startedAt: undefined } });
    const a = await addAssessment(ctx, {
      kind: "day0",
      day: day(-3),
      wheel: { body: 4, mind: 6, career: 7 },
      fitness: { pushups: 18, plankSeconds: 70 },
      measurements: { weightKg: 78.5, waistCm: 88 },
    });
    expect(a.data).toMatchObject({ wheel: { body: 4 } });
    expect((await store.user()).settings.startedAt).toBe(day(-3));
    expect((await rhythmState(store, T)).observe).toMatchObject({ on: true, day: 4 });
    const ms = await conn.db.select().from(metrics);
    expect(ms.map((m) => m.kind).sort()).toEqual([
      "fitness_plank",
      "fitness_pushups",
      "waist",
      "weight",
    ]);

    await setLifeMode(ctx, { mode: "sick", until: T });
    expect((await rhythmState(store, T)).load).toMatchObject({ load: "minimal", maxKarma: 3 });
    expect(await rhythm.context!(ctx, T)).toContain("LIFE MODE: Sick");
    expect(await expireLifeMode(ctx)).toBe("sick");
    expect((await rhythmState(store, day(1))).lifeMode.mode).toBe("normal");

    await addReward(ctx, { adhyaya: 1, text: "A new book" });
    await addReward(ctx, { adhyaya: 5, text: "A weekend trip" });
    expect((await checkRewards(ctx)).map((r) => r.text)).toEqual(["A new book"]);
    expect((await rewards(ctx)).filter((r) => r.unlockedAt).length).toBe(1);
    expect(await checkRewards(ctx)).toEqual([]);
    expect((await store.messages()).at(-1)!.content).toContain("A new book");

    const k = await store.addKarma(T, { area: "body", title: "Walk", minutes: 30 });
    await store.complete(k.id, { effort: 4, mood: 5 });
    const r = await rathi(ctx);
    expect(r.titles[0]).toBe("Padāti");
    expect(r.stats.find((s) => s.key === "bala")!.value).toBeGreaterThan(0);
    expect(r.quests.main?.title).toBe("Walk");
  });

  it("adds a kind recovery quest after a bad day, and runs the night in order", async () => {
    for (const t of ["A", "B", "C"]) await store.addKarma(T, { area: "body", title: t });
    await store.addKarma(day(1), { area: "mind", title: "Read" });
    await nightBeforePlan(ctx);
    await afterPlanned(ctx, day(1));
    const list = await store.day(day(1));
    expect(list.some((k) => (k.detail ?? "").startsWith("Recovery quest"))).toBe(true);
    await afterPlanned(ctx, day(1));
    expect((await store.day(day(1))).length).toBe(list.length); // only once
  });

  it("serves the Kāla page's API", async () => {
    const app = api(store, ctx.models, null, () => [], ctx);
    const h = { host: "127.0.0.1:4317", "content-type": "application/json" };
    const r = await app.request("/api/rhythm", { headers: h });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ lifeMode: { mode: "normal" } });
    const post = await app.request("/api/assessments", {
      method: "POST",
      headers: h,
      body: JSON.stringify({ kind: "monthly", wheel: { body: 11 } }),
    });
    expect(post.status).toBe(400);
    expect(
      (
        await app.request("/api/rewards", {
          method: "POST",
          headers: h,
          body: JSON.stringify({ adhyaya: 2, text: "Shoes" }),
        })
      ).status,
    ).toBe(201);
    expect(await (await app.request("/api/letters?q=none", { headers: h })).json()).toEqual([]);
    expect((await app.request("/api/calendar", { headers: h })).status).toBe(200);
    expect(
      (
        await app.request("/api/rhythm/mode", {
          method: "PATCH",
          headers: h,
          body: JSON.stringify({ mode: "travel", until: day(3) }),
        })
      ).status,
    ).toBe(200);
    expect((await (await app.request("/api/rhythm", { headers: h })).json()).lifeMode.mode).toBe(
      "travel",
    );
  });
});
