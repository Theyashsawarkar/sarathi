/**
 * Pure logic for the gym (tested in test/gym.test.ts): how long to rest, how
 * much to lift next time, deload weeks, rest learnt from what the user does,
 * fatigue across a session, and building today's session from a programme.
 */

export type GymGoal = "strength" | "muscle" | "endurance" | "general";

/** Rest between sets by goal, seconds: [isolation, heavy compound]. */
export const REST_RANGE: Record<GymGoal, [number, number]> = {
  strength: [120, 180],
  muscle: [60, 90],
  endurance: [30, 45],
  general: [60, 120],
};

export type Readiness = "low" | "normal" | "good";

/** How rested the user is today, from last night's sleep (hours) and energy (1–5). */
export function readinessOf(i: { sleepH?: number | null; energy?: number | null }): Readiness {
  const { sleepH, energy } = i;
  if ((sleepH != null && sleepH < 6) || (energy != null && energy <= 2)) return "low";
  if ((sleepH == null || sleepH >= 7.5) && (energy == null || energy >= 4)) {
    if (sleepH == null && energy == null) return "normal";
    return "good";
  }
  return "normal";
}

const round5 = (s: number) => Math.round(s / 5) * 5;

/**
 * The rest after a set: the goal sets the range, a heavy compound lift takes
 * its top and an isolation its bottom; a hard set (RPE 9+) adds 30 s, an
 * easy one (≤ 6) takes 15 s off; a low-readiness day adds 15%. Rest the user
 * has shown they need (learnt) replaces the base. Between exercises, +30 s.
 */
export function restFor(i: {
  goal: GymGoal;
  compound: boolean;
  rpe?: number | null;
  readiness?: Readiness;
  /** learnt base rest for this exercise, seconds (from learnedRest) */
  learnedS?: number | null;
  betweenExercises?: boolean;
}): number {
  const [lo, hi] = REST_RANGE[i.goal];
  let s = i.learnedS ?? (i.compound ? hi : lo);
  if (i.rpe != null) {
    if (i.rpe >= 9) s += 30;
    else if (i.rpe <= 6) s -= 15;
  }
  if (i.readiness === "low") s *= 1.15;
  else if (i.readiness === "good") s *= 0.95;
  if (i.betweenExercises) s += 30;
  return Math.max(20, Math.min(300, round5(s)));
}

/** Weight equipment at a place: what it goes from and to, and its smallest step. */
export interface WeightRange {
  minKg?: number | null;
  maxKg?: number | null;
  stepKg?: number | null;
}

/** Puts a weight on what the place actually has (min..max, on its step). */
export function snapKg(kg: number, r: WeightRange | null | undefined): number {
  if (!r) return kg;
  const step = r.stepKg && r.stepKg > 0 ? r.stepKg : 0;
  const min = r.minKg ?? 0;
  let v = kg;
  if (step) v = min + Math.round((v - min) / step) * step;
  if (r.minKg != null) v = Math.max(r.minKg, v);
  if (r.maxKg != null) v = Math.min(r.maxKg, v);
  return Math.round(v * 100) / 100;
}

/** The next heavier weight the place has, or the same when it is at its top. */
export function stepUp(kg: number, r: WeightRange | null | undefined): number {
  const step = r?.stepKg && r.stepKg > 0 ? r.stepKg : 2.5;
  const up = snapKg(kg + step, r);
  return up > kg ? up : kg;
}

export function stepDown(kg: number, r: WeightRange | null | undefined): number {
  const step = r?.stepKg && r.stepKg > 0 ? r.stepKg : 2.5;
  const down = snapKg(kg - step, r);
  return down < kg ? down : kg;
}

export interface DoneSet {
  reps: number;
  kg: number | null;
  rpe?: number | null;
}

export interface Progression {
  kg: number | null;
  reps: number;
  /** up, same, down */
  change: "up" | "same" | "down";
  why: string;
}

/**
 * Double progression: work inside a rep range at one weight; when every set
 * reaches the top of the range at RPE 8 or easier, add the smallest step the
 * place has and start again at the bottom. Two or more sets short of the
 * bottom at RPE 9.5+ drop a step.
 */
