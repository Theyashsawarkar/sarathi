// biome-ignore-all lint/suspicious/noExplicitAny: the API's JSON, read loosely in tests
/**
 * The gym against a real Postgres: sarathi_test_gym (never the user's).
 * Made-up person and data; the model is a fake provider (no network).
 */
import { connect, databaseUrl, metrics, sets } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models, type Request } from "@sarathi/models";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EXERCISES } from "../src/features/gym/exercises.js";
import { gym } from "../src/features/gym.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_DATABASE_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_gym");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null; // never a real database

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let clock = new Date("2026-11-30T07:00:00+05:30");
let store: Store;
const pushed: { name: string; data: unknown }[] = [];
const asked: { job: string; req: Request }[] = [];

let reply: unknown;
const PROGRAMME = {
  name: "Full body, 3 days",
  deloadEvery: 4,
  notes: "Start light; form first.",
  progression: "Double progression.",
  days: [
    {
      name: "Day A",
      focus: "squat and push",
      exercises: [
        { slug: "goblet-squat", sets: 3, reps: "8-12", kg: 12, rpe: 8, tempo: "3-1-1-0" },
        { slug: "dumbbell-curl", sets: 2, reps: "10-12", kg: 7.5, group: "A" },
        { slug: "overhead-triceps-extension", sets: 2, reps: "10-12", kg: 7.5, group: "A" },
        { slug: "plank", sets: 2, seconds: 30 },
        { slug: "barbell-back-squat", sets: 3, reps: 5 },
        { slug: "made-up-move", sets: 3, reps: 10 },
      ],
    },
    { name: "Day B", exercises: [{ slug: "push-up", sets: 3, reps: "8-15" }] },
  ],
};

const models = new Models({
  config: {
    providers: {},
    jobs: { programme: ["fake"], vision: ["fake"], chat: ["fake"] },
    dailyUsdCap: 1,
  },
  custom: {
    fake: async (_m, req) => {
      const job = JSON.stringify(req.messages).includes("gym equipment") ? "vision" : "programme";
      asked.push({ job, req });
      const text =
        job === "vision"
          ? JSON.stringify({
              equipment: [
                { slug: "dumbbells", minKg: 2.5, maxKg: 20, note: "rack" },
                { slug: "spaceship", note: "not real" },
                { slug: "bench" },
              ],
            })
          : `\`\`\`json\n${JSON.stringify(reply)}\n\`\`\``;
      return { text, provider: "fake", model: "m", ms: 1 };
    },
  },
});

