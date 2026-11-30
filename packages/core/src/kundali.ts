/**
 * The Kuṇḍalī: the North Indian 12-house chart filled from the user's own
 * data, not from planets. Here: the houses, their scores from measured
 * signals (where the data can say), trends against the last version, the
 * best hours, and the chart's geometry for drawing it.
 */

export interface HouseInfo {
  n: number;
  name: string;
  /** the life domain, a few words */
  domain: string;
}

export const HOUSES: readonly HouseInfo[] = [
  { n: 1, name: "Tanu", domain: "self, body, presence" },
  { n: 2, name: "Dhana", domain: "money, savings, speech" },
  { n: 3, name: "Sahaja", domain: "courage, discipline, effort" },
  { n: 4, name: "Sukha", domain: "home, mother, peace" },
  { n: 5, name: "Putra", domain: "learning, creativity, books" },
  { n: 6, name: "Ari", domain: "health, habits, daily routine" },
  { n: 7, name: "Kalatra", domain: "partner, close bonds" },
  { n: 8, name: "Āyu", domain: "big changes, crises, recovery" },
  { n: 9, name: "Dharma", domain: "philosophy, dharma, mentors" },
  { n: 10, name: "Karma", domain: "career, work, reputation" },
  { n: 11, name: "Lābha", domain: "friends, network, gains" },
  { n: 12, name: "Vyaya", domain: "sleep, rest, spirit, losses" },
];

/** Done and planned karma in a life area (the protocol's areas). */
export interface Tally {
  done: number;
  planned: number;
}

/**
 * What the data says, over the window (usually the last 28 days). Every
 * field is optional: a missing one leaves its houses to the model.
 */
export interface Signals {
  /** karma per area: body, mind, career, money, people, style, habits */
  areas?: Record<string, Tally>;
  /** nitya (daily routine) karma */
  nitya?: Tally;
  /** 1–5 averages from the evening reviews */
  mood?: number | null;
  energy?: number | null;
  /** feedback effort, 1–5 */
  effort?: number | null;
  /** days the tapas streak has run */
  tapas?: number;
  /** this month's flex spending against its budget, 0–1+ */
  spentOfBudget?: number | null;
  /** share of days with expenses logged, 0–1 */
  expensesLogged?: number | null;
  /** saving planned over income, 0–1 */
  savingRate?: number | null;
  /** average sleep hours */
  sleepHours?: number | null;
  /** minutes a day on screens after 23:30 */
  lateScreenMinutes?: number | null;
  /** pages read a day */
  pagesPerDay?: number | null;
  /** skills: count fresh vs fading/outdated */
  skillsFresh?: number;
  skillsStale?: number;
  /** agent (Claude Code…) hours a week on work */
  agentHoursWeek?: number | null;
  /** skipped karma later answered, and done again the day after a skip, 0–1 */
  recovery?: number | null;
  /** messages a week with people (mail, chat, WhatsApp) */
  peopleContactsWeek?: number | null;
}