export function nextLoad(i: {
  range: [number, number];
  last: DoneSet[];
  weights?: WeightRange | null;
}): Progression {
  const [lo, hi] = i.range;
  const sets = i.last.filter((s) => s.reps > 0);
  const kg = sets.length ? Math.max(...sets.map((s) => s.kg ?? 0)) : null;
  if (!sets.length) return { kg: null, reps: lo, change: "same", why: "No history yet." };
  const atKg = sets.filter((s) => (s.kg ?? 0) === kg);
  const lastRpe = atKg.at(-1)?.rpe ?? null;
  const allTop = atKg.every((s) => s.reps >= hi);
  if (allTop && (lastRpe == null || lastRpe <= 8) && kg != null && kg > 0) {
    const up = stepUp(kg, i.weights);
    if (up > kg)
      return {
        kg: up,
        reps: lo,
        change: "up",
        why: `Every set reached ${hi} reps at ${kg} kg${lastRpe != null ? ` (RPE ${lastRpe})` : ""}: ${up} kg now, back to ${lo} reps.`,
      };
    return {
      kg,
      reps: hi,
      change: "same",
      why: `${kg} kg is the heaviest here: add a set or slow the tempo instead.`,
    };
  }
  const short = atKg.filter((s) => s.reps < lo && (s.rpe ?? 10) >= 9.5).length;
  if (short >= 2 && kg != null && kg > 0) {
    const down = stepDown(kg, i.weights);
    return {
      kg: down,
      reps: lo,
      change: down < kg ? "down" : "same",
      why: `${short} sets fell short of ${lo} reps at RPE 9.5+: ${down} kg for now.`,
    };
  }
  const best = Math.min(hi, Math.max(lo, Math.min(...atKg.map((s) => s.reps)) + 1));
  return {
    kg,
    reps: best,
    change: "same",
    why: `Same weight; aim for ${best} reps on every set.`,
  };
}

/** Whether a programme week is a lighter (deload) week. */
export function isDeload(week: number, every: number | null | undefined): boolean {
  return !!every && every > 1 && week > 0 && week % every === 0;
}

export interface PlannedSet {
  reps: number | null;
  seconds?: number | null;
  kg: number | null;
  rpe: number | null;
  restS: number;
}

/** A deload set list: about 60% of the sets, 90% of the weight, RPE at most 7. */
export function deloadSets(sets: PlannedSet[], weights?: WeightRange | null): PlannedSet[] {
  const n = Math.max(1, Math.ceil(sets.length * 0.6));
  return sets.slice(0, n).map((s) => ({
    ...s,
    kg: s.kg != null && s.kg > 0 ? snapKg(Math.floor(s.kg * 0.9 * 4) / 4, weights) : s.kg,
    rpe: s.rpe != null ? Math.min(s.rpe, 7) : 7,
  }));
}

export interface RestLog {
  plannedRestS: number | null;
  actualRestS: number | null;
}

/**
 * Rest learnt from what the user does: when at least 5 rests were logged and
 * 60%+ of them ran 15 s or more past the base rest for the goal and lift (or
 * short of it), the base becomes itself plus the median difference, to the
 * nearest 15 s. Anchored on the base, not on the plan (which already holds
 * what was learnt), so it settles instead of swinging.
 */
export function learnedRest(
  log: RestLog[],
  baseS: number,
): { restS: number; share: number; diffS: number; n: number } | null {
  const ok = log.filter(
    (l): l is { plannedRestS: number | null; actualRestS: number } =>
      l.actualRestS != null && l.actualRestS > 0,
  );
  if (ok.length < 5) return null;
  const diffs = ok.map((l) => l.actualRestS - baseS);
  const longer = diffs.filter((d) => d >= 15);
  const shorter = diffs.filter((d) => d <= -15);
  const pick = longer.length >= shorter.length ? longer : shorter;
  const share = pick.length / ok.length;
  if (share < 0.6) return null;
  const sorted = [...pick].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)]!;
  const diffS = Math.round(median / 15) * 15;
  if (!diffS) return null;
  return {
    restS: Math.max(20, Math.min(300, baseS + diffS)),
    share: Math.round(share * 100) / 100,
    diffS,
    n: ok.length,
  };
}

/** "2:30" */
export function clock(s: number): string {
  const v = Math.max(0, Math.round(s));
  return `${Math.floor(v / 60)}:${String(v % 60).padStart(2, "0")}`;
}

/** "You add 30 s on 80% of Back squat sets, so its rest is now 2:30." */
export function learnedRestNote(name: string, l: NonNullable<ReturnType<typeof learnedRest>>) {
  const verb = l.diffS > 0 ? "add" : "cut";
  return `You ${verb} ${Math.abs(l.diffS)} s on ${Math.round(l.share * 100)}% of ${name} sets, so its rest is now ${clock(l.restS)}.`;
}

export interface LoggedSet {
  slug: string;
  idx: number;
  plannedReps: number | null;
  actualReps: number | null;
  kg: number | null;
  rpe: number | null;
  plannedRestS: number | null;
  /** the rest taken after this set */
  actualRestS: number | null;
}

/**
 * How rest affects the next set: for consecutive sets of one exercise at the
 * same weight, the reps lost from one to the next, split by whether the rest
 * between them was short (15 s+ under plan) or as planned or longer.
 */
