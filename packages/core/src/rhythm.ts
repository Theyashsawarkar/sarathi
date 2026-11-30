/**
 * The rhythm beyond the day, as pure functions: tomorrow's predictions and
 * how they scored, the burnout guard, observe-first, how heavy a plan may
 * be (life modes, a hard week), the five stats from real data, quests,
 * titles, rewards, the "Why?" rule and the crisis check.
 */
import { addDays } from "./punya.js";
import { AREA_STAT, type STATS } from "./theme.js";

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);

// ───────────────────────── weeks ─────────────────────────

/** ISO week of a day: "2026-W49". */
export function isoWeek(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday 0
  d.setUTCDate(d.getUTCDate() - dow + 3); // the week's Thursday
  const y = d.getUTCFullYear();
  const w = Math.ceil(((d.getTime() - Date.UTC(y, 0, 1, 12)) / 86_400_000 + 1) / 7);
  return `${y}-W${String(w).padStart(2, "0")}`;
}

/** The Monday of a day's ISO week. */
export function weekStart(day: string): string {
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

/** 0 (Sunday) … 6 (Saturday). */
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

// ───────────────────────── predictions ─────────────────────────

export interface PastKarma {
  day: string;
  title: string;
  area: string;
  at: string | null;
  status: string;
}

export interface DaySignals {
  /** predicted mood and energy, 1–5 */
  mood?: number | null;
  energy?: number | null;
  /** predicted bedtime the night before, minutes after 18:00 (01:00 = 420) */
  bedtimeBefore?: number | null;
  /** predicted screen minutes */
  screen?: number | null;
  /** the life mode (sick, travel… lower the odds) */
  mode?: LifeModeName;
}

const norm = (t: string) =>
  t
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\d+/g, "#")
    .replace(/[^\p{L}#]+/gu, " ")
    .trim();

/**
 * The chance a karma gets done, from history (the same karma, its area, the
 * weekday, all karma, each shrunk toward the wider rate) and tomorrow's signals.
 * Returns the chance (0.05–0.95) and why, in a few words.
 */
export function chanceDone(
  k: { title: string; area: string; at: string | null; minutes: number; day: string },
  history: PastKarma[],
  s: DaySignals = {},
): { p: number; why: string[] } {
  const why: string[] = [];
  const past = history.filter((h) => h.status !== "moved" && h.day < k.day);
  const rate = (xs: PastKarma[], prior: number, weight: number) =>
    (xs.filter((x) => x.status === "done").length + prior * weight) / (xs.length + weight);
  const overall = rate(past, 0.7, 2);
  const inArea = past.filter((h) => h.area === k.area);
  const area = rate(inArea, overall, 3);
  const same = past.filter((h) => norm(h.title) === norm(k.title));
  let p = rate(same, area, 2);
  if (same.length >= 2)
    why.push(`done ${same.filter((x) => x.status === "done").length} of last ${same.length}`);
  else if (inArea.length >= 3) why.push(`${k.area}: ${Math.round(area * 100)}% done lately`);
  const wd = weekday(k.day);
  const onDay = past.filter((h) => weekday(h.day) === wd);
  if (onDay.length >= 4 && past.length >= 8) {
    const r = clamp(rate(onDay, overall, 2) / Math.max(0.05, overall), 0.8, 1.2);
    if (Math.abs(r - 1) >= 0.08) why.push(r < 1 ? "a weak weekday" : "a strong weekday");
    p *= r;
  }
  const morning = k.at != null && k.at < "09:00";
  if (morning && s.bedtimeBefore != null && s.bedtimeBefore > 390) {
    p *= 0.8;
    why.push("early, after a late night");
  }
  if (s.energy != null && s.energy <= 2) {
    p *= 0.85;
    why.push("low energy expected");
  }
  if (s.mood != null && s.mood <= 2) {
    p *= 0.9;
    why.push("low mood expected");
  }
  if (s.screen != null && s.screen > 360) p *= 0.95;
  if (k.minutes >= 60) p *= 0.95;
  if (s.mode === "sick") p *= 0.7;
  else if (s.mode === "travel" || s.mode === "festival") p *= 0.85;
  return { p: Math.round(clamp(p, 0.05, 0.95) * 100) / 100, why };
}

/** A typical recent value: recent days weigh more. */
export function recentLevel(values: (number | null | undefined)[], fallback: number): number {
  const xs = values.filter((v): v is number => typeof v === "number");
  if (!xs.length) return fallback;
  let sum = 0;
  let w = 0;
  xs.forEach((x, i) => {
    const wi = 1 + i / xs.length; // later = newer = heavier
    sum += x * wi;
    w += wi;
  });
  return sum / w;
}

/** Bedtime as minutes after 18:00 (so 23:30 → 330 and 01:15 → 435). */
export function bedMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  const mins = h * 60 + m;
  return mins < 12 * 60 ? mins + 6 * 60 : mins - 18 * 60;
}

/** Minutes after 18:00 back to HH:MM. */
export function bedTime(mins: number): string {
  const t = (Math.round(mins) + 18 * 60) % (24 * 60);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

export type PredictionKind = "karma" | "mood" | "energy" | "bedtime" | "screen";

/**
 * How close a prediction came, 0–1. Karma: 1 minus the squared error of the
 * chance (a Brier score); mood and energy: a 1–5 scale; bedtime: within three
 * hours; screen: relative to what was expected.
 */
export function scorePrediction(
  kind: PredictionKind,
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): number | null {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (kind === "karma") {
    const p = n(expected.p);
    if (p == null || typeof actual.done !== "boolean") return null;
    return round2(1 - (p - (actual.done ? 1 : 0)) ** 2);
  }
  const e = n(expected.value);
  const a = n(actual.value);
  if (e == null || a == null) return null;
  if (kind === "mood" || kind === "energy") return round2(1 - Math.abs(e - a) / 4);
  if (kind === "bedtime") return round2(clamp(1 - Math.abs(e - a) / 180, 0, 1));
  return round2(clamp(1 - Math.abs(e - a) / Math.max(60, e), 0, 1));
}
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Whether a scored miss is big enough to become a deviation, and the words for it. */
export function missOf(
  kind: PredictionKind,
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
  label = "",
): string | null {
  const e = expected.value as number;
  const a = actual.value as number;
  if (kind === "karma") {
    const p = expected.p as number;
    if (actual.done === false && actual.status === "pending" && p >= 0.5)
      return `“${label}” was planned (${Math.round(p * 100)}% likely) and didn't happen`;
    return null;
  }
  if (typeof e !== "number" || typeof a !== "number") return null;
  if ((kind === "mood" || kind === "energy") && Math.abs(e - a) >= 2)
    return `${kind === "mood" ? "Mood" : "Energy"} was ${a}/5; I expected about ${Math.round(e)}`;
  if (kind === "bedtime" && a - e >= 90)
    return `Bed at ${bedTime(a)}, ${Math.round(((a - e) / 60) * 10) / 10} h later than expected`;
  if (kind === "screen" && a - e >= Math.max(60, e * 0.5))
    return `${Math.round((a / 60) * 10) / 10} h of screen time, ${Math.round(((a - e) / 60) * 10) / 10} h more than expected`;
  return null;
}

/** The predictability score per ISO week: mean prediction score × 100. */
export function predictabilityTrend(
  rows: { day: string; score: number | null }[],
): { week: string; score: number; n: number }[] {
  const by = new Map<string, number[]>();
  for (const r of rows) {
    if (r.score == null) continue;
    const w = isoWeek(r.day);
    by.set(w, [...(by.get(w) ?? []), r.score]);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, xs]) => ({ week, score: Math.round((mean(xs) ?? 0) * 100), n: xs.length }));
}

