import { ADHYAYAS } from "./theme.js";

/** Default puṇya for a karma of this length: 10, plus 5 for every 15 minutes, at most 60. */
export function punyaFor(minutes: number): number {
  return Math.min(60, 10 + 5 * Math.floor(Math.max(0, minutes) / 15));
}

/** Puṇya needed to finish adhyāya n (1-based). */
export function needed(n: number): number {
  return 200 + 100 * n;
}

export interface Level {
  /** 1..18 */
  adhyaya: number;
  name: string;
  /** puṇya earned inside this adhyāya */
  into: number;
  /** puṇya this adhyāya takes */
  needed: number;
}

/** Where a total of puṇya puts the user on the 18 adhyāyas. */
export function levelOf(total: number): Level {
  let left = Math.max(0, Math.floor(total));
  for (let n = 1; n <= ADHYAYAS.length; n++) {
    const need = needed(n);
    if (left < need || n === ADHYAYAS.length) {
      return {
        adhyaya: n,
        name: ADHYAYAS[n - 1] as string,
        into: Math.min(left, need),
        needed: need,
      };
    }
    left -= need;
  }
  throw new Error("unreachable");
}

export interface DayTally {
  day: string;
  planned: number;
  done: number;
}

/** A day keeps tapas when at least 60% of its karma was done. */
export function keptTapas(d: DayTally): boolean {
  return d.planned > 0 && d.done / d.planned >= 0.6;
}

/**
 * The streak: consecutive kept days ending today, or ending yesterday when
 * today isn't over (today not yet kept doesn't break it).
 *
 * With `restEvery` (e.g. 7), one missed day in any run of that many days is a
 * rest day: it doesn't count, and it doesn't break the streak. Without it,
 * any missed day breaks it.
 */
export function tapas(days: DayTally[], today: string, opts: { restEvery?: number } = {}): number {
  return tapasDetail(days, today, opts).days;
}

/** The streak and the rest days it used (newest first). */
export function tapasDetail(
  days: DayTally[],
  today: string,
  opts: { restEvery?: number } = {},
): { days: number; rest: string[] } {
  const by = new Map(days.map((d) => [d.day, d]));
  let n = 0;
  const rest: string[] = [];
  let cur = today;
  const t = by.get(today);
  if (!t || !keptTapas(t)) cur = addDays(today, -1);
  let sinceRest = Number.POSITIVE_INFINITY;
  for (;;) {
    const d = by.get(cur);
    if (!d || !keptTapas(d)) {
      // a rest day only bridges to more kept days, never starts or ends a streak
      const every = opts.restEvery ?? 0;
      const prev = by.get(addDays(cur, -1));
      if (every > 0 && sinceRest >= every && prev && keptTapas(prev)) {
        rest.push(cur);
        sinceRest = 0;
        cur = addDays(cur, -1);
        continue;
      }
      return { days: n, rest };
    }
    n++;
    sinceRest++;
    cur = addDays(cur, -1);
  }
}

/** YYYY-MM-DD plus n days. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
