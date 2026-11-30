/**
 * Where the user's rhythm stands, from the store alone (brain.ts uses it
 * too): observe-first, the life mode, the burnout guard, how heavy a plan
 * may be, whether a "Why?" question may be asked now, and a pinned voice.
 */
import {
  activeLifeMode,
  addDays,
  badDay,
  burnout,
  type LifeMode,
  MODES,
  type Mode,
  type NightSignal,
  observing,
  planLoad,
  whyAllowed,
  zonedTime,
} from "@sarathi/core";
import {
  assessments,
  dayReviews,
  deviations,
  events,
  karma,
  karmaFeedback,
  metrics,
} from "@sarathi/db";
import { and, asc, eq, gte, isNotNull, lt, lte, sql } from "drizzle-orm";
import { dayIn, type Store } from "../../store.js";

/** The day the user started: settings.startedAt, else the day-0 assessment, else when the user was made. */
export async function startedOn(store: Store): Promise<string> {
  const u = await store.user();
  const s = (u.settings as Record<string, unknown>).startedAt;
  if (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [a] = await store.db
    .select({ day: assessments.day })
    .from(assessments)
    .where(and(eq(assessments.userId, u.id), eq(assessments.kind, "day0")))
    .orderBy(asc(assessments.day))
    .limit(1);
  return a?.day ?? dayIn(u.timezone, u.createdAt);
}

const hoursOf = (value: number, unit: string | null) =>
  unit && /^min/i.test(unit) ? value / 60 : value;

/** Sleep, mood and late screen time per day (oldest first). */
export async function nights(store: Store, from: string, to: string): Promise<NightSignal[]> {
  const u = await store.user();
  const tz = u.timezone;
  const start = zonedTime(from, "00:00", tz);
  const end = zonedTime(addDays(to, 2), "00:00", tz);
  const sleepRows = await store.db
    .select()
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        eq(metrics.kind, "sleep"),
        gte(metrics.at, start),
        lt(metrics.at, end),
      ),
    );
  const reviews = await store.db
    .select()
    .from(dayReviews)
    .where(and(eq(dayReviews.userId, u.id), gte(dayReviews.day, from), lte(dayReviews.day, to)));
  const fb = await store.db
    .select({ day: karma.day, mood: sql<number>`avg(${karmaFeedback.mood})::float` })
    .from(karmaFeedback)
    .innerJoin(karma, eq(karma.id, karmaFeedback.karmaId))
    .where(
      and(
        eq(karma.userId, u.id),
        gte(karma.day, from),
        lte(karma.day, to),
        isNotNull(karmaFeedback.mood),
      ),
    )
    .groupBy(karma.day);
  const screens = await store.db
    .select({ at: events.at, endAt: events.endAt })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "screen"),
        gte(events.at, start),
        lt(events.at, end),
      ),
    );
  const out: NightSignal[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    // sleep is counted on the day you wake up from it
    const s = sleepRows.filter((r) => dayIn(tz, r.at) === d);
    const sleep = s.length ? s.reduce((n, r) => n + hoursOf(r.value, r.unit), 0) : null;
    const rv = reviews.find((r) => r.day === d);
    const mood = rv?.mood ?? fb.find((f) => f.day === d)?.mood ?? null;
    const lateFrom = zonedTime(d, "23:00", tz).getTime();
    const lateTo = zonedTime(addDays(d, 1), "04:00", tz).getTime();
    const late = screens.reduce((n, e) => {
      const a = Math.max(e.at.getTime(), lateFrom);
      const b = Math.min((e.endAt ?? e.at).getTime(), lateTo);
      return n + Math.max(0, b - a) / 60_000;
    }, 0);
    out.push({ day: d, sleep, mood, lateScreen: Math.round(late) });
  }
  return out;
}

export interface RhythmState {
  day: string;
  started: string;
  observe: ReturnType<typeof observing>;
  lifeMode: LifeMode;
  weekCompletion: number | null;
  burnout: ReturnType<typeof burnout>;
  badDay: boolean;
  load: ReturnType<typeof planLoad>;
  pinned: Mode | null;
}

/** The rhythm for planning or talking about `day` (default today). */
export async function rhythmState(store: Store, day?: string): Promise<RhythmState> {
  const u = await store.user();
  const d = day ?? (await store.today());
  const started = await startedOn(store);
  const observe = observing(started, d);
  const settings = u.settings as Record<string, unknown>;
  const lifeMode = activeLifeMode(settings.lifeMode as Partial<LifeMode> | null, d);
  const t = await store.tallies(addDays(d, -7), addDays(d, -1));
  const planned = t.filter((x) => x.planned > 0);
  const weekCompletion =
    planned.length >= 3
      ? planned.reduce((s, x) => s + x.done, 0) / planned.reduce((s, x) => s + x.planned, 0)
      : null;
  const b = burnout(await nights(store, addDays(d, -7), addDays(d, -1)));
  const yesterday = addDays(d, -1);
  const yt = t.find((x) => x.day === yesterday) ?? null;
  const bad = badDay(yt, (await store.reviewOf(yesterday))?.mood ?? null);
  const load = planLoad({
    observe: observe.on,
    mode: lifeMode.mode,
    weekCompletion,
    overload: b.overload,
    badDay: bad,
  });
  const pin = settings.persona;
  const pinned = typeof pin === "string" && pin in MODES ? (pin as Mode) : null;
  return {
    day: d,
    started,
    observe,
    lifeMode,
    weekCompletion,
    burnout: b,
    badDay: bad,
    load,
    pinned,
  };
}

/** Whether a "Why?" question may be asked now, and which deviation. */
export async function whyNow(store: Store, o: { crisis?: boolean; overload?: boolean } = {}) {
  const u = await store.user();
  const now = store.now();
  const today = dayIn(u.timezone, now);
  const dayStart = zonedTime(today, "00:00", u.timezone);
  const since = new Date(now.getTime() - 3 * 3600_000);
  const [asked] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(deviations)
    .where(and(eq(deviations.userId, u.id), gte(deviations.askedAt, dayStart)));
  const skips = await store.db
    .select({ at: deviations.createdAt })
    .from(deviations)
    .where(
      and(
        eq(deviations.userId, u.id),
        isNotNull(deviations.karmaId),
        gte(deviations.createdAt, since),
      ),
    );
  const low = await store.db
    .select({ at: karmaFeedback.createdAt })
    .from(karmaFeedback)
    .innerJoin(karma, eq(karma.id, karmaFeedback.karmaId))
    .where(
      and(eq(karma.userId, u.id), gte(karmaFeedback.createdAt, since), lte(karmaFeedback.mood, 2)),
    );
  const review = await store.reviewOf(today);
  const bad = [
    ...skips.map((s) => s.at),
    ...low.map((l) => l.at),
    ...(review?.closedAt && (review.mood ?? 5) <= 2 ? [review.closedAt] : []),
  ];
  const r = whyAllowed({
    now,
    askedToday: asked?.n ?? 0,
    badMoments: bad,
    ...(o.overload ? { overload: true } : {}),
    ...(o.crisis ? { crisis: true } : {}),
  });
  if (!r.ok) return { ok: false as const, why: r.why, deviation: null };
  // the oldest open one not asked yet (yesterday's or before: not today's fresh misses)
  const open = (await store.deviations({ open: true, limit: 50 }))
    .filter((x) => !x.askedAt && x.day < today)
    .sort((a, b) => a.id - b.id);
  const dv = open[0];
  if (!dv) return { ok: false as const, why: "nothing to ask about", deviation: null };
  return { ok: true as const, why: r.why, deviation: { id: dv.id, day: dv.day, what: dv.what } };
}
