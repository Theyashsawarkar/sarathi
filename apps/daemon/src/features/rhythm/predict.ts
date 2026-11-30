/**
 * Tomorrow, predicted each night (the chance each karma gets done, mood,
 * energy, bedtime, screen time), and scored the next night: every big miss
 * becomes a deviation, and the scores make the predictability trend.
 */
import {
  activeLifeMode,
  addDays,
  bedMinutes,
  bedTime,
  chanceDone,
  isoWeek,
  type LifeMode,
  localParts,
  missOf,
  type PredictionKind,
  predictabilityTrend,
  recentLevel,
  scorePrediction,
  zonedTime,
} from "@sarathi/core";
import { dayReviews, deviations, events, karma, metrics, predictions } from "@sarathi/db";
import { and, asc, desc, eq, gte, inArray, isNull, like, lt, lte, or } from "drizzle-orm";
import type { Ctx } from "../types.js";

type Store = Ctx["store"];

/** When they went to bed after a day, as minutes after 18:00: a sleep record, else the last screen activity. */
export async function bedtimeOf(store: Store, day: string): Promise<number | null> {
  const u = await store.user();
  const tz = u.timezone;
  const from = zonedTime(day, "18:00", tz);
  const to = zonedTime(addDays(day, 1), "06:00", tz);
  const [sleep] = await store.db
    .select()
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        eq(metrics.kind, "sleep"),
        gte(metrics.at, from),
        lt(metrics.at, zonedTime(addDays(day, 1), "14:00", tz)),
      ),
    )
    .limit(1);
  const start = sleep?.data?.start;
  if (typeof start === "string" && !Number.isNaN(Date.parse(start)))
    return bedMinutes(localParts(new Date(start), tz).at);
  const [last] = await store.db
    .select({ at: events.at, endAt: events.endAt })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "screen"),
        gte(events.at, from),
        lt(events.at, to),
      ),
    )
    .orderBy(desc(events.at))
    .limit(1);
  if (!last) return null;
  return bedMinutes(localParts(last.endAt ?? last.at, tz).at);
}

/** Screen minutes for a day: the laptop (Sākṣī) plus the phone's screen-time metrics. */
export async function screenOf(store: Store, day: string): Promise<number | null> {
  const u = await store.user();
  const laptop = (await store.sakshiSummary(day)).screen.minutes;
  const phone = await store.db
    .select()
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        or(like(metrics.kind, "%screen%"), eq(metrics.kind, "phone_usage")),
        gte(metrics.at, zonedTime(day, "00:00", u.timezone)),
        lt(metrics.at, zonedTime(addDays(day, 1), "00:00", u.timezone)),
      ),
    );
  const ph = phone.reduce((s, m) => s + (m.unit && /^h/i.test(m.unit) ? m.value * 60 : m.value), 0);
  const total = laptop + ph;
  return total > 0 ? Math.round(total) : null;
}

/** Makes the predictions for a day (replacing any not scored yet). */
export async function predictDay(ctx: Ctx, day: string) {
  const { store } = ctx;
  const u = await store.user();
  const list = (await store.day(day)).filter((k) => k.status !== "moved");
  await store.db
    .delete(predictions)
    .where(
      and(eq(predictions.userId, u.id), eq(predictions.day, day), isNull(predictions.scoredAt)),
    );
  if (!list.length) return { day, made: 0 };
  const from = addDays(day, -42);
  const history = await store.db
    .select({
      day: karma.day,
      title: karma.title,
      area: karma.area,
      at: karma.at,
      status: karma.status,
    })
    .from(karma)
    .where(and(eq(karma.userId, u.id), gte(karma.day, from), lt(karma.day, day)));
  const reviews = await store.db
    .select()
    .from(dayReviews)
    .where(
      and(
        eq(dayReviews.userId, u.id),
        gte(dayReviews.day, addDays(day, -14)),
        lt(dayReviews.day, day),
      ),
    )
    .orderBy(asc(dayReviews.day));
  const mood =
    Math.round(
      recentLevel(
        reviews.map((r) => r.mood),
        3,
      ) * 10,
    ) / 10;
  const energy =
    Math.round(
      recentLevel(
        reviews.map((r) => r.energy),
        3,
      ) * 10,
    ) / 10;
  const beds: number[] = [];
  const screens: number[] = [];
  for (let d = addDays(day, -7); d < day; d = addDays(d, 1)) {
    const b = await bedtimeOf(store, d);
    if (b != null) beds.push(b);
    const s = await screenOf(store, d);
    if (s != null) screens.push(s);
  }
  const bedtime = beds.length ? Math.round(recentLevel(beds, 330)) : null;
  const screen = screens.length ? Math.round(recentLevel(screens, 0)) : null;
  const mode = activeLifeMode((u.settings as { lifeMode?: LifeMode }).lifeMode, day).mode;
  const rows: (typeof predictions.$inferInsert)[] = list.map((k) => {
    const c = chanceDone(k, history, { mood, energy, bedtimeBefore: bedtime, screen, mode });
    return {
      userId: u.id,
      day,
      kind: "karma",
      karmaId: k.id,
      expected: { p: c.p, why: c.why, title: k.title, area: k.area, at: k.at },
    };
  });
  rows.push(
    { userId: u.id, day, kind: "mood", expected: { value: mood } },
    { userId: u.id, day, kind: "energy", expected: { value: energy } },
  );
  if (bedtime != null)
    rows.push({
      userId: u.id,
      day,
      kind: "bedtime",
      expected: { value: bedtime, at: bedTime(bedtime) },
    });
  if (screen != null) rows.push({ userId: u.id, day, kind: "screen", expected: { value: screen } });
  await store.db.insert(predictions).values(rows);
  return { day, made: rows.length };
}

