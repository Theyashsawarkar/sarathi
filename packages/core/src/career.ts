/**
 * Career: skill levels from evidence, freshness, the spacing of refresh
 * quizzes, hours per project from agent messages, and reading pace.
 */
import { addDays } from "./punya.js";

/** Whole days from a to b (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round(
    (new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86_400_000,
  );
}

export type Freshness = "fresh" | "fading" | "outdated";

/** Unused for this many days, a skill is fading (about three months). */
export const FADING_AFTER_DAYS = 90;

/**
 * Fresh while used in the last three months, else fading. Outdated (the
 * world moved on) is the model's verdict and wins over both.
 */
export function freshnessOf(
  lastUsed: string | null,
  today: string,
  outdated = false,
  fadingAfter = FADING_AFTER_DAYS,
): Freshness {
  if (outdated) return "outdated";
  if (!lastUsed) return "fading";
  return daysBetween(lastUsed, today) > fadingAfter ? "fading" : "fresh";
}

/** One piece of evidence for a skill (kept in skills.evidence). */
export interface Evidence {
  /** agent (from the chats digest), git, book, course, chat (confirmed in Saṃvāda), quiz, check */
  kind: string;
  /** YYYY-MM-DD */
  at: string;
  text?: string;
  hours?: number;
  /** quiz: answered right */
  correct?: boolean;
  /** chat: the level the user confirmed */
  level?: number;
  /** check: what changed in the world */
  outdated?: boolean;
  note?: string;
}

/**
 * Level 0–5 from evidence: hours of real use and how many separate days
 * it was used on (depth and spread), plus books and courses. A level the
 * user confirmed in the chat is the floor. Quizzes nudge it a little.
 */
export function levelFromEvidence(ev: Evidence[]): number {
  const use = ev.filter((e) => ["agent", "git", "work"].includes(e.kind));
  const hours = use.reduce((s, e) => s + (e.hours ?? 0.5), 0);
  const days = new Set(use.map((e) => e.at)).size;
  const study = ev.filter((e) => e.kind === "book" || e.kind === "course").length;
  // 5 h → ~1, 40 h → ~3, 200 h → ~5 (log scale), spread over days counts too
  const depth = hours > 0 ? Math.log2(1 + hours) / Math.log2(1 + 200) : 0;
  const spread = Math.min(1, days / 40);
  let level = 5 * (0.7 * depth + 0.3 * spread) + Math.min(0.5, study * 0.25);
  const quizzes = ev.filter((e) => e.kind === "quiz");
  if (quizzes.length) {
    const right = quizzes.filter((q) => q.correct).length / quizzes.length;
    level += (right - 0.5) * 0.4;
  }
  const confirmed = ev
    .filter((e) => e.kind === "chat" && typeof e.level === "number")
    .at(-1)?.level;
  if (confirmed != null) level = Math.max(level, confirmed);
  return Math.round(Math.max(0, Math.min(5, level)) * 10) / 10;
}

/** Days between refresh quizzes: each right answer moves one step out, a wrong one back to the start. */
export const QUIZ_STEPS = [1, 3, 7, 14, 30, 60, 120] as const;

/**
 * The next quiz date for a skill from its quiz history (oldest first).
 * No history: tomorrow. A wrong answer starts the spacing again.
 */
export function nextQuiz(history: { at: string; correct?: boolean }[], today: string): string {
  let step = 0;
  for (const q of history) step = q.correct ? Math.min(QUIZ_STEPS.length - 1, step + 1) : 0;
  const last = history.at(-1);
  if (!last) return addDays(today, QUIZ_STEPS[0]);
  const gap = last.correct ? QUIZ_STEPS[step]! : QUIZ_STEPS[0];
  return addDays(last.at, gap);
}

/** Skills due a refresh question today: fading or outdated, and their date has come. */
export function quizDue<
  T extends { freshness: string; nextQuizAt: string | null; level: number; name: string },
>(skills: T[], today: string, max = 3): T[] {
  return skills
    .filter(
      (s) => s.freshness !== "fresh" && s.level >= 1 && (!s.nextQuizAt || s.nextQuizAt <= today),
    )
    .sort((a, b) => (a.nextQuizAt ?? "").localeCompare(b.nextQuizAt ?? "") || b.level - a.level)
    .slice(0, max);
}

/** Whether a skill's "is it still current?" check is due (at most once a week). */
export function checkDue(
  lastCheck: string | null | undefined,
  today: string,
  everyDays = 7,
): boolean {
  return !lastCheck || daysBetween(lastCheck, today) >= everyDays;
}

/**
 * Hours per project from agent messages: messages closer than `gapMin`
 * minutes belong to one stretch of work; a lone message counts `soloMin`.
 */
export function hoursPerProject(
  msgs: { at: Date; project: string | null }[],
  gapMin = 30,
  soloMin = 5,
): { project: string; hours: number; messages: number }[] {
  const by = new Map<string, Date[]>();
  for (const m of msgs) {
    const p = m.project || "unknown";
    const l = by.get(p) ?? [];
    l.push(m.at);
    by.set(p, l);
  }
  const out: { project: string; hours: number; messages: number }[] = [];
  for (const [project, times] of by) {
    times.sort((a, b) => a.getTime() - b.getTime());
    let ms = 0;
    let start = times[0]!;
    let prev = times[0]!;
    const close = () => {
      ms += Math.max(prev.getTime() - start.getTime(), soloMin * 60_000);
    };
    for (const t of times.slice(1)) {
      if (t.getTime() - prev.getTime() > gapMin * 60_000) {
        close();
        start = t;
      }
      prev = t;
    }
    close();
    out.push({ project, hours: Math.round((ms / 3_600_000) * 100) / 100, messages: times.length });
  }
  return out.sort((a, b) => b.hours - a.hours || a.project.localeCompare(b.project));
}

/** "/home/someone/personal/sarathi" → "sarathi". */
export function projectName(path: string | null): string {
  if (!path) return "unknown";
  return path.replace(/\/+$/, "").split("/").at(-1) || path;
}

/**
 * Pages read per day from position snapshots of one or more books
 * ({ book, day, page }): the forward movement of each book, per day.
 */
export function pagesByDay(
  snaps: { book: string; day: string; page: number }[],
): Record<string, number> {
  const out: Record<string, number> = {};
  const byBook = new Map<string, { day: string; page: number }[]>();
  for (const s of snaps) {
    const l = byBook.get(s.book) ?? [];
    l.push(s);
    byBook.set(s.book, l);
  }
  for (const list of byBook.values()) {
    list.sort((a, b) => a.day.localeCompare(b.day) || a.page - b.page);
    for (let i = 1; i < list.length; i++) {
      const d = list[i]!.page - list[i - 1]!.page;
      if (d > 0) out[list[i]!.day] = (out[list[i]!.day] ?? 0) + d;
    }
  }
  return out;
}

/** Average pages a day over the last `days` days up to today (days with no reading count as 0). */
export function readingPace(perDay: Record<string, number>, today: string, days = 14): number {
  let sum = 0;
  for (let i = 0; i < days; i++) sum += perDay[addDays(today, -i)] ?? 0;
  return Math.round((sum / days) * 10) / 10;
}

/**
 * Whether a book talk is due: it moved at least `every` (a share, 0–1)
 * since the last talk, or it was finished after it.
 */
export function bookTalkDue(
  progress: number,
  lastTalkAt: number | null,
  finished: boolean,
  every = 0.2,
): boolean {
  const last = lastTalkAt ?? 0;
  if (finished) return lastTalkAt == null || lastTalkAt < 1;
  return progress - last >= every;
}