let app: ReturnType<typeof api>;
const H = { host: "127.0.0.1:4317", "content-type": "application/json" };
const req = async <T = any>(method: string, path: string, body?: unknown): Promise<T> => {
  const r = await app.request(path, {
    method,
    headers: H,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${JSON.stringify(j)}`);
  return j as T;
};

d("gym", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
    app = api(store, models, null, () => [], {
      toPhone: (name, data) => pushed.push({ name, data }),
    });
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    clock = new Date("2026-11-30T07:00:00+05:30");
    pushed.length = 0;
    asked.length = 0;
    reply = PROGRAMME;
    await conn.db.execute(
      sql`truncate users, profile_facts, goals, karma, karma_feedback, day_reviews, metrics, events, places, equipment, exercises, programmes, workouts, sets restart identity cascade`,
    );
    await store.updateUser({ name: "Test Lifter" });
    await gym.start!({
      store,
      models,
      log: () => {},
      notify: () => {},
      toPhone: () => {},
    });
  });

  it("seeds the library and searches it with filters", async () => {
    const all = await req<any[]>("GET", "/api/gym/exercises");
    expect(all.length).toBe(EXERCISES.length);
    expect(all.length).toBeGreaterThanOrEqual(55);
    const names = all.map((e) => e.name);
    expect(names).toEqual(
      [...names].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })),
    );
    const squats = await req<any[]>("GET", "/api/gym/exercises?q=SQUAT%20goblet");
    expect(squats.map((e) => e.slug)).toEqual(["goblet-squat"]);
    expect(await req<any[]>("GET", "/api/gym/exercises?q=baithak")).toHaveLength(1);
    const chest = await req<any[]>("GET", "/api/gym/exercises?muscle=chest&equipment=dumbbells");
    expect(chest.length).toBeGreaterThan(0);
    expect(
      chest.every((e) => e.muscles.includes("chest") && e.equipment.includes("dumbbells")),
    ).toBe(true);
    const desc = await req<any[]>("GET", "/api/gym/exercises?sort=name-desc");
    expect(desc[0].name).toBe(names.at(-1));
    const one = await req<any>("GET", "/api/gym/exercises/push-up");
    expect(one.procedure.length).toBeGreaterThan(2);
    expect(one.cues.length).toBeGreaterThanOrEqual(2);
    expect(one.breathing).toBeTruthy();
    // seeding twice upserts
    await gym.start!({ store, models, log: () => {}, notify: () => {}, toPhone: () => {} });
    expect((await req<any[]>("GET", "/api/gym/exercises")).length).toBe(EXERCISES.length);
  });

  it("keeps places with equipment, proposes from a photo, and filters by what fits", async () => {
    const home = await req<any>("POST", "/api/gym/places", {
      name: "Home",
      kind: "home",
      equipment: [{ slug: "dumbbells", minKg: 2.5, maxKg: 10 }, { slug: "nonsense" }],
    });
    expect(home.isDefault).toBe(true);
    expect(home.equipment).toEqual([
      expect.objectContaining({ slug: "dumbbells", minKg: 2.5, maxKg: 10, stepKg: 2.5 }),
    ]);
    const p = await req<any>("POST", "/api/gym/places/propose", {
      photo: `data:image/png;base64,${Buffer.from("fake image bytes").toString("base64")}`,
    });
    expect(p.proposed.map((e: any) => e.slug)).toEqual(["dumbbells", "bench"]);
    const v = asked.find((a) => a.job === "vision")!;
    expect(JSON.stringify(v.req.messages)).toContain("data:image/png;base64");
    const gymPlace = await req<any>("POST", "/api/gym/places", {
      name: "Iron Temple",
      isDefault: true,
      equipment: [...p.proposed, { slug: "barbell" }, { slug: "squat-rack" }, { slug: "cable" }],
    });
    const list = await req<any[]>("GET", "/api/gym/places");
    expect(list.map((x) => x.name)).toEqual(["Iron Temple", "Home"]);
    expect((await req<any[]>("GET", "/api/gym/places?q=temple")).length).toBe(1);
    const fitsHome = await req<any[]>(`GET`, `/api/gym/exercises?place=${home.id}&fits=1`);
    expect(fitsHome.some((e) => e.slug === "barbell-back-squat")).toBe(false);
    expect(fitsHome.some((e) => e.slug === "push-up")).toBe(true);
    const edited = await req<any>("PATCH", `/api/gym/places/${home.id}`, {
      equipment: [{ slug: "pullup-bar" }],
    });
    expect(edited.equipment.map((e: any) => e.slug)).toEqual(["pullup-bar"]);
    await req("DELETE", `/api/gym/places/${gymPlace.id}`);
    expect((await req<any[]>("GET", "/api/gym/places"))[0].isDefault).toBe(true);
  });

  it("builds a programme, drops what the place can't do, and runs today's workout", async () => {
    await store.learn([{ area: "body", key: "injury", value: "old left knee sprain" }]);
    const place = await req<any>("POST", "/api/gym/places", {
      name: "Home",
      equipment: [{ slug: "dumbbells", minKg: 2.5, maxKg: 20, stepKg: 2.5 }],
    });
    const prog = await req<any>("POST", "/api/gym/programme", {
      goal: "muscle",
      daysPerWeek: 3,
      minutes: 45,
      placeId: place.id,
    });
    expect(prog.body.dropped.sort()).toEqual(["barbell-back-squat", "made-up-move"]);
    expect(prog.body.askInjuries).toBe(false);
    const ask = asked.find((a) => a.job === "programme")!;
    expect(JSON.stringify(ask.req.messages)).toContain("old left knee sprain");
    expect(JSON.stringify(ask.req.messages)).not.toContain("barbell-back-squat |");

    // no gym karma yet: the plan shows, unscheduled
    let t = await req<any>("GET", "/api/gym/today");
    expect(t.scheduled).toBe(false);
    expect(t.dayName).toBe("Day A");
    expect(t.session.map((e: any) => e.slug)).toEqual([
      "goblet-squat",
      "dumbbell-curl",
      "overhead-triceps-extension",
      "plank",
    ]);
    expect(t.session[0].sets[0]).toMatchObject({ reps: 8, kg: 12.5, restS: 90 });
    expect(t.session[1].sets[0].restS).toBe(15); // superset: straight on

    // the planner hears about it
    const ctxText = await gym.context!(
      { store, models, log: () => {}, notify: () => {}, toPhone: () => {} },
      "2026-11-30",
    );
    expect(ctxText).toContain("Gym: Day A");

    const k = await store.addKarma("2026-11-30", {
      area: "body",
      title: "Gym: Day A",
      minutes: 45,
    });
    t = await req<any>("GET", "/api/gym/today");
    expect(t.karma.id).toBe(k.id);

    // sets, with rest decided and pushed to the phone
    const s1 = await req<any>("POST", "/api/gym/sets", {
      exercise: "goblet squat",
      reps: 12,
      kg: 12.5,
      rpe: 9.5,
    });
    expect(s1.set).toMatchObject({ slug: "goblet-squat", idx: 0, plannedReps: 8, reps: 12 });
    expect(s1.rest.restS).toBe(120); // muscle, compound, hard set: 90 + 30
    expect(s1.next).toMatchObject({ slug: "goblet-squat", idx: 1 });
    expect(pushed.at(-1)).toMatchObject({ name: "rest" });
    expect((pushed.at(-1)!.data as any).endsAt).toBe(s1.rest.endsAt);

    const plus = await req<any>("POST", `/api/gym/sets/${s1.set.id}/rest`, { kind: "+15" });
    expect(plus.rest.restS).toBe(135);
    expect(plus.set.adjustments[0].kind).toBe("+15");

    clock = new Date(clock.getTime() + 180_000);
    const s2 = await req<any>("POST", "/api/gym/sets", {
      workoutId: s1.set.workoutId,
      exercise: "goblet-squat",
      reps: 10,
      kg: 12.5,
      rpe: 8,
      restBeforeS: 140,
    });
    expect(s2.set.idx).toBe(1);
    const w = await req<any>("GET", `/api/gym/workouts/${s1.set.workoutId}`);
    expect(w.sets[0].actualRestS).toBe(140);
    expect(w.karmaId).toBe(k.id);

    // the clock decides the rest when the timer doesn't say
    clock = new Date(clock.getTime() + 150_000);
    await req("POST", "/api/gym/sets", { exercise: "goblet-squat", reps: 9, kg: 12.5, rpe: 9 });
    const w2 = await req<any>("GET", `/api/gym/workouts/${s1.set.workoutId}`);
    expect(w2.sets[1].actualRestS).toBe(150 - 9 * 5);
    expect(w2.next).toMatchObject({ slug: "dumbbell-curl", group: "A" });

    // a superset: curl → triceps with 15 s, then rest after the round
    const c1 = await req<any>("POST", "/api/gym/sets", {
      exercise: "dumbbell-curl",
      reps: 12,
      kg: 7.5,
    });
    expect(c1.rest.restS).toBe(15);
    expect(c1.next.slug).toBe("overhead-triceps-extension");
    const t1 = await req<any>("POST", "/api/gym/sets", {
      exercise: "overhead-triceps-extension",
      reps: 12,
      kg: 7.5,
    });
    expect(t1.next).toMatchObject({ slug: "dumbbell-curl", idx: 1 });
    expect(t1.rest.restS).toBe(60);

    // skip
    const sk = await req<any>("POST", `/api/gym/sets/${t1.set.id}/rest`, { kind: "skip" });
    expect(sk.rest.endsAt).toBe(clock.toISOString());

    // finish: completes the karma with feedback
    const f = await req<any>("POST", "/api/gym/finish", { feel: 4, note: "felt strong" });
    expect(f.completed).toBe(true);
    const day = await store.day("2026-11-30");
    expect(day[0]!.status).toBe("done");
    const fb = await store.feedbackFor("2026-11-30");
    expect(JSON.stringify(fb)).toContain("felt strong");
    await expect(
      req("POST", "/api/gym/sets", { workoutId: f.workout.id, exercise: "plank", seconds: 30 }),
    ).rejects.toThrow(/400/);

    // history and charts
    const h = await req<any[]>("GET", "/api/gym/history");
    expect(h[0]).toMatchObject({ name: "Day A", sets: 5, finished: true, feel: 4 });
    expect((await req<any[]>("GET", "/api/gym/history?q=strong")).length).toBe(1);
    expect((await req<any[]>("GET", "/api/gym/history?q=deadlift")).length).toBe(0);
    const st = await req<any>("GET", "/api/gym/stats");
    expect(st.volume[0].kg).toBe(Math.round(12.5 * 31 + 7.5 * 24));
    expect(st.tops[0].slug).toBe("goblet-squat");

    // next time: Day B in rotation
    clock = new Date("2026-12-02T07:00:00+05:30");
    expect((await req<any>("GET", "/api/gym/today")).dayName).toBe("Day B");
  });

  it("progresses the weight, learns rest, and analyses rest", async () => {
    const place = await req<any>("POST", "/api/gym/places", {
      name: "Home",
      equipment: [{ slug: "dumbbells", minKg: 2.5, maxKg: 20, stepKg: 2.5 }],
    });
    reply = { ...PROGRAMME, days: [PROGRAMME.days[0]] }; // one day, every time
    await req("POST", "/api/gym/programme", { goal: "muscle", placeId: place.id });
    // three days in a row of goblet squats, always resting 30 s more than planned
    for (let i = 0; i < 3; i++) {
      clock = new Date(Date.parse(`2026-11-${10 + i * 2}T07:00:00+05:30`));
      for (let s = 0; s < 3; s++) {
        const r = await req<any>("POST", "/api/gym/sets", {
          exercise: "goblet-squat",
          reps: 12,
          kg: 12.5,
          rpe: 7,
          ...(s > 0 ? { restBeforeS: 120 } : {}),
        });
        clock = new Date(clock.getTime() + 150_000);
        if (s === 2) expect(r.next.slug).toBe("dumbbell-curl");
      }
      await req("POST", "/api/gym/finish", {});
    }
    clock = new Date("2026-11-30T07:00:00+05:30");
    const t = await req<any>("GET", "/api/gym/today");
    // every set hit 12 at RPE 7 → the next dumbbell
    expect(t.session[0].sets[0]).toMatchObject({ kg: 15, reps: 8 });
    expect(t.session[0].why).toContain("15 kg");
    const a = await req<any>("GET", "/api/gym/analysis");
    expect(a.restsLonger[0]).toMatchObject({ slug: "goblet-squat" });
    expect(a.learnt[0].note).toMatch(
      /^You add 30 s on 100% of Goblet squat sets, so its rest is now 2:00\.$/,
    );
    expect(t.session[0].sets[0].restS).toBe(120);
  });

  it("lowers readiness on bad sleep, and logs through Saṃvāda actions", async () => {
    await conn.db.insert(metrics).values({
      userId: (await store.user()).id,
      kind: "sleep",
      at: new Date("2026-11-30T05:30:00+05:30"),
      value: 5,
      unit: "h",
    });
    const t = await req<any>("GET", "/api/gym/today");
    expect(t.readiness).toMatchObject({ level: "low", sleepH: 5 });
    const ctx = { store, models, log: () => {}, notify: () => {}, toPhone: () => {} };
    const logSet = gym.actions!.find((a) => a.type === "log_set")!;
    expect(logSet.schema.safeParse({ exercise: "push-ups", reps: 15 }).success).toBe(true);
    const r = (await logSet.run(ctx, { exercise: "push-ups", reps: 15 })) as any;
    expect(r.set.slug).toBe("push-up");
    const fin = gym.actions!.find((a) => a.type === "finish_workout")!;
    const f = (await fin.run(ctx, { feel: 3 })) as any;
    expect(f.workout.endedAt).toBeTruthy();
    expect(f.completed).toBe(false); // no gym karma today
    expect(await conn.db.select().from(sets).where(eq(sets.slug, "push-up"))).toHaveLength(1);
  });

  it("refuses bad input", async () => {
    await expect(req("POST", "/api/gym/sets", { exercise: "levitation", reps: 3 })).rejects.toThrow(
      /400/,
    );
    await expect(req("POST", "/api/gym/places", { name: "" })).rejects.toThrow(/400/);
    await expect(req("GET", "/api/gym/exercises/nope")).rejects.toThrow(/404/);
  });
});