/**
 * Scores the predictions whose day is known: karma and mood/energy once the
 * day is over (`final` scores today's too, at night), bedtime and screen the
 * day after. Big misses become deviations. Gives up after 3 days.
 */
export async function scoreDue(ctx: Ctx, o: { final?: boolean } = {}) {
  const { store } = ctx;
  const u = await store.user();
  const today = await store.today();
  const last = o.final ? today : addDays(today, -1);
  const due = await store.db
    .select()
    .from(predictions)
    .where(
      and(eq(predictions.userId, u.id), isNull(predictions.scoredAt), lte(predictions.day, last)),
    )
    .orderBy(asc(predictions.id));
  const ids = due.map((p) => p.karmaId).filter((x): x is number => x != null);
  const ks = ids.length
    ? await store.db
        .select()
        .from(karma)
        .where(and(eq(karma.userId, u.id), inArray(karma.id, ids)))
    : [];
  let scored = 0;
  const misses: string[] = [];
  for (const p of due) {
    const kind = p.kind as PredictionKind;
    let actual: Record<string, unknown> | null = null;
    if (kind === "karma") {
      const k = ks.find((x) => x.id === p.karmaId);
      if (!k || k.status === "moved") {
        await store.db.delete(predictions).where(eq(predictions.id, p.id));
        continue;
      }
      actual = { done: k.status === "done", status: k.status };
    } else if (kind === "mood" || kind === "energy") {
      const r = await store.reviewOf(p.day);
      const v = r ? (kind === "mood" ? r.mood : r.energy) : null;
      if (v != null) actual = { value: v };
    } else if (p.day < today) {
      const v = kind === "bedtime" ? await bedtimeOf(store, p.day) : await screenOf(store, p.day);
      if (v != null) actual = { value: v, ...(kind === "bedtime" ? { at: bedTime(v) } : {}) };
    } else continue;
    if (!actual) {
      if (p.day < addDays(today, -2))
        await store.db
          .update(predictions)
          .set({ actual: { unknown: true }, scoredAt: store.now() })
          .where(eq(predictions.id, p.id));
      continue;
    }
    const score = scorePrediction(kind, p.expected, actual);
    await store.db
      .update(predictions)
      .set({ actual, score, scoredAt: store.now() })
      .where(eq(predictions.id, p.id));
    scored++;
    const miss = missOf(kind, p.expected, actual, String(p.expected.title ?? ""));
    if (!miss) continue;
    const dup = await store.db
      .select({ id: deviations.id })
      .from(deviations)
      .where(
        and(
          eq(deviations.userId, u.id),
          eq(deviations.day, p.day),
          p.karmaId ? eq(deviations.karmaId, p.karmaId) : eq(deviations.what, miss),
        ),
      )
      .limit(1);
    if (dup.length) continue;
    await store.db
      .insert(deviations)
      .values({ userId: u.id, day: p.day, karmaId: p.karmaId ?? null, what: miss });
    misses.push(miss);
  }
  return { scored, misses };
}

/** Predictions with what happened, newest day first. */
export async function predictionList(
  ctx: Ctx,
  o: { from?: string; to?: string; kind?: string } = {},
) {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const conds = [
    eq(predictions.userId, u.id),
    gte(predictions.day, o.from ?? addDays(today, -14)),
    lte(predictions.day, o.to ?? addDays(today, 1)),
  ];
  if (o.kind) conds.push(eq(predictions.kind, o.kind));
  return ctx.store.db
    .select()
    .from(predictions)
    .where(and(...conds))
    .orderBy(desc(predictions.day), asc(predictions.id));
}

/** The predictability score per week, and the share of planned karma done per week. */
export async function trend(ctx: Ctx, weeks = 12) {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const from = addDays(today, -7 * weeks);
  const rows = await ctx.store.db
    .select({ day: predictions.day, score: predictions.score })
    .from(predictions)
    .where(and(eq(predictions.userId, u.id), gte(predictions.day, from)));
  const t = await ctx.store.tallies(from, today);
  const done = new Map<string, { planned: number; done: number }>();
  for (const d of t) {
    if (d.day === today) continue;
    const w = isoWeek(d.day);
    const c = done.get(w) ?? { planned: 0, done: 0 };
    done.set(w, { planned: c.planned + d.planned, done: c.done + d.done });
  }
  const pred = predictabilityTrend(rows);
  const weeksSeen = [...new Set([...pred.map((p) => p.week), ...done.keys()])].sort();
  return weeksSeen.map((week) => {
    const p = pred.find((x) => x.week === week);
    const c = done.get(week);
    return {
      week,
      predictability: p?.score ?? null,
      predictions: p?.n ?? 0,
      followed: c?.planned ? Math.round((c.done / c.planned) * 100) : null,
    };
  });
}