export function restEffect(sets: LoggedSet[]): {
  short: { n: number; repsLost: number };
  normal: { n: number; repsLost: number };
} {
  const acc = { short: [] as number[], normal: [] as number[] };
  for (let i = 1; i < sets.length; i++) {
    const a = sets[i - 1]!;
    const b = sets[i]!;
    if (a.slug !== b.slug || a.kg !== b.kg || a.actualReps == null || b.actualReps == null)
      continue;
    if (a.actualRestS == null) continue;
    const short = a.plannedRestS != null && a.actualRestS <= a.plannedRestS - 15;
    acc[short ? "short" : "normal"].push(a.actualReps - b.actualReps);
  }
  const avg = (xs: number[]) =>
    xs.length ? Math.round((xs.reduce((s, x) => s + x, 0) / xs.length) * 10) / 10 : 0;
  return {
    short: { n: acc.short.length, repsLost: avg(acc.short) },
    normal: { n: acc.normal.length, repsLost: avg(acc.normal) },
  };
}

/** Exercises the user always rests longer on: 60%+ of 4+ sets ran 15 s past plan. */
export function restsLonger(
  sets: LoggedSet[],
): { slug: string; n: number; share: number; extraS: number }[] {
  const by = new Map<string, number[]>();
  for (const s of sets) {
    if (s.plannedRestS == null || s.actualRestS == null) continue;
    const l = by.get(s.slug) ?? [];
    l.push(s.actualRestS - s.plannedRestS);
    by.set(s.slug, l);
  }
  const out: { slug: string; n: number; share: number; extraS: number }[] = [];
  for (const [slug, diffs] of by) {
    if (diffs.length < 4) continue;
    const longer = diffs.filter((d) => d >= 15);
    const share = longer.length / diffs.length;
    if (share >= 0.6)
      out.push({
        slug,
        n: diffs.length,
        share: Math.round(share * 100) / 100,
        extraS: Math.round(longer.reduce((s, d) => s + d, 0) / longer.length),
      });
  }
  return out.sort((a, b) => b.share - a.share || a.slug.localeCompare(b.slug));
}

/**
 * Fatigue across a session: the share of planned reps done in the first and
 * the last third of the sets, and the drop between them (0.15 = 15% fewer).
 */
export function sessionFatigue(sets: LoggedSet[]): {
  early: number;
  late: number;
  drop: number;
} | null {
  const xs = sets.filter((s) => s.plannedReps && s.actualReps != null);
  if (xs.length < 3) return null;
  const third = Math.max(1, Math.floor(xs.length / 3));
  const share = (l: LoggedSet[]) =>
    l.reduce((s, x) => s + x.actualReps! / x.plannedReps!, 0) / l.length;
  const early = share(xs.slice(0, third));
  const late = share(xs.slice(-third));
  const r = (v: number) => Math.round(v * 100) / 100;
  return { early: r(early), late: r(late), drop: r(Math.max(0, early - late)) };
}

/**
 * The next set after one that went badly: two or more reps short of the plan
 * at RPE 9+ takes a step off the weight; an easy set (RPE ≤ 6 with every
 * rep) suggests a step up. Otherwise the plan stands.
 */
export function adjustNext(
  next: PlannedSet,
  last: { plannedReps: number | null; actualReps: number; rpe: number | null },
  weights?: WeightRange | null,
): { set: PlannedSet; why: string | null } {
  if (next.kg == null || next.kg <= 0 || last.plannedReps == null) return { set: next, why: null };
  if (last.actualReps <= last.plannedReps - 2 && (last.rpe ?? 10) >= 9) {
    const kg = stepDown(next.kg, weights);
    if (kg < next.kg)
      return {
        set: { ...next, kg },
        why: `That set was ${last.plannedReps - last.actualReps} reps short: ${kg} kg next.`,
      };
  }
  if (last.actualReps >= last.plannedReps && last.rpe != null && last.rpe <= 6) {
    const kg = stepUp(next.kg, weights);
    if (kg > next.kg) return { set: { ...next, kg }, why: `That was easy: try ${kg} kg.` };
  }
  return { set: next, why: null };
}

/** Estimated one-rep max (Epley), for charts of top sets. */
export function e1rm(kg: number, reps: number): number {
  if (reps <= 0 || kg <= 0) return 0;
  return Math.round(kg * (1 + (reps - 1) / 30) * 10) / 10;
}

/** The Monday of a day's week (YYYY-MM-DD). */
export function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Volume (kg × reps) per week, oldest first. */
export function weeklyVolume(
  sets: { day: string; kg: number | null; reps: number | null }[],
): { week: string; kg: number; sets: number }[] {
  const m = new Map<string, { kg: number; sets: number }>();
  for (const s of sets) {
    const w = weekOf(s.day);
    const v = m.get(w) ?? { kg: 0, sets: 0 };
    v.kg += (s.kg ?? 0) * (s.reps ?? 0);
    v.sets += 1;
    m.set(w, v);
  }
  return [...m.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, v]) => ({ week, kg: Math.round(v.kg), sets: v.sets }));
}

