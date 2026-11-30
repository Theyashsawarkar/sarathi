/**
 * The System layer (Rathī): the five stats from real data, quests, tapas
 * with rest days, titles and the user's own rewards tied to levels; plus
 * the assessments (day 0 and monthly) and the life calendar mode.
 */
import { randomUUID } from "node:crypto";
import {
  activeLifeMode,
  addDays,
  LIFE_MODES,
  type LifeMode,
  type LifeModeName,
  levelOf,
  newlyUnlocked,
  questsOf,
  type Reward,
  STATS,
  statScores,
  tapasDetail,
  titles,
  zonedTime,
} from "@sarathi/core";
import {
  assessments,
  deviations,
  events,
  karma,
  karmaFeedback,
  metrics,
  outfits,
  workouts,
} from "@sarathi/db";
import { and, desc, eq, gte, isNotNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Ctx } from "../types.js";
import { nights } from "./state.js";

/** The five stats over the last 28 days. */
export async function stats(ctx: Ctx, day?: string) {
  const { store } = ctx;
  const u = await store.user();
  const to = day ?? (await store.today());
  const from = addDays(to, -27);
  const tz = u.timezone;
  const start = zonedTime(from, "00:00", tz);
  const end = zonedTime(addDays(to, 1), "00:00", tz);
  const ks = await store.db
    .select({
      id: karma.id,
      area: karma.area,
      status: karma.status,
      effort: karmaFeedback.effort,
      mood: karmaFeedback.mood,
    })
    .from(karma)
    .leftJoin(karmaFeedback, eq(karmaFeedback.karmaId, karma.id))
    .where(and(eq(karma.userId, u.id), gte(karma.day, from), lte(karma.day, to)));
  const byId = new Map<number, (typeof ks)[number]>();
  for (const k of ks) if (!byId.has(k.id) || k.effort != null) byId.set(k.id, k);
  const n = await nights(store, from, to);
  const avgOf = (xs: (number | null | undefined)[]) => {
    const v = xs.filter((x): x is number => typeof x === "number");
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const steps = await store.db
    .select({
      day: sql<string>`(${metrics.at} at time zone ${tz})::date::text`,
      v: sql<number>`sum(${metrics.value})::float`,
    })
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        eq(metrics.kind, "steps"),
        gte(metrics.at, start),
        lt(metrics.at, end),
      ),
    )
    .groupBy(sql`1`);
  const [w] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(workouts)
    .where(
      and(
        eq(workouts.userId, u.id),
        gte(workouts.day, from),
        lte(workouts.day, to),
        isNotNull(workouts.endedAt),
      ),
    );
  const reviews = (await store.reviews({ limit: 60 })).filter((r) => r.day >= from && r.day <= to);
  const [agent] = await store.db
    .select({ n: sql<number>`count(distinct (${events.at} at time zone ${tz})::date)::int` })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "agent"),
        gte(events.at, start),
        lt(events.at, end),
      ),
    );
  const logged = reviews.filter((r) => r.expensesLogged).length;
  const [worn] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(outfits)
    .where(
      and(
        eq(outfits.userId, u.id),
        gte(outfits.day, from),
        lte(outfits.day, to),
        eq(outfits.worn, true),
      ),
    );
  const [ans] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(deviations)
    .where(
      and(eq(deviations.userId, u.id), gte(deviations.day, from), isNotNull(deviations.answer)),
    );
  const s = statScores({
    karma: [...byId.values()],
    sleepHours: avgOf(n.map((x) => x.sleep)),
    steps: steps.length ? avgOf(steps.map((x) => x.v)) : null,
    workouts: w?.n ?? 0,
    reviewMood: avgOf(reviews.map((r) => r.mood)),
    reviewEnergy: avgOf(reviews.map((r) => r.energy)),
    lateScreenNights: n.filter((x) => (x.lateScreen ?? 0) >= 45).length,
    agentDays: agent?.n ?? 0,
    loggedDays: logged,
    windowDays: 28,
    outfitsWorn: worn?.n ?? 0,
    answered: ans?.n ?? 0,
  });
  return s.map((x) => ({ ...x, name: STATS[x.key] }));
}

