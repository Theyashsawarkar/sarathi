/**
 * The dashboard's depth (phase 5): read-only aggregates for Kurukṣetra
 * (trends, streaks, correlations, the status window), Sākṣī (music, screen
 * time, agent work) and Ātma (AI costs, the model config). Everything is
 * worked out in the user's timezone; the arithmetic lives in dash/calc.ts.
 */
import { homedir } from "node:os";
import { AREA_STAT, allowance, keptTapas, levelOf, STATS, tapas } from "@sarathi/core";
import { dayReviews, events, expenses, karma, metrics, modelCalls, workouts } from "@sarathi/db";
import { and, asc, eq, gte, inArray, isNotNull, lt, sql } from "drizzle-orm";
import type { Hono } from "hono";
import {
  addDays,
  agentSessions,
  type Correlation,
  correlate,
  dayStart,
  daysBetween,
  deepIds,
  type Focus,
  isLate,
  isSkip,
  isWorkApp,
  localOf,
  type Play,
  projectName,
  projectOfTitle,
  round1,
  spread,
} from "./dash/calc.js";
import type { Ctx, Feature } from "./types.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 400;

type Q = { req: { query: (k: string) => string | undefined } };

/** from..to (YYYY-MM-DD, inclusive) from the query, the last 30 days by default. */
async function range(ctx: Ctx, c: Q) {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  let to = c.req.query("to") ?? today;
  if (!DAY.test(to)) to = today;
  let from = c.req.query("from") ?? addDays(to, -29);
  if (!DAY.test(from)) from = addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  if (daysBetween(from, to).length > MAX_DAYS) from = addDays(to, -(MAX_DAYS - 1));
  const tz = u.timezone;
  return { u, tz, today, from, to, start: dayStart(tz, from), end: dayStart(tz, addDays(to, 1)) };
}
type Range = Awaited<ReturnType<typeof range>>;

const ms = (col: unknown) => sql<number>`(extract(epoch from ${col}) * 1000)::float8`;
const field = (k: string) => sql<string>`coalesce(${events.data}->>${k}, '')`;

// ---------- loaders ----------

async function plays(ctx: Ctx, r: Range): Promise<Play[]> {
  const rows = await ctx.store.db
    .select({
      id: events.id,
      at: ms(events.at),
      end: ms(sql`coalesce(${events.endAt}, ${events.at})`),
      artist: field("artist"),
      title: field("title"),
      listenedMs: sql<number | null>`(${events.data}->>'listenedMs')::float8`,
      lengthUs: sql<number | null>`(${events.data}->>'lengthUs')::float8`,
    })
    .from(events)
    .where(
      and(
        eq(events.userId, r.u.id),
        eq(events.source, "music"),
        eq(events.kind, "play"),
        gte(events.at, new Date(r.start - 86_400_000)),
        lt(events.at, new Date(r.end)),
      ),
    )
    .orderBy(asc(events.at), asc(events.id));
  return rows
    .filter((p) => p.end > r.start)
    .map((p) => ({
      id: p.id,
      at: Math.max(p.at, r.start),
      end: Math.min(p.end, r.end),
      artist: p.artist.trim() || "unknown",
      title: p.title.trim() || "untitled",
      listenedMs: p.listenedMs ?? p.end - p.at,
      lengthMs: p.lengthUs ? p.lengthUs / 1000 : null,
    }));
}

async function focus(ctx: Ctx, r: Range): Promise<Focus[]> {
  const rows = await ctx.store.db
    .select({
      id: events.id,
      at: ms(events.at),
      end: ms(sql`coalesce(${events.endAt}, ${events.at})`),
      app: field("app"),
      title: field("title"),
    })
    .from(events)
    .where(
      and(
        eq(events.userId, r.u.id),
        eq(events.source, "screen"),
        eq(events.kind, "focus"),
        gte(events.at, new Date(r.start - 86_400_000)),
        lt(events.at, new Date(r.end)),
      ),
    );
  return rows
    .filter((f) => f.end > r.start)
    .map((f) => ({
      id: f.id,
      at: Math.max(f.at, r.start),
      end: Math.min(f.end, r.end),
      app: f.app || "unknown",
      title: f.title,
    }));
}