// ───────────────────────── load: burnout, observe, modes ─────────────────────────

export interface NightSignal {
  day: string;
  /** hours slept */
  sleep?: number | null;
  /** the day's mood, 1–5 */
  mood?: number | null;
  /** screen minutes after 23:00 */
  lateScreen?: number | null;
}

/**
 * The burnout guard: sleep falling, mood falling and late screen time
 * together mean overload. Days oldest first; looks at the last 3 against the 4 before.
 */
export function burnout(days: NightSignal[]): {
  overload: boolean;
  strained: boolean;
  signs: string[];
} {
  const last = days.slice(-3);
  const before = days.slice(-7, -3);
  const signs: string[] = [];
  const avg = (xs: NightSignal[], f: (d: NightSignal) => number | null | undefined) =>
    mean(xs.map(f).filter((v): v is number => typeof v === "number"));
  const sNow = avg(last, (d) => d.sleep);
  const sBefore = avg(before, (d) => d.sleep);
  if (sNow != null && (sNow < 6 || (sBefore != null && sBefore - sNow >= 0.75)))
    signs.push(`sleep down to ${sNow.toFixed(1)} h`);
  const mNow = avg(last, (d) => d.mood);
  const mBefore = avg(before, (d) => d.mood);
  if (mNow != null && (mNow <= 2 || (mBefore != null && mBefore - mNow >= 0.8)))
    signs.push(`mood down to ${mNow.toFixed(1)}/5`);
  const lateNights = last.filter((d) => (d.lateScreen ?? 0) >= 45).length;
  if (lateNights >= 2) signs.push(`late screens ${lateNights} of the last 3 nights`);
  return { overload: signs.length === 3, strained: signs.length === 2, signs };
}