export interface Basis {
  label: string;
  /** 0–1 */
  value: number;
  weight: number;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** done / planned, null when nothing was planned. */
export function rate(t: Tally | undefined): number | null {
  return t && t.planned > 0 ? clamp01(t.done / t.planned) : null;
}

/** A 1–5 scale as 0–1. */
const scale5 = (v: number | null | undefined) => (v == null ? null : clamp01((v - 1) / 4));

/** 0–100 from weighted parts (missing parts left out); null when none is known. */
export function scoreFrom(parts: (Basis | null)[]): number | null {
  const known = parts.filter((p): p is Basis => p !== null);
  const w = known.reduce((s, p) => s + p.weight, 0);
  if (!known.length || w <= 0) return null;
  return Math.round((100 * known.reduce((s, p) => s + p.value * p.weight, 0)) / w);
}

const part = (label: string, value: number | null | undefined, weight = 1): Basis | null =>
  value == null || Number.isNaN(value) ? null : { label, value: clamp01(value), weight };

/** Sleep hours as 0–1: 7–9 h is full marks, falling off on both sides. */
export function sleepScore(h: number | null | undefined): number | null {
  if (h == null) return null;
  if (h >= 7 && h <= 9) return 1;
  return clamp01(1 - (h < 7 ? 7 - h : h - 9) / 3);
}

/**
 * The parts behind each house that the data can measure. Houses with no
 * known part (partner, dharma, often home) are scored by the model from
 * what Sārathi learnt in talks.
 */
export function houseBasis(s: Signals): Record<number, Basis[]> {
  const a = s.areas ?? {};
  const all: Tally = Object.values(a).reduce(
    (t, x) => ({ done: t.done + x.done, planned: t.planned + x.planned }),
    { done: 0, planned: 0 },
  );
  const parts: Record<number, (Basis | null)[]> = {
    1: [
      part("body karma done", rate(a.body)),
      part("mood", scale5(s.mood)),
      part("style karma done", rate(a.style), 0.5),
    ],
    2: [
      part("money karma done", rate(a.money), 0.5),
      part(
        "spending within budget",
        s.spentOfBudget == null ? null : 1 - Math.max(0, s.spentOfBudget - 0.8) / 0.4,
      ),
      part("expenses logged", s.expensesLogged),
      part("saving rate", s.savingRate == null ? null : s.savingRate / 0.3),
    ],
    3: [
      part("all karma done", rate(all), 2),
      part("tapas streak", s.tapas == null ? null : s.tapas / 21),
      part("effort", scale5(s.effort), 0.5),
    ],
    4: [part("mood", scale5(s.mood)), part("energy", scale5(s.energy), 0.5)],
    5: [
      part("mind karma done", rate(a.mind)),
      part("pages a day", s.pagesPerDay == null ? null : s.pagesPerDay / 20),
      part(
        "skills kept fresh",
        s.skillsFresh != null && s.skillsFresh + (s.skillsStale ?? 0) > 0
          ? s.skillsFresh / (s.skillsFresh + (s.skillsStale ?? 0))
          : null,
        0.5,
      ),
    ],
    6: [
      part("habit karma done", rate(a.habits), 1.5),
      part("daily routine done", rate(s.nitya), 1.5),
      part("energy", scale5(s.energy), 0.5),
    ],
    7: [],
    8: [part("recovery after a slip", s.recovery)],
    9: [],
    10: [
      part("career karma done", rate(a.career), 2),
      part("hours of real work", s.agentHoursWeek == null ? null : s.agentHoursWeek / 25),
    ],
    11: [
      part("people karma done", rate(a.people)),
      part("people reached", s.peopleContactsWeek == null ? null : s.peopleContactsWeek / 30, 0.5),
    ],
    12: [
      part("sleep", sleepScore(s.sleepHours), 2),
      part("no late screens", s.lateScreenMinutes == null ? null : 1 - s.lateScreenMinutes / 60),
    ],
  };
  const out: Record<number, Basis[]> = {};
  for (const h of HOUSES) out[h.n] = (parts[h.n] ?? []).filter((p): p is Basis => p !== null);
  return out;
}

/** Each house's measured score (0–100) or null when the data can't say. */
export function houseScores(s: Signals): Record<number, number | null> {
  const b = houseBasis(s);
  const out: Record<number, number | null> = {};
  for (const h of HOUSES) out[h.n] = scoreFrom(b[h.n] ?? []);
  return out;
}

export type Trend = "up" | "down" | "flat" | "new";

/** The change against the last version: within ±3 points is flat. */
export function trendOf(now: number, before: number | null | undefined): Trend {
  if (before == null) return "new";
  if (now - before > 3) return "up";
  if (before - now > 3) return "down";
  return "flat";
}

export interface Placement {
  /** "discipline", "late nights"… */
  text: string;
  /** strong (a strength), weak (a weakness), pattern (a habit of mind) */
  kind: "strong" | "weak" | "pattern";
}

export interface House {
  house: number;
  score: number;
  /** where the score came from: data, model, or both */
  scoredBy: "data" | "model" | "both";
  trend: Trend;
  /** points since the last version, when there was one */
  delta: number | null;
  facts: string[];
  placements: Placement[];
  basis: Basis[];
}

export interface ModelHouse {
  house: number;
  score?: number | null;
  facts?: string[];
  placements?: Placement[];
}

/**
 * The final houses: the measured score when the data has one (blended a
 * little with the model's reading, which also knows the talks), else the
 * model's; the trend against the previous version.
 */
export function mergeHouses(
  signals: Signals,
  fromModel: ModelHouse[],
  previous: { house: number; score: number }[] | null,
): House[] {
  const basis = houseBasis(signals);
  const measured = houseScores(signals);
  return HOUSES.map((h) => {
    const m = fromModel.find((x) => x.house === h.n);
    const data = measured[h.n] ?? null;
    const model =
      m?.score != null && Number.isFinite(m.score)
        ? Math.round(Math.max(0, Math.min(100, m.score)))
        : null;
    const score =
      data != null && model != null
        ? Math.round(data * 0.75 + model * 0.25)
        : (data ?? model ?? 50);
    const scoredBy = data != null && model != null ? "both" : data != null ? "data" : "model";
    const before = previous?.find((p) => p.house === h.n)?.score;
    return {
      house: h.n,
      score,
      scoredBy,
      trend: trendOf(score, before),
      delta: before == null ? null : score - before,
      facts: (m?.facts ?? []).filter((f) => typeof f === "string" && f.trim()).slice(0, 6),
      placements: (m?.placements ?? [])
        .filter((p) => p && typeof p.text === "string" && p.text.trim())
        .map((p) => ({
          text: p.text.trim().slice(0, 40),
          kind: (["strong", "weak", "pattern"] as const).includes(p.kind) ? p.kind : "pattern",
        }))
        .slice(0, 4),
      basis: basis[h.n] ?? [],
    };
  });
}

/**
 * The hours of the day when karma gets done best: done-rate per hour of the
 * planned time, hours with at least `min` karma, best first.
 */
export function bestHours(
  rows: { at: string | null; status: string }[],
  min = 3,
): { hour: number; done: number; planned: number; rate: number }[] {
  const by = new Map<number, { done: number; planned: number }>();
  for (const r of rows) {
    if (!r.at || r.status === "pending" || r.status === "moved") continue;
    const h = Number(r.at.slice(0, 2));
    if (!Number.isInteger(h) || h < 0 || h > 23) continue;
    const t = by.get(h) ?? { done: 0, planned: 0 };
    t.planned++;
    if (r.status === "done") t.done++;
    by.set(h, t);
  }
  return [...by.entries()]
    .filter(([, t]) => t.planned >= min)
    .map(([hour, t]) => ({ hour, ...t, rate: t.done / t.planned }))
    .sort((a, b) => b.rate - a.rate || b.planned - a.planned || a.hour - b.hour);
}

// ---------- the chart (North Indian, the diamond) ----------

export interface ChartCell {
  house: number;
  /** polygon points, in a size × size square */
  points: [number, number][];
  /** where the house's text goes */
  centre: [number, number];
  /** a kite (houses 1, 4, 7, 10) has more room than a triangle */
  kite: boolean;
}

/**
 * The classic North Indian chart: a square with both diagonals and the
 * diamond joining the side midpoints. House 1 is the top centre kite, and
 * the houses run counter-clockwise from it.
 */
export function northChart(size: number): ChartCell[] {
  const s = size;
  const P = {
    tl: [0, 0],
    tr: [s, 0],
    br: [s, s],
    bl: [0, s],
    t: [s / 2, 0],
    r: [s, s / 2],
    b: [s / 2, s],
    l: [0, s / 2],
    c: [s / 2, s / 2],
    q1: [s / 4, s / 4],
    q2: [(3 * s) / 4, s / 4],
    q3: [(3 * s) / 4, (3 * s) / 4],
    q4: [s / 4, (3 * s) / 4],
  } as const satisfies Record<string, readonly [number, number]>;
  type K = keyof typeof P;
  const cells: K[][] = [
    ["t", "q1", "c", "q2"],
    ["tl", "t", "q1"],
    ["tl", "q1", "l"],
    ["l", "q1", "c", "q4"],
    ["l", "q4", "bl"],
    ["bl", "q4", "b"],
    ["b", "q4", "c", "q3"],
    ["b", "q3", "br"],
    ["br", "q3", "r"],
    ["r", "q3", "c", "q2"],
    ["r", "q2", "tr"],
    ["tr", "q2", "t"],
  ];
  return cells.map((ks, i) => {
    const points = ks.map((k) => [P[k][0], P[k][1]] as [number, number]);
    const cx = points.reduce((a, p) => a + p[0], 0) / points.length;
    const cy = points.reduce((a, p) => a + p[1], 0) / points.length;
    return { house: i + 1, points, centre: [cx, cy], kite: ks.length === 4 };
  });
}