/**
 * Phone screen time, from events with source "phone" (any kind): the app
 * is data.app, data.label or data.package; the time is data.minutes,
 * data.ms, or the event's own span.
 */
async function phoneUse(ctx: Ctx, r: Range) {
  const rows = await ctx.store.db
    .select({
      id: events.id,
      kind: events.kind,
      at: ms(events.at),
      end: ms(sql`coalesce(${events.endAt}, ${events.at})`),
      app: sql<string>`coalesce(nullif(${events.data}->>'app', ''), nullif(${events.data}->>'label', ''), nullif(${events.data}->>'package', ''), 'unknown')`,
      minutes: sql<
        number | null
      >`coalesce((${events.data}->>'minutes')::float8, (${events.data}->>'ms')::float8 / 60000)`,
    })
    .from(events)
    .where(
      and(
        eq(events.userId, r.u.id),
        eq(events.source, "phone"),
        gte(events.at, new Date(r.start)),
        lt(events.at, new Date(r.end)),
      ),
    );
  return rows
    .map((p) => ({
      id: p.id,
      day: localOf(r.tz, p.at).day,
      hour: localOf(r.tz, p.at).hour,
      at: p.at,
      app: p.app,
      minutes: p.minutes ?? (p.end - p.at) / 60_000,
    }))
    .filter((p) => p.minutes > 0);
}

async function agentMsgs(ctx: Ctx, r: Range) {
  const rows = await ctx.store.db
    .select({
      at: ms(events.at),
      kind: events.kind,
      session: field("sessionId"),
      project: field("project"),
      agent: field("agent"),
    })
    .from(events)
    .where(
      and(
        eq(events.userId, r.u.id),
        eq(events.source, "agent"),
        gte(events.at, new Date(r.start)),
        lt(events.at, new Date(r.end)),
      ),
    );
  const home = homedir();
  return rows.map((m) => ({
    at: m.at,
    kind: m.kind,
    session: m.session ? `${m.agent}:${m.session}` : "",
    project: projectName(m.project, home),
    agent: m.agent || "agent",
  }));
}

// ---------- Sākṣī: music ----------

export async function musicView(ctx: Ctx, r: Range) {
  const list = await plays(ctx, r);
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, minutes: 0 }));
  const days = new Map(
    daysBetween(r.from, r.to).map((d) => [d, { minutes: 0, late: 0, plays: 0 }]),
  );
  const artists = new Map<
    string,
    { minutes: number; plays: number; skips: number; lastAt: number }
  >();
  const tracks = new Map<
    string,
    { title: string; artist: string; minutes: number; plays: number; skips: number; lastAt: number }
  >();
  let minutes = 0;
  let skips = 0;
  let late = 0;
  for (const p of list) {
    const skip = isSkip(p);
    if (skip) skips++;
    spread(r.tz, p.at, p.end, (day, hour, m) => {
      const d = days.get(day);
      if (!d) return;
      minutes += m;
      d.minutes += m;
      hours[hour]!.minutes += m;
      if (isLate(hour)) {
        d.late += m;
        late += m;
      }
    });
    const m = (p.end - p.at) / 60_000;
    const start = localOf(r.tz, p.at).day;
    const d = days.get(start);
    if (d) d.plays++;
    const a = artists.get(p.artist) ?? { minutes: 0, plays: 0, skips: 0, lastAt: 0 };
    a.lastAt = Math.max(a.lastAt, p.at);
    a.minutes += m;
    a.plays++;
    if (skip) a.skips++;
    artists.set(p.artist, a);
    const tk = `${p.artist}\u0000${p.title}`;
    const t = tracks.get(tk) ?? {
      title: p.title,
      artist: p.artist,
      minutes: 0,
      plays: 0,
      skips: 0,
      lastAt: 0,
    };
    t.lastAt = Math.max(t.lastAt, p.at);
    t.minutes += m;
    t.plays++;
    if (skip) t.skips++;
    tracks.set(tk, t);
  }
  const byMinutes = <T extends { minutes: number }>(a: T, b: T) => b.minutes - a.minutes;
  return {
    from: r.from,
    to: r.to,
    totals: { minutes: round1(minutes), plays: list.length, skips, lateMinutes: round1(late) },
    hours: hours.map((h) => ({ ...h, minutes: round1(h.minutes) })),
    days: [...days].map(([day, d]) => ({
      day,
      minutes: round1(d.minutes),
      lateMinutes: round1(d.late),
      plays: d.plays,
    })),
    artists: [...artists]
      .map(([artist, a]) => ({ artist, ...a, minutes: round1(a.minutes) }))
      .sort((a, b) => byMinutes(a, b) || a.artist.localeCompare(b.artist))
      .map((a, i) => ({ id: i + 1, ...a })),
    tracks: [...tracks.values()]
      .map((t) => ({ ...t, minutes: round1(t.minutes) }))
      .sort((a, b) => byMinutes(a, b) || a.title.localeCompare(b.title))
      .map((t, i) => ({ id: i + 1, ...t })),
  };
}