/** The status window: level, puṇya, tapas (with rest days), stats, titles, quests, rewards. */
export async function rathi(ctx: Ctx) {
  const { store } = ctx;
  const today = await store.today();
  const total = await store.punyaTotal();
  const level = levelOf(total);
  const t = await store.tallies(addDays(today, -400), today);
  const tp = tapasDetail(t, today, { restEvery: 7 });
  const st = await stats(ctx, today);
  const list = await store.day(today);
  const q = questsOf(list);
  const goals = await store.goals({ status: "active" });
  return {
    day: today,
    level,
    punya: total,
    tapas: tp.days,
    restDays: tp.rest,
    stats: st,
    titles: titles(level.adhyaya, st, tp.days),
    quests: {
      daily: q.daily,
      main: q.main,
      side: q.side,
      recovery: q.recovery,
      milestones: goals
        .filter((g) => g.due)
        .map((g) => ({ id: g.id, title: g.title, due: g.due, area: g.area })),
    },
    rewards: await rewards(ctx),
  };
}

// ───────────────────────── rewards ─────────────────────────

export async function rewards(ctx: Ctx): Promise<Reward[]> {
  const u = await ctx.store.user();
  const r = (u.settings as Record<string, unknown>).rewards;
  return Array.isArray(r) ? (r as Reward[]) : [];
}

export const RewardInput = z.object({
  adhyaya: z.number().int().min(1).max(18),
  text: z.string().min(1).max(300),
});

export async function addReward(ctx: Ctx, input: z.input<typeof RewardInput>) {
  const r = RewardInput.parse(input);
  const list = [...(await rewards(ctx)), { id: randomUUID().slice(0, 8), ...r, unlockedAt: null }];
  await ctx.store.updateUser({ settings: { rewards: list } });
  return list;
}

export async function removeReward(ctx: Ctx, id: string) {
  const list = (await rewards(ctx)).filter((r) => r.id !== id);
  await ctx.store.updateUser({ settings: { rewards: list } });
  return list;
}

/** Unlocks rewards the level has reached, and announces each. */
export async function checkRewards(ctx: Ctx) {
  const list = await rewards(ctx);
  const level = levelOf(await ctx.store.punyaTotal());
  const fresh = newlyUnlocked(list, level.adhyaya);
  if (!fresh.length) return [];
  const at = ctx.store.now().toISOString();
  await ctx.store.updateUser({
    settings: { rewards: list.map((r) => (fresh.includes(r) ? { ...r, unlockedAt: at } : r)) },
  });
  for (const r of fresh) {
    await ctx.store.say(
      "sarathi",
      `Adhyāya ${level.adhyaya} reached, Dhanañjaya. You earned what you promised yourself: ${r.text}. Go and enjoy it.`,
      { reward: r.id },
      "sakha",
    );
    ctx.notify("Reward unlocked", r.text);
  }
  return fresh;
}

// ───────────────────────── life mode ─────────────────────────

export const LifeModeInput = z.object({
  mode: z.enum(Object.keys(LIFE_MODES) as [LifeModeName, ...LifeModeName[]]),
  until: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  note: z.string().max(500).nullable().optional(),
});

export async function setLifeMode(ctx: Ctx, input: z.input<typeof LifeModeInput>) {
  const m = LifeModeInput.parse(input);
  const value: LifeMode = { mode: m.mode, until: m.until ?? null, note: m.note ?? null };
  await ctx.store.updateUser({ settings: { lifeMode: m.mode === "normal" ? null : value } });
  return activeLifeMode(value, await ctx.store.today());
}

/** A mode past its last day goes back to normal, said once. */
export async function expireLifeMode(ctx: Ctx) {
  const u = await ctx.store.user();
  const m = (u.settings as { lifeMode?: LifeMode | null }).lifeMode;
  if (!m || m.mode === "normal") return null;
  const tomorrow = addDays(await ctx.store.today(), 1);
  if (activeLifeMode(m, tomorrow).mode !== "normal") return null;
  await ctx.store.updateUser({ settings: { lifeMode: null } });
  await ctx.store.say(
    "sarathi",
    `The ${m.mode} days are over; tomorrow is a normal day again.`,
    { lifeMode: "normal" },
    "guru",
  );
  return m.mode;
}