/** "8-12" / "8" / [8, 12] / 10 → [lo, hi]. */
export function repRange(
  r: string | number | [number, number] | null | undefined,
): [number, number] | null {
  if (r == null) return null;
  if (Array.isArray(r)) return [Math.min(r[0], r[1]), Math.max(r[0], r[1])];
  if (typeof r === "number") return r > 0 ? [r, r] : null;
  const m = /^\s*(\d+)\s*(?:[-–to]+\s*(\d+))?\s*$/.exec(r);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  return [Math.min(a, b), Math.max(a, b)];
}

/** Seconds a rep takes at a tempo "3-1-1-0" (null when unknown). */
export function tempoSeconds(tempo: string | null | undefined): number | null {
  if (!tempo) return null;
  const parts = tempo.split("-").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isFinite(p))) return null;
  return parts.reduce((s, p) => s + p, 0);
}

// ---------- building today's session ----------

export interface ProgrammeExercise {
  slug: string;
  sets: number;
  reps?: string | number | [number, number] | null;
  seconds?: number | null;
  kg?: number | null;
  rpe?: number | null;
  restS?: number | null;
  tempo?: string | null;
  /** exercises sharing a group letter are a superset (2) or circuit (3+) */
  group?: string | null;
  note?: string | null;
}

export interface SessionExercise {
  slug: string;
  group: string | null;
  tempo: string | null;
  range: [number, number] | null;
  note: string | null;
  why: string | null;
  sets: PlannedSet[];
}

/**
 * Today's session from a programme day: sets and reps from the programme, the
 * weight from double progression on the last time (or the programme's
 * starting weight), rest from the goal, the lift and readiness (or learnt
 * rest), lighter in a deload week. In a superset the rest comes after the
 * last exercise of the group; the others go straight on (15 s to change).
 */
export function buildSession(i: {
  goal: GymGoal;
  exercises: ProgrammeExercise[];
  deload: boolean;
  readiness: Readiness;
  info: (slug: string) => {
    compound: boolean;
    weights: WeightRange | null;
    last: DoneSet[];
    learnedS: number | null;
    timed: boolean;
  };
}): SessionExercise[] {
  const out: SessionExercise[] = [];
  const groups = new Map<string, number>();
  for (const e of i.exercises) if (e.group) groups.set(e.group, (groups.get(e.group) ?? 0) + 1);
  const lastOfGroup = new Map<string, string>();
  for (const e of i.exercises) if (e.group) lastOfGroup.set(e.group, e.slug);
  for (const e of i.exercises) {
    const info = i.info(e.slug);
    const range = info.timed ? null : (repRange(e.reps) ?? [8, 12]);
    let kg: number | null = e.kg ?? null;
    let reps = range ? range[0] : null;
    let why: string | null = null;
    if (range && info.last.length) {
      const p = nextLoad({ range, last: info.last, weights: info.weights });
      if (p.kg != null && p.kg > 0) kg = p.kg;
      reps = p.reps;
      why = p.why;
    }
    if (kg != null && kg > 0) kg = snapKg(kg, info.weights);
    const inGroup = e.group && (groups.get(e.group) ?? 0) > 1;
    const restS = inGroup
      ? lastOfGroup.get(e.group!) === e.slug
        ? restFor({
            goal: i.goal,
            compound: info.compound,
            rpe: e.rpe ?? null,
            readiness: i.readiness,
            learnedS: info.learnedS,
          }) + 15
        : 15
      : info.learnedS || !e.restS
        ? restFor({
            goal: i.goal,
            compound: info.compound,
            rpe: e.rpe ?? null,
            readiness: i.readiness,
            learnedS: info.learnedS,
          })
        : e.restS;
    const n = Math.max(1, Math.min(10, Math.round(e.sets)));
    let sets: PlannedSet[] = Array.from({ length: n }, () => ({
      reps: info.timed ? null : reps,
      seconds: info.timed ? (e.seconds ?? 30) : null,
      kg,
      rpe: e.rpe ?? null,
      restS,
    }));
    if (i.deload) {
      sets = deloadSets(sets, info.weights);
      why = "Deload week: fewer sets, a little lighter.";
    } else if (i.readiness === "low" && kg != null && kg > 0) {
      why = `${why ? `${why} ` : ""}Low on sleep or energy: keep RPE a point under target.`;
    }
    out.push({
      slug: e.slug,
      group: inGroup ? e.group! : null,
      tempo: e.tempo ?? null,
      range,
      note: e.note ?? null,
      why,
      sets,
    });
  }
  return out;
}