// ---------- Sākṣī: screen time ----------

export async function screenView(ctx: Ctx, r: Range) {
  const [list, phone, msgs] = await Promise.all([
    focus(ctx, r),
    phoneUse(ctx, r),
    agentMsgs(ctx, r),
  ]);
  const deep = deepIds(list);
  const projects = [...new Set(msgs.map((m) => m.project))];
  const days = new Map(
    daysBetween(r.from, r.to).map((d) => [
      d,
      { minutes: 0, deep: 0, late: 0, phone: 0, phoneLate: 0 },
    ]),
  );
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, minutes: 0, phone: 0 }));
  const apps = new Map<
    string,
    { minutes: number; sessions: number; deep: number; work: boolean; lastAt: number }
  >();
  const byProject = new Map<
    string,
    { minutes: number; deep: number; sessions: number; lastAt: number }
  >();
  let total = 0;
  let deepTotal = 0;
  let late = 0;
  for (const f of list) {
    const isDeep = deep.has(f.id);
    let m = 0;
    spread(r.tz, f.at, f.end, (day, hour, part) => {
      const d = days.get(day);
      if (!d) return;
      m += part;
      d.minutes += part;
      hours[hour]!.minutes += part;
      if (isDeep) d.deep += part;
      if (isLate(hour)) {
        d.late += part;
        late += part;
      }
    });
    total += m;
    if (isDeep) deepTotal += m;
    const a = apps.get(f.app) ?? {
      minutes: 0,
      sessions: 0,
      deep: 0,
      work: isWorkApp(f.app),
      lastAt: 0,
    };
    a.lastAt = Math.max(a.lastAt, f.at);
    a.minutes += m;
    a.sessions++;
    if (isDeep) a.deep += m;
    apps.set(f.app, a);
    const p = projectOfTitle(f.title, projects);
    if (p) {
      const x = byProject.get(p) ?? { minutes: 0, deep: 0, sessions: 0, lastAt: 0 };
      x.lastAt = Math.max(x.lastAt, f.at);
      x.minutes += m;
      x.sessions++;
      if (isDeep) x.deep += m;
      byProject.set(p, x);
    }
  }
  const phoneApps = new Map<string, { minutes: number; sessions: number; lastAt: number }>();
  let phoneTotal = 0;
  let phoneLate = 0;
  for (const p of phone) {
    const d = days.get(p.day);
    if (!d) continue;
    d.phone += p.minutes;
    hours[p.hour]!.phone += p.minutes;
    phoneTotal += p.minutes;
    if (isLate(p.hour)) {
      d.phoneLate += p.minutes;
      phoneLate += p.minutes;
    }
    const a = phoneApps.get(p.app) ?? { minutes: 0, sessions: 0, lastAt: 0 };
    a.lastAt = Math.max(a.lastAt, p.at);
    a.minutes += p.minutes;
    a.sessions++;
    phoneApps.set(p.app, a);
  }
  const sorted = <T extends { minutes: number }>(m: Map<string, T>) =>
    [...m]
      .map(([name, v]) => ({ name, ...v, minutes: round1(v.minutes) }))
      .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))
      .map((v, i) => ({ id: i + 1, ...v }));
  return {
    from: r.from,
    to: r.to,
    laptop: {
      minutes: round1(total),
      deepMinutes: round1(deepTotal),
      shallowMinutes: round1(total - deepTotal),
      lateMinutes: round1(late),
      sessions: list.length,
      apps: sorted(apps).map((a) => ({ ...a, deep: round1(a.deep) })),
      projects: sorted(byProject).map((a) => ({ ...a, deep: round1(a.deep) })),
    },
    phone: {
      present: phone.length > 0,
      minutes: round1(phoneTotal),
      lateMinutes: round1(phoneLate),
      apps: sorted(phoneApps),
    },
    hours: hours.map((h) => ({ hour: h.hour, minutes: round1(h.minutes), phone: round1(h.phone) })),
    days: [...days].map(([day, d]) => ({
      day,
      minutes: round1(d.minutes),
      deep: round1(d.deep),
      late: round1(d.late),
      phone: round1(d.phone),
      phoneLate: round1(d.phoneLate),
    })),
  };
}