// ───────────────────────── assessments ─────────────────────────

const n10 = z.number().min(1).max(10);
export const AssessmentInput = z.object({
  kind: z.enum(["day0", "monthly"]),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** the wheel of life: each area 1–10 */
  wheel: z
    .object({
      body: n10.optional(),
      mind: n10.optional(),
      career: n10.optional(),
      money: n10.optional(),
      people: n10.optional(),
      style: n10.optional(),
      habits: n10.optional(),
    })
    .optional(),
  fitness: z
    .object({
      pushups: z.number().int().min(0).optional(),
      plankSeconds: z.number().min(0).optional(),
      km1Seconds: z.number().min(0).optional(),
    })
    .optional(),
  measurements: z
    .object({
      weightKg: z.number().positive().optional(),
      waistCm: z.number().positive().optional(),
      chestCm: z.number().positive().optional(),
      hipsCm: z.number().positive().optional(),
      bodyFatPct: z.number().min(0).max(80).optional(),
    })
    .optional(),
  money: z
    .object({
      savingsRupees: z.number().optional(),
      debtRupees: z.number().optional(),
      monthlyIncomeRupees: z.number().optional(),
    })
    .optional(),
  note: z.string().max(4000).optional(),
});

const METRIC: Record<string, [string, string]> = {
  pushups: ["fitness_pushups", "reps"],
  plankSeconds: ["fitness_plank", "s"],
  km1Seconds: ["fitness_1km", "s"],
  weightKg: ["weight", "kg"],
  waistCm: ["waist", "cm"],
  chestCm: ["chest", "cm"],
  hipsCm: ["hips", "cm"],
  bodyFatPct: ["body_fat", "%"],
};

/** Saves an assessment, and its numbers as metrics (so trends see them). */
export async function addAssessment(ctx: Ctx, input: z.input<typeof AssessmentInput>) {
  const a = AssessmentInput.parse(input);
  const u = await ctx.store.user();
  const day = a.day ?? (await ctx.store.today());
  const { kind, day: _d, ...data } = a;
  const [row] = await ctx.store.db
    .insert(assessments)
    .values({ userId: u.id, kind, day, data })
    .returning();
  const at = zonedTime(day, "12:00", u.timezone);
  const rows = Object.entries({ ...(a.fitness ?? {}), ...(a.measurements ?? {}) })
    .filter(([k, v]) => METRIC[k] && typeof v === "number")
    .map(([k, v]) => ({
      userId: u.id,
      kind: METRIC[k]![0],
      unit: METRIC[k]![1],
      at,
      value: v as number,
      source: "assessment",
      data: { assessment: row!.id },
    }));
  if (rows.length) await ctx.store.db.insert(metrics).values(rows).onConflictDoNothing();
  if (kind === "day0" && !(u.settings as Record<string, unknown>).startedAt)
    await ctx.store.updateUser({ settings: { startedAt: day } });
  return row!;
}

export async function assessmentList(ctx: Ctx, o: { kind?: string } = {}) {
  const u = await ctx.store.user();
  const conds = [eq(assessments.userId, u.id)];
  if (o.kind) conds.push(eq(assessments.kind, o.kind));
  return ctx.store.db
    .select()
    .from(assessments)
    .where(and(...conds))
    .orderBy(desc(assessments.day), desc(assessments.id));
}

/** A stats snapshot for the day, kept as an event so the trend can be drawn. */
export async function snapshotStats(ctx: Ctx) {
  const day = await ctx.store.today();
  const u = await ctx.store.user();
  const already = await ctx.store.db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "rhythm"),
        eq(events.kind, "stats"),
        sql`${events.data}->>'day' = ${day}`,
      ),
    )
    .limit(1);
  if (already.length) return;
  const s = await stats(ctx, day);
  await ctx.store.addEvents([
    {
      source: "rhythm",
      kind: "stats",
      at: ctx.store.now(),
      data: { day, ...Object.fromEntries(s.map((x) => [x.key, x.value])) },
    },
  ]);
}