/** Observe first: the first 14 days after the user starts. */
export function observing(
  started: string,
  today: string,
): { on: boolean; day: number; left: number } {
  const day =
    Math.round(
      (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${started}T12:00:00Z`)) / 86_400_000,
    ) + 1;
  return { on: day >= 1 && day <= 14, day, left: Math.max(0, 14 - day + 1) };
}

export const LIFE_MODES = {
  normal: "Normal: the usual plan.",
  travel:
    "Travel: no gym or fixed places; bodyweight or a walk, keep sleep and one small learning karma, fewer karma, no rigid times.",
  sick: "Sick: rest first. At most three gentle karma (water, rest, a short walk if well enough); no workouts, no pushing.",
  festival:
    "Festival: family and celebration come first; keep nitya karma short, add one karma for people, go easy on food rules and spending guilt.",
  crunch:
    "Crunch: work matters most for now; protect sleep, food and one short movement karma; drop side karma; no new habits.",
} as const;
export type LifeModeName = keyof typeof LIFE_MODES;

export interface LifeMode {
  mode: LifeModeName;
  /** the last day of the mode, inclusive */
  until?: string | null;
  note?: string | null;
}

/** The mode that holds today (an ended one is normal again). */
export function activeLifeMode(m: Partial<LifeMode> | null | undefined, today: string): LifeMode {
  if (!m?.mode || !(m.mode in LIFE_MODES) || m.mode === "normal") return { mode: "normal" };
  if (m.until && m.until < today) return { mode: "normal" };
  return { mode: m.mode, until: m.until ?? null, note: m.note ?? null };
}

export interface LoadInput {
  observe: boolean;
  mode: LifeModeName;
  /** done / planned over the last 7 days (null when fewer than 3 planned days) */
  weekCompletion: number | null;
  overload: boolean;
  /** yesterday was a bad day */
  badDay: boolean;
}

/** How heavy tomorrow may be: full (up to 9 karma), light, or minimal, and why. */
export function planLoad(i: LoadInput): {
  load: "full" | "light" | "minimal";
  maxKarma: number;
  voice: "sakha" | null;
  reasons: string[];
} {
  const reasons: string[] = [];
  let max = 9;
  let voice: "sakha" | null = null;
  const cap = (n: number, why: string) => {
    if (n < max) max = n;
    reasons.push(why);
  };
  if (i.mode === "sick") cap(3, "sick mode: rest comes first");
  else if (i.mode === "travel") cap(5, "travel mode");
  else if (i.mode === "festival") cap(5, "festival mode");
  else if (i.mode === "crunch") cap(6, "crunch mode: work first, protect sleep");
  if (i.overload) {
    cap(4, "the burnout guard: sleep and mood are falling with late screens");
    voice = "sakha";
  }
  if (i.observe) cap(4, "observe-first: the first two weeks only watch and ask");
  if (i.weekCompletion != null && i.weekCompletion < 0.6)
    cap(5, `last week ${Math.round(i.weekCompletion * 100)}% was done: lighter, not harder`);
  if (i.badDay) reasons.push("yesterday was hard: add one small, kind recovery karma");
  return { load: max <= 3 ? "minimal" : max < 9 ? "light" : "full", maxKarma: max, voice, reasons };
}

/** A bad day: little done, or a low mood in the review. */
export function badDay(t: { planned: number; done: number } | null, mood?: number | null): boolean {
  if (mood != null && mood <= 2) return true;
  return !!t && t.planned >= 2 && t.done / t.planned < 0.4;
}

/** Small and kind, never punishment: recovery quests after a bad day. */
export const RECOVERY_QUESTS: { area: string; title: string; minutes: number }[] = [
  { area: "body", title: "A 10-minute easy walk outside", minutes: 10 },
  { area: "habits", title: "Screens off 30 minutes before bed", minutes: 30 },
  { area: "people", title: "Message one friend, just to say hello", minutes: 5 },
  { area: "mind", title: "Five slow breaths and one line about how you feel", minutes: 5 },
  { area: "habits", title: "Tidy your desk for 10 minutes", minutes: 10 },
];

/** One recovery quest, a different one each day, avoiding the area that went worst. */
export function recoveryQuest(day: string, avoidArea?: string) {
  const pool = RECOVERY_QUESTS.filter((q) => q.area !== avoidArea);
  const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
  return (
    pool[n % pool.length] ?? { area: "body", title: "A 10-minute easy walk outside", minutes: 10 }
  );
}

// ───────────────────────── "Why?" and safety ─────────────────────────

/**
 * Whether a "Why?" question may be asked now: at most one a day, never right
 * after a bad moment (a skip, a low mood, a hard review in the last 3 hours),
 * never in overload or a crisis.
 */
export function whyAllowed(i: {
  now: Date;
  askedToday: number;
  badMoments: Date[];
  overload?: boolean;
  crisis?: boolean;
}): { ok: boolean; why: string } {
  if (i.crisis) return { ok: false, why: "a hard moment: care first" };
  if (i.askedToday > 0) return { ok: false, why: "one was asked today already" };
  if (i.overload) return { ok: false, why: "they're overloaded: no questions about misses" };
  const recent = i.badMoments.some((t) => i.now.getTime() - t.getTime() < 3 * 3600_000);
  if (recent) return { ok: false, why: "right after a bad moment" };
  return { ok: true, why: "calm" };
}

/** India's mental-health line, shown at signs of crisis. */
export const HELPLINE = {
  name: "Tele-MANAS",
  phone: "14416",
  alt: "1-800-891-4416",
  emergency: "112",
} as const;

const CRISIS = [
  /\b(kill|hurt|harm|cut)\s+(my ?self|myself)\b/i,
  /\bsuicid/i,
  /\bend (it all|my life|everything)\b/i,
  /\b(want|wanna|going) to die\b/i,
  /\bdon'?t want to (live|be alive|wake up)\b/i,
  /\bno (reason|point) (to|in) (live|living|go on|going on)\b/i,
  /\bbetter off (dead|without me)\b/i,
  /\b(hopeless|worthless) and\b.*\b(tired|done|alone)\b/i,
  /\bcan'?t (go on|take it anymore|do this anymore)\b/i,
  /\bmar (jaana|jana|jaun|jaunga|jaungi) (chahta|chahti|hai)\b/i,
  /\bjeena nahi\b/i,
];

/** Signs of crisis (self-harm, hopelessness) in what the user wrote. */
export function crisisSigns(text: string): boolean {
  return CRISIS.some((r) => r.test(text));
}

// ───────────────────────── tapas with rest days ─────────────────────────
// (tapas itself lives in punya.ts; `tapas(days, today, { restEvery: 7 })`)

// ───────────────────────── the System layer ─────────────────────────

export type StatKey = keyof typeof STATS;

export interface StatInput {
  /** last 28 days of karma with their feedback */
  karma: { area: string; status: string; effort?: number | null; mood?: number | null }[];
  /** averages over the same days, when known */
  sleepHours?: number | null;
  steps?: number | null;
  workouts?: number;
  reviewMood?: number | null;
  reviewEnergy?: number | null;
  lateScreenNights?: number;
  /** days with agent (coding) work */
  agentDays?: number;
  /** days with expenses logged, of the days in the window */
  loggedDays?: number;
  windowDays?: number;
  /** outfits worn and rated */
  outfitsWorn?: number;
  /** answered "Why?" questions */
  answered?: number;
}

export interface Stat {
  key: StatKey;
  value: number;
  /** what it came from */
  basis: string[];
}

/**
 * The five stats, 0–100, from real data: for each, how steadily its areas'
 * karma got done, how the feedback felt, and what the watchers and metrics saw.
 * Ticking alone can't raise one far: consistency is only part of it.
 */
export function statScores(i: StatInput): Stat[] {
  const keys: StatKey[] = ["bala", "buddhi", "kausala", "sambandha", "tejas"];
  const win = i.windowDays ?? 28;
  return keys.map((key) => {
    const parts: { v: number; w: number; why: string }[] = [];
    const mine = i.karma.filter((k) => AREA_STAT[k.area] === key && k.status !== "moved");
    if (mine.length) {
      const done = mine.filter((k) => k.status === "done");
      parts.push({
        v: done.length / mine.length,
        w: 2,
        why: `${done.length}/${mine.length} karma done`,
      });
      const fb = done
        .flatMap((k) => [k.effort, k.mood])
        .filter((x): x is number => typeof x === "number");
      if (fb.length) parts.push({ v: ((mean(fb) ?? 3) - 1) / 4, w: 1, why: "how it felt" });
      // volume: steady practice over the window
      parts.push({ v: Math.min(1, done.length / (win * 0.6)), w: 1, why: "volume" });
    }
    const add = (v: number | null | undefined, w: number, why: string) => {
      if (v != null && Number.isFinite(v)) parts.push({ v: clamp(v, 0, 1), w, why });
    };
    if (key === "bala") {
      if (i.sleepHours != null) add(1 - Math.abs(clamp(i.sleepHours, 4, 11) - 8) / 3, 1, "sleep");
      if (i.steps != null) add(i.steps / 8000, 1, "steps");
      if (i.workouts != null) add(i.workouts / (win / 2.3), 1.5, "workouts");
    } else if (key === "buddhi") {
      if (i.reviewMood != null) add((i.reviewMood - 1) / 4, 1, "mood");
      if (i.reviewEnergy != null) add((i.reviewEnergy - 1) / 4, 0.5, "energy");
      if (i.lateScreenNights != null) add(1 - i.lateScreenNights / (win / 2), 1, "late screens");
      if (i.answered != null) add(i.answered / 8, 0.5, "self-knowledge");
    } else if (key === "kausala") {
      if (i.agentDays != null) add(i.agentDays / (win * 0.7), 1.5, "days of real work");
      if (i.loggedDays != null) add(i.loggedDays / win, 1, "money logged");
    } else if (key === "tejas") {
      if (i.outfitsWorn != null) add(i.outfitsWorn / (win * 0.5), 1, "outfits");
    }
    const w = parts.reduce((s, p) => s + p.w, 0);
    const value = w ? Math.round((parts.reduce((s, p) => s + p.v * p.w, 0) / w) * 100) : 0;
    return { key, value, basis: parts.map((p) => p.why) };
  });
}

/** Quests from a day: daily (all), main (the pradhāna karma), side (no goal, not nitya), recovery. */
export function questsOf<
  K extends {
    id: number;
    title: string;
    status: string;
    punya: number;
    minutes: number;
    goalId: number | null;
    kind: string;
    detail: string | null;
  },
>(list: K[]): { daily: K[]; main: K | null; side: K[]; recovery: K[] } {
  const live = list.filter((k) => k.status !== "moved");
  const recovery = live.filter((k) => (k.detail ?? "").startsWith("Recovery quest"));
  const main =
    [...live]
      .filter((k) => !recovery.includes(k))
      .sort((a, b) => b.punya - a.punya || b.minutes - a.minutes || a.id - b.id)[0] ?? null;
  const side = live.filter(
    (k) => k !== main && !k.goalId && k.kind !== "nitya" && !recovery.includes(k),
  );
  return { daily: live, main, side, recovery };
}

/** Titles earned: the Mahābhārata's ranks of warriors, and one per strong stat. */
export function titles(level: number, stats: Stat[], tapasDays: number): string[] {
  const out: string[] = [];
  if (level >= 15) out.push("Mahārathī");
  else if (level >= 9) out.push("Atirathī");
  else if (level >= 3) out.push("Rathī");
  else out.push("Padāti");
  if (tapasDays >= 30) out.push("Mahātapasvī");
  else if (tapasDays >= 7) out.push("Tapasvī");
  const named: Record<StatKey, string> = {
    bala: "Balavān",
    buddhi: "Dhīmān",
    kausala: "Kuśala",
    sambandha: "Mitra",
    tejas: "Tejasvī",
  };
  for (const s of stats) if (s.value >= 70) out.push(named[s.key]);
  return out;
}

export interface Reward {
  id: string;
  /** the adhyāya that unlocks it */
  adhyaya: number;
  text: string;
  unlockedAt?: string | null;
}

/** Rewards the level has reached that weren't unlocked yet. */
export function newlyUnlocked(rewards: Reward[], adhyaya: number): Reward[] {
  return rewards.filter((r) => !r.unlockedAt && adhyaya >= r.adhyaya);
}