// ---------- Sākṣī: agent work ----------

export async function agentView(ctx: Ctx, r: Range) {
  const msgs = await agentMsgs(ctx, r);
  const agentOf = new Map<string, string>();
  for (const m of msgs) if (m.session) agentOf.set(m.session, m.agent);
  const sessions = agentSessions(r.tz, msgs);
  const dayList = daysBetween(r.from, r.to);
  const projects = new Map<
    string,
    {
      prompts: number;
      replies: number;
      sessions: number;
      minutes: number;
      days: Record<string, number>;
      lastAt: number;
    }
  >();
  const days = new Map(dayList.map((d) => [d, { minutes: 0, prompts: 0 }]));
  for (const m of msgs) {
    if (m.kind !== "user") continue;
    const d = days.get(localOf(r.tz, m.at).day);
    if (d) d.prompts++;
  }
  for (const s of sessions) {
    const p = projects.get(s.project) ?? {
      prompts: 0,
      replies: 0,
      sessions: 0,
      minutes: 0,
      days: {},
      lastAt: 0,
    };
    p.lastAt = Math.max(p.lastAt, s.end);
    p.prompts += s.prompts;
    p.replies += s.replies;
    p.sessions++;
    p.minutes += s.minutes;
    for (const [day, m] of Object.entries(s.byDay)) {
      p.days[day] = round1((p.days[day] ?? 0) + m);
      const d = days.get(day);
      if (d) d.minutes += m;
    }
    projects.set(s.project, p);
  }
  return {
    from: r.from,
    to: r.to,
    totals: {
      prompts: sessions.reduce((s, x) => s + x.prompts, 0),
      replies: sessions.reduce((s, x) => s + x.replies, 0),
      sessions: sessions.length,
      minutes: round1(sessions.reduce((s, x) => s + x.minutes, 0)),
    },
    days: [...days].map(([day, d]) => ({ day, minutes: round1(d.minutes), prompts: d.prompts })),
    projects: [...projects]
      .map(([project, p]) => ({ project, ...p, minutes: round1(p.minutes) }))
      .sort((a, b) => b.minutes - a.minutes || a.project.localeCompare(b.project))
      .map((p, i) => ({ id: i + 1, ...p })),
    sessions: sessions.map((s, i) => ({
      id: i + 1,
      key: s.id,
      agent: agentOf.get(s.id) ?? "agent",
      project: s.project,
      start: new Date(s.start).toISOString(),
      end: new Date(s.end).toISOString(),
      prompts: s.prompts,
      replies: s.replies,
      minutes: s.minutes,
    })),
  };
}

// ---------- Kurukṣetra ----------

const TITLES: Record<keyof typeof STATS, string> = {
  bala: "Vṛkodara, the strong",
  buddhi: "Sthita-prajña, the steady mind",
  kausala: "Karma-yogī, skilled in action",
  sambandha: "Sakhā, the friend",
  tejas: "Tejasvī, the radiant",
};

/** The status window's title: from the strongest stat, once there is one. */
export function titleOf(stats: Record<string, number>): string {
  let best: keyof typeof STATS | null = null;
  for (const k of Object.keys(STATS) as (keyof typeof STATS)[])
    if ((stats[k] ?? 0) > 0 && (!best || (stats[k] ?? 0) > (stats[best] ?? 0))) best = k;
  return best ? TITLES[best] : "Pārtha, at the start";
}

/** The longest run of days (a consecutive list) where `ok` holds. */
function longest(days: string[], ok: (d: string) => boolean) {
  let best = 0;
  let cur = 0;
  for (const d of days) {
    cur = ok(d) ? cur + 1 : 0;
    best = Math.max(best, cur);
  }
  return best;
}

/** The current run ending today (or yesterday, when today isn't done yet). */
function current(today: string, ok: (d: string) => boolean) {
  let d = ok(today) ? today : addDays(today, -1);
  let n = 0;
  while (ok(d) && n < 1000) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export async function overview(ctx: Ctx, days: number) {
  const u = await ctx.store.user();
  const tz = u.timezone;
  const today = await ctx.store.today();
  const span = Math.max(days, 90);
  const from = addDays(today, -(span - 1));
  const r: Range = {
    u,
    tz,
    today,
    from,
    to: today,
    start: dayStart(tz, from),
    end: dayStart(tz, addDays(today, 1)),
  };
  const dayList = daysBetween(from, today);

  // karma, the status window, streaks
  const tallies = await ctx.store.tallies(addDays(today, -399), today);
  const tallyBy = new Map(tallies.map((t) => [t.day, t]));
  const total = await ctx.store.punyaTotal();
  const level = levelOf(total);
  const stats: Record<string, number> = { bala: 0, buddhi: 0, kausala: 0, sambandha: 0, tejas: 0 };
  for (const a of await ctx.store.punyaByArea()) {
    const s = AREA_STAT[a.area];
    if (s) stats[s] = (stats[s] ?? 0) + a.punya;
  }
  // the radar: puṇya per stat in the window too, so a quiet month shows
  const recentByArea = await ctx.store.db
    .select({ area: karma.area, punya: sql<number>`coalesce(sum(${karma.punya}), 0)::int` })
    .from(karma)
    .where(
      and(
        eq(karma.userId, u.id),
        eq(karma.status, "done"),
        gte(karma.day, addDays(today, -(days - 1))),
        lt(karma.day, addDays(today, 1)),
      ),
    )
    .groupBy(karma.area);
  const statsRecent: Record<string, number> = {
    bala: 0,
    buddhi: 0,
    kausala: 0,
    sambandha: 0,
    tejas: 0,
  };
  for (const a of recentByArea) {
    const s = AREA_STAT[a.area];
    if (s) statsRecent[s] = (statsRecent[s] ?? 0) + a.punya;
  }

  const reviews = await ctx.store.db
    .select({
      day: dayReviews.day,
      mood: dayReviews.mood,
      energy: dayReviews.energy,
      closed: sql<boolean>`${dayReviews.closedAt} is not null`,
      logged: dayReviews.expensesLogged,
    })
    .from(dayReviews)
    .where(and(eq(dayReviews.userId, u.id), gte(dayReviews.day, addDays(today, -399))));
  const reviewBy = new Map(reviews.map((x) => [x.day, x]));
  const allDays = daysBetween(addDays(today, -399), today);
  const kept = (d: string) => {
    const t = tallyBy.get(d);
    return !!t && keptTapas(t);
  };
  const closed = (d: string) => !!reviewBy.get(d)?.closed;
  const logged = (d: string) => !!reviewBy.get(d)?.logged;
  const streaks = {
    tapas: { now: tapas(tallies, today), best: longest(allDays, kept) },
    sandhya: { now: current(today, closed), best: longest(allDays, closed) },
    artha: { now: current(today, logged), best: longest(allDays, logged) },
  };

  // sleep (metrics "sleep": hours, or minutes when the unit says so or the value is over 24)
  const sleepRows = await ctx.store.db
    .select({ at: ms(metrics.at), value: metrics.value, unit: metrics.unit })
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        inArray(metrics.kind, ["sleep", "sleep_hours", "sleep_h"]),
        gte(metrics.at, new Date(r.start)),
        lt(metrics.at, new Date(r.end)),
      ),
    );
  const sleep = new Map<string, number>();
  for (const s of sleepRows) {
    const h = /^min/i.test(s.unit ?? "") || s.value > 24 ? s.value / 60 : s.value;
    const d = localOf(tz, s.at).day;
    sleep.set(d, (sleep.get(d) ?? 0) + h);
  }

  // money: spent per day against that day's allowance
  const spentRows = await ctx.store.db
    .select({ day: expenses.day, paise: sql<number>`sum(${expenses.amountPaise})::int` })
    .from(expenses)
    .where(
      and(
        eq(expenses.userId, u.id),
        gte(expenses.day, `${from.slice(0, 7)}-01`),
        lt(expenses.day, addDays(today, 1)),
      ),
    )
    .groupBy(expenses.day);
  const spentBy = new Map(spentRows.map((x) => [x.day, x.paise]));
  const flexOf = new Map<string, number>();
  for (const m of new Set(dayList.map((d) => d.slice(0, 7)))) {
    const lines = await ctx.store.budget(m);
    flexOf.set(
      m,
      lines.filter((l) => l.kind === "flex").reduce((s, l) => s + l.amountPaise, 0),
    );
  }
  const allowanceOf = (d: string) => {
    const flex = flexOf.get(d.slice(0, 7)) ?? 0;
    if (flex <= 0) return null;
    let before = 0;
    for (let x = `${d.slice(0, 7)}-01`; x < d; x = addDays(x, 1)) before += spentBy.get(x) ?? 0;
    return allowance({
      today: d,
      flexBudget: flex,
      spentBeforeToday: before,
      spentToday: spentBy.get(d) ?? 0,
    }).allowance;
  };

  const [music, screen, agent] = await Promise.all([
    musicView(ctx, r),
    screenView(ctx, r),
    agentView(ctx, r),
  ]);
  const musicBy = new Map(music.days.map((d) => [d.day, d]));
  const screenBy = new Map(screen.days.map((d) => [d.day, d]));
  const agentBy = new Map(agent.days.map((d) => [d.day, d]));
  const hasScreen = screen.laptop.sessions > 0;
  const hasMusic = music.totals.plays > 0;

  const series = dayList.map((d) => {
    const t = tallyBy.get(d);
    const rv = reviewBy.get(d);
    const sp = spentBy.get(d);
    const sc = screenBy.get(d);
    return {
      day: d,
      planned: t?.planned ?? 0,
      done: t?.done ?? 0,
      pct: t && t.planned > 0 ? Math.round((t.done / t.planned) * 100) : null,
      mood: rv?.mood ?? null,
      energy: rv?.energy ?? null,
      sleepH: sleep.has(d) ? round1(sleep.get(d)!) : null,
      spent: sp != null ? sp : rv?.logged ? 0 : null,
      allowance: allowanceOf(d),
      screenMin: hasScreen ? (sc?.minutes ?? 0) : null,
      phoneMin: screen.phone.present ? (sc?.phone ?? 0) : null,
      deepMin: hasScreen ? (sc?.deep ?? 0) : null,
      musicMin: hasMusic ? (musicBy.get(d)?.minutes ?? 0) : null,
      agentMin: agentBy.get(d)?.minutes ?? 0,
    };
  });

  // correlations over the last `span` days (at least 90), only on days that have both
  const pairs = (
    fx: (s: (typeof series)[0]) => number | null,
    fy: (s: (typeof series)[0]) => number | null,
  ) =>
    series
      .filter((s) => s.day !== today)
      .map((s) => [fx(s), fy(s)] as const)
      .filter((p): p is [number, number] => p[0] != null && p[1] != null);
  const screenTotal = (s: (typeof series)[0]) =>
    s.screenMin == null && s.phoneMin == null ? null : (s.screenMin ?? 0) + (s.phoneMin ?? 0);

  // gym: how each workout felt, against the music heard during it
  const ws = await ctx.store.db
    .select({
      start: ms(workouts.startedAt),
      end: ms(sql`coalesce(${workouts.endedAt}, ${workouts.startedAt} + interval '1 hour')`),
      feel: workouts.feel,
    })
    .from(workouts)
    .where(
      and(
        eq(workouts.userId, u.id),
        isNotNull(workouts.feel),
        isNotNull(workouts.startedAt),
        gte(workouts.day, from),
      ),
    );
  const playList = hasMusic ? await plays(ctx, r) : [];
  const gymPairs: [number, number][] = ws.map((w) => {
    let m = 0;
    for (const p of playList) m += Math.max(0, Math.min(p.end, w.end) - Math.max(p.at, w.start));
    return [round1(m / 60_000), w.feel!];
  });

  const correlations: Correlation[] = [
    correlate({
      id: "sleep-mood",
      label: "Sleep and mood",
      x: "sleep",
      y: "mood",
      unit: "days",
      more: "On days after more sleep, mood",
      up: "tended to be higher",
      down: "tended to be lower",
      pairs: pairs(
        (s) => s.sleepH,
        (s) => s.mood,
      ),
    }),
    correlate({
      id: "music-focus",
      label: "Music and focus",
      x: "music",
      y: "deep work",
      unit: "days",
      more: "On days with more music, deep work",
      up: "tended to be longer",
      down: "tended to be shorter",
      pairs: pairs(
        (s) => s.musicMin,
        (s) => s.deepMin,
      ),
    }),
    correlate({
      id: "screen-score",
      label: "Screen time and the day's score",
      x: "screen time",
      y: "karma done",
      unit: "days",
      more: "On days with more screen time, the share of karma done",
      up: "tended to be higher",
      down: "tended to be lower",
      pairs: pairs(screenTotal, (s) => s.pct),
    }),
    correlate({
      id: "gym-music",
      label: "Gym feel and music",
      x: "music during the workout",
      y: "how it felt",
      unit: "workouts",
      more: "Workouts with more music",
      up: "tended to feel better",
      down: "tended to feel worse",
      pairs: gymPairs,
      need: 8,
    }),
  ];

  const shown = series.slice(-days);
  const pcts = shown.map((s) => s.pct).filter((x): x is number => x != null);
  return {
    today,
    days,
    status: {
      level,
      punyaTotal: total,
      toNext: level.needed - level.into,
      tapas: streaks.tapas.now,
      title: titleOf(stats),
      stats,
      statsRecent,
    },
    streaks,
    averages: {
      pct: mean(pcts) != null ? Math.round(mean(pcts)!) : null,
      mood: mean(shown.map((s) => s.mood).filter((x): x is number => x != null)),
      energy: mean(shown.map((s) => s.energy).filter((x): x is number => x != null)),
    },
    series: shown,
    correlations,
  };
}

// ---------- Ātma: AI costs ----------

export async function costs(ctx: Ctx, days: number) {
  const u = await ctx.store.user();
  const tz = u.timezone;
  const today = await ctx.store.today();
  const from = addDays(today, -(days - 1));
  const since = new Date(dayStart(tz, from));
  const where = gte(modelCalls.createdAt, since);
  const usd = sql<number>`coalesce(sum(${modelCalls.costUsd}), 0)::float8`;
  const calls = sql<number>`count(*)::int`;
  const failed = sql<number>`(count(*) filter (where not ${modelCalls.ok}))::int`;
  const localDay = sql<string>`to_char(${modelCalls.createdAt} at time zone ${tz}, 'YYYY-MM-DD')`;
  const [byDay, byJob, byProvider, byModel] = await Promise.all([
    ctx.store.db
      .select({ day: localDay, usd, calls, failed })
      .from(modelCalls)
      .where(where)
      .groupBy(sql`1`),
    ctx.store.db
      .select({
        job: modelCalls.job,
        usd,
        calls,
        failed,
        ms: sql<number>`coalesce(avg(${modelCalls.ms}), 0)::int`,
        inputTokens: sql<number>`coalesce(sum(${modelCalls.inputTokens}), 0)::int`,
        outputTokens: sql<number>`coalesce(sum(${modelCalls.outputTokens}), 0)::int`,
      })
      .from(modelCalls)
      .where(where)
      .groupBy(modelCalls.job),
    ctx.store.db
      .select({ provider: modelCalls.provider, usd, calls, failed })
      .from(modelCalls)
      .where(where)
      .groupBy(modelCalls.provider),
    ctx.store.db
      .select({ provider: modelCalls.provider, model: modelCalls.model, usd, calls, failed })
      .from(modelCalls)
      .where(where)
      .groupBy(modelCalls.provider, modelCalls.model),
  ]);
  const dayBy = new Map(byDay.map((d) => [d.day, d]));
  const cfg = ctx.models.config;
  const rank = <T extends { usd: number; calls: number }>(rows: T[], name: (x: T) => string) =>
    [...rows]
      .sort((a, b) => b.usd - a.usd || b.calls - a.calls || name(a).localeCompare(name(b)))
      .map((x, i) => ({ id: i + 1, ...x }));
  return {
    from,
    to: today,
    cap: cfg.dailyUsdCap,
    spent24h: await ctx.store.spentTodayUsd(),
    total: {
      usd: byDay.reduce((s, d) => s + d.usd, 0),
      calls: byDay.reduce((s, d) => s + d.calls, 0),
      failed: byDay.reduce((s, d) => s + d.failed, 0),
    },
    days: daysBetween(from, today).map((d) => ({
      day: d,
      usd: dayBy.get(d)?.usd ?? 0,
      calls: dayBy.get(d)?.calls ?? 0,
      failed: dayBy.get(d)?.failed ?? 0,
    })),
    jobs: rank(byJob, (x) => x.job),
    providers: rank(byProvider, (x) => x.provider),
    models: rank(byModel, (x) => `${x.provider}:${x.model}`),
  };
}

/** The model config as the dashboard shows it: each job's targets, each provider's kind. No keys. */
export function modelConfig(ctx: Ctx) {
  const cfg = ctx.models.config;
  const jobs = Object.keys(cfg.jobs)
    .sort()
    .map((job, i) => ({ id: i + 1, job, targets: ctx.models.targets(job) }));
  const providers = Object.entries(cfg.providers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, p], i) => ({
      id: i + 1,
      name,
      kind: p.kind,
      where: p.kind === "cli" ? p.command : p.baseUrl,
      keyFile: p.kind === "cli" ? false : !!p.keyFile,
      usedBy: Object.keys(cfg.jobs).filter((j) =>
        cfg.jobs[j]!.some((t) => t.split(":")[0] === name),
      ),
    }));
  return { dailyUsdCap: cfg.dailyUsdCap, jobs, providers };
}

// ---------- the feature ----------

function routes(app: Hono, ctx: Ctx) {
  const n = (c: Q, k: string, def: number) =>
    Math.min(Math.max(Math.round(Number(c.req.query(k) ?? def) || def), 1), MAX_DAYS);
  app.get("/api/dash/overview", async (c) => c.json(await overview(ctx, n(c, "days", 30))));
  app.get("/api/dash/music", async (c) => c.json(await musicView(ctx, await range(ctx, c))));
  app.get("/api/dash/screen", async (c) => c.json(await screenView(ctx, await range(ctx, c))));
  app.get("/api/dash/agent", async (c) => c.json(await agentView(ctx, await range(ctx, c))));
  app.get("/api/dash/costs", async (c) => c.json(await costs(ctx, n(c, "days", 30))));
  app.get("/api/dash/models", (c) => c.json(modelConfig(ctx)));
}

export const dash: Feature = { name: "dash", routes };
