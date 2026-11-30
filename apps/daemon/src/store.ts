/**
 * Every read and write the daemon, the CLI and the MCP tools make. One user
 * for now (the first row of users), but every query is scoped by user id.
 */
import {
  addDays,
  allowance,
  levelOf,
  matches,
  predictability,
  punyaFor,
  sortBy,
  tapas,
} from "@sarathi/core";
import {
  budgets,
  type Db,
  dayReviews,
  deviations,
  events,
  expenses,
  goals,
  karma,
  karmaFeedback,
  messages,
  modelCalls,
  plans,
  profileFacts,
  users,
  verses,
  visions,
} from "@sarathi/db";
import type { Call } from "@sarathi/models";
import {
  BudgetInput,
  ExpenseInput,
  FactInput,
  Feedback,
  GoalInput,
  type Karma,
  KarmaInput,
  ReviewInput,
  type TodayView,
  type VerseView,
} from "@sarathi/protocol";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { z } from "zod";

/** Today (or a moment) as YYYY-MM-DD in a timezone. */
export function dayIn(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}

/** HH:MM now in a timezone. */
export function timeIn(tz: string, at: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
}

type KarmaRow = typeof karma.$inferSelect;
const toKarma = (r: KarmaRow): Karma => ({
  id: r.id,
  day: r.day,
  area: r.area,
  title: r.title,
  detail: r.detail,
  at: r.at,
  minutes: r.minutes,
  punya: r.punya,
  kind: r.kind,
  status: r.status as Karma["status"],
  doneAt: r.doneAt ? r.doneAt.toISOString() : null,
  goalId: r.goalId,
});

const byTime = (a: KarmaRow, b: KarmaRow) =>
  (a.at ?? "99:99").localeCompare(b.at ?? "99:99") || a.sort - b.sort || a.id - b.id;

export class NotFound extends Error {}

export class Store {
  constructor(
    readonly db: Db,
    readonly now: () => Date = () => new Date(),
  ) {}

  // ---------- the user ----------

  /** The one user, made on first use with a placeholder name the intake replaces. */
  async user() {
    const [u] = await this.db.select().from(users).orderBy(asc(users.id)).limit(1);
    if (u) return u;
    const [made] = await this.db.insert(users).values({ name: "Pārtha" }).returning();
    return made!;
  }

  async today(): Promise<string> {
    return dayIn((await this.user()).timezone, this.now());
  }

  async updateUser(patch: {
    name?: string;
    addressAs?: string;
    timezone?: string;
    settings?: Record<string, unknown>;
  }) {
    const u = await this.user();
    if (patch.timezone) new Intl.DateTimeFormat("en", { timeZone: patch.timezone }); // throws on a bad zone
    const settings = patch.settings ? { ...u.settings, ...patch.settings } : u.settings;
    const [r] = await this.db
      .update(users)
      .set({ ...patch, settings })
      .where(eq(users.id, u.id))
      .returning();
    return r!;
  }

  // ---------- what it knows ----------

  /** Saves facts; a fact with the same area and key supersedes the old one. */
  async learn(input: z.input<typeof FactInput>[]) {
    const u = await this.user();
    const out = [];
    for (const raw of input) {
      const f = FactInput.parse(raw);
      await this.db
        .update(profileFacts)
        .set({ supersededAt: this.now() })
        .where(
          and(
            eq(profileFacts.userId, u.id),
            eq(profileFacts.area, f.area),
            eq(profileFacts.key, f.key),
            isNull(profileFacts.supersededAt),
          ),
        );
      const [r] = await this.db
        .insert(profileFacts)
        .values({ ...f, userId: u.id })
        .returning();
      out.push(r!);
    }
    return out;
  }

  async facts(opts: { area?: string; q?: string; sort?: string; history?: boolean } = {}) {
    const u = await this.user();
    const conds = [eq(profileFacts.userId, u.id)];
    if (!opts.history) conds.push(isNull(profileFacts.supersededAt));
    if (opts.area) conds.push(eq(profileFacts.area, opts.area));
    const rows = await this.db
      .select()
      .from(profileFacts)
      .where(and(...conds));
    const hit = rows.filter((r) => matches([r.area, r.key, r.value], opts.q));
    return sortRows(hit, opts.sort ?? "area", {
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      area: (r) => `${r.area}\u0000${r.key}`,
      key: (r) => r.key,
      name: (r) => r.key,
      "name-desc": (r) => r.key,
    });
  }

  async setVision(horizon: string, text: string) {
    const u = await this.user();
    await this.db
      .update(visions)
      .set({ supersededAt: this.now() })
      .where(
        and(eq(visions.userId, u.id), eq(visions.horizon, horizon), isNull(visions.supersededAt)),
      );
    const [r] = await this.db.insert(visions).values({ userId: u.id, horizon, text }).returning();
    return r!;
  }

  async visions() {
    const u = await this.user();
    return this.db
      .select()
      .from(visions)
      .where(and(eq(visions.userId, u.id), isNull(visions.supersededAt)))
      .orderBy(asc(visions.id));
  }

  async addGoal(input: z.input<typeof GoalInput>) {
    const g = GoalInput.parse(input);
    const u = await this.user();
    const [r] = await this.db
      .insert(goals)
      .values({ ...g, userId: u.id })
      .returning();
    return r!;
  }

  async updateGoal(
    id: number,
    patch: { status?: string; title?: string; target?: string; due?: string },
  ) {
    const u = await this.user();
    const [r] = await this.db
      .update(goals)
      .set(patch)
      .where(and(eq(goals.id, id), eq(goals.userId, u.id)))
      .returning();
    if (!r) throw new NotFound(`no goal ${id}`);
    return r;
  }

  async goals(opts: { status?: string; q?: string; sort?: string } = {}) {
    const u = await this.user();
    const conds = [eq(goals.userId, u.id)];
    if (opts.status) conds.push(eq(goals.status, opts.status));
    const rows = (
      await this.db
        .select()
        .from(goals)
        .where(and(...conds))
    ).filter((g) => matches([g.title, g.area, g.why, g.target], opts.q));
    return sortRows(rows, opts.sort ?? "newest", {
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => r.title,
      "name-desc": (r) => r.title,
      due: (r) => r.due,
      area: (r) => r.area,
    });
  }

  // ---------- plans (Yātrā) ----------

  async commitPlan(p: {
    summary: string;
    reason: string;
    body?: Record<string, unknown>;
    author: string;
  }) {
    const u = await this.user();
    const [last] = await this.db
      .select({ v: plans.version })
      .from(plans)
      .where(eq(plans.userId, u.id))
      .orderBy(desc(plans.version))
      .limit(1);
    const [r] = await this.db
      .insert(plans)
      .values({
        userId: u.id,
        version: (last?.v ?? 0) + 1,
        summary: p.summary,
        reason: p.reason,
        body: p.body ?? {},
        author: p.author,
      })
      .returning();
    return r!;
  }

  async plans(opts: { q?: string; sort?: string } = {}) {
    const u = await this.user();
    const rows = (await this.db.select().from(plans).where(eq(plans.userId, u.id))).filter((p) =>
      matches([p.summary, p.reason, p.author], opts.q),
    );
    return sortRows(rows, opts.sort ?? "newest", {
      newest: (r) => -r.version,
      oldest: (r) => r.version,
      name: (r) => r.summary,
      "name-desc": (r) => r.summary,
    });
  }

  async currentPlan() {
    const u = await this.user();
    const [p] = await this.db
      .select()
      .from(plans)
      .where(eq(plans.userId, u.id))
      .orderBy(desc(plans.version))
      .limit(1);
    return p ?? null;
  }

  // ---------- karma ----------

  async day(day: string): Promise<Karma[]> {
    const u = await this.user();
    const rows = await this.db
      .select()
      .from(karma)
      .where(and(eq(karma.userId, u.id), eq(karma.day, day)));
    return rows.sort(byTime).map(toKarma);
  }

  async addKarma(day: string, input: KarmaInput, planId?: number) {
    const k = KarmaInput.parse(input);
    const u = await this.user();
    const [r] = await this.db
      .insert(karma)
      .values({
        userId: u.id,
        day,
        area: k.area,
        title: k.title,
        detail: k.detail ?? null,
        at: k.at ?? null,
        minutes: k.minutes,
        punya: k.punya ?? punyaFor(k.minutes),
        kind: k.kind,
        goalId: k.goalId ?? null,
        planId: planId ?? null,
      })
      .returning();
    return toKarma(r!);
  }

  /** Replaces a day's pending karma with a new list (done and skipped ones stay, as history). */
  async setDay(day: string, list: KarmaInput[], planId?: number) {
    const u = await this.user();
    const parsed = list.map((x) => KarmaInput.parse(x));
    await this.db.transaction(async (tx) => {
      await tx
        .delete(karma)
        .where(and(eq(karma.userId, u.id), eq(karma.day, day), eq(karma.status, "pending")));
      if (parsed.length)
        await tx.insert(karma).values(
          parsed.map((k, i) => ({
            userId: u.id,
            day,
            area: k.area,
            title: k.title,
            detail: k.detail ?? null,
            at: k.at ?? null,
            minutes: k.minutes,
            punya: k.punya ?? punyaFor(k.minutes),
            kind: k.kind,
            goalId: k.goalId ?? null,
            planId: planId ?? null,
            sort: i,
          })),
        );
    });
    return this.day(day);
  }

  private async ownKarma(id: number) {
    const u = await this.user();
    const [r] = await this.db
      .select()
      .from(karma)
      .where(and(eq(karma.id, id), eq(karma.userId, u.id)));
    if (!r) throw new NotFound(`no karma ${id}`);
    return r;
  }

  async complete(id: number, fb: z.input<typeof Feedback> = {}) {
    await this.ownKarma(id);
    const f = Feedback.parse(fb);
    const [r] = await this.db
      .update(karma)
      .set({ status: "done", doneAt: this.now() })
      .where(eq(karma.id, id))
      .returning();
    if (Object.keys(f).length) await this.db.insert(karmaFeedback).values({ karmaId: id, ...f });
    return toKarma(r!);
  }

  async skip(id: number, reason?: string) {
    const k = await this.ownKarma(id);
    const [r] = await this.db
      .update(karma)
      .set({ status: "skipped", doneAt: null })
      .where(eq(karma.id, id))
      .returning();
    await this.db.insert(karmaFeedback).values({ karmaId: id, skipReason: reason ?? null });
    await this.db.insert(deviations).values({
      userId: k.userId,
      day: k.day,
      karmaId: id,
      what: `Skipped “${k.title}”${reason ? `: ${reason}` : ""}`,
    });
    return toKarma(r!);
  }

  /** Back to pending (an accidental tick). */
  async reopen(id: number) {
    await this.ownKarma(id);
    const [r] = await this.db
      .update(karma)
      .set({ status: "pending", doneAt: null })
      .where(eq(karma.id, id))
      .returning();
    return toKarma(r!);
  }

  async move(id: number, toDay: string, at?: string) {
    const k = await this.ownKarma(id);
    await this.db.update(karma).set({ status: "moved" }).where(eq(karma.id, id));
    await this.db.insert(deviations).values({
      userId: k.userId,
      day: k.day,
      karmaId: id,
      what: `Moved “${k.title}” to ${toDay}`,
    });
    return this.addKarma(toDay, {
      area: k.area as KarmaInput["area"],
      title: k.title,
      ...(k.detail ? { detail: k.detail } : {}),
      ...(at ? { at } : k.at ? { at: k.at } : {}),
      minutes: k.minutes,
      punya: k.punya,
      kind: k.kind as "karma" | "nitya",
      ...(k.goalId ? { goalId: k.goalId } : {}),
    });
  }

  async feedbackFor(day: string) {
    const u = await this.user();
    return this.db
      .select({
        karmaId: karmaFeedback.karmaId,
        title: karma.title,
        effort: karmaFeedback.effort,
        mood: karmaFeedback.mood,
        note: karmaFeedback.note,
        skipReason: karmaFeedback.skipReason,
      })
      .from(karmaFeedback)
      .innerJoin(karma, eq(karma.id, karmaFeedback.karmaId))
      .where(and(eq(karma.userId, u.id), eq(karma.day, day)));
  }

  /** Planned and done counts per day, for tapas and charts. */
  async tallies(from: string, to: string) {
    const u = await this.user();
    const rows = await this.db
      .select({
        day: karma.day,
        planned: sql<number>`count(*) filter (where ${karma.status} <> 'moved')::int`,
        done: sql<number>`count(*) filter (where ${karma.status} = 'done')::int`,
        punya: sql<number>`coalesce(sum(${karma.punya}) filter (where ${karma.status} = 'done'), 0)::int`,
      })
      .from(karma)
      .where(and(eq(karma.userId, u.id), gte(karma.day, from), lt(karma.day, addDays(to, 1))))
      .groupBy(karma.day)
      .orderBy(asc(karma.day));
    return rows;
  }

  async punyaTotal() {
    const u = await this.user();
    const [r] = await this.db
      .select({ n: sql<number>`coalesce(sum(${karma.punya}), 0)::int` })
      .from(karma)
      .where(and(eq(karma.userId, u.id), eq(karma.status, "done")));
    return r?.n ?? 0;
  }

  /** Puṇya per stat area, all time (for the five stats). */
  async punyaByArea() {
    const u = await this.user();
    return this.db
      .select({ area: karma.area, punya: sql<number>`sum(${karma.punya})::int` })
      .from(karma)
      .where(and(eq(karma.userId, u.id), eq(karma.status, "done")))
      .groupBy(karma.area);
  }

  // ---------- Sandhyā ----------

  async review(input: z.input<typeof ReviewInput>, close = true) {
    const r = ReviewInput.parse(input);
    const u = await this.user();
    const spent = await this.expenses({ from: r.day, to: r.day });
    const values = {
      userId: u.id,
      day: r.day,
      mood: r.mood ?? null,
      energy: r.energy ?? null,
      win: r.win ?? null,
      struggle: r.struggle ?? null,
      note: r.note ?? null,
      expensesLogged: spent.length > 0,
      closedAt: close ? this.now() : null,
    };
    const [row] = await this.db
      .insert(dayReviews)
      .values(values)
      .onConflictDoUpdate({ target: [dayReviews.userId, dayReviews.day], set: values })
      .returning();
    return row!;
  }

  /** Marks that the day's expenses were logged, even when nothing was spent. */
  async confirmNoSpend(day: string) {
    const u = await this.user();
    await this.db
      .insert(dayReviews)
      .values({ userId: u.id, day, expensesLogged: true })
      .onConflictDoUpdate({
        target: [dayReviews.userId, dayReviews.day],
        set: { expensesLogged: true },
      });
  }

  async reviewOf(day: string) {
    const u = await this.user();
    const [r] = await this.db
      .select()
      .from(dayReviews)
      .where(and(eq(dayReviews.userId, u.id), eq(dayReviews.day, day)));
    return r ?? null;
  }

  async reviews(opts: { q?: string; sort?: string; limit?: number } = {}) {
    const u = await this.user();
    const rows = (
      await this.db.select().from(dayReviews).where(eq(dayReviews.userId, u.id))
    ).filter((r) => matches([r.day, r.win, r.struggle, r.note], opts.q));
    return sortRows(rows, opts.sort ?? "newest", {
      newest: (r) => -Date.parse(r.day),
      oldest: (r) => Date.parse(r.day),
      mood: (r) => -(r.mood ?? 0),
      "mood-asc": (r) => r.mood ?? 99,
      energy: (r) => -(r.energy ?? 0),
    }).slice(0, opts.limit ?? 1000);
  }

  // ---------- Artha ----------

  async addExpense(input: ExpenseInput) {
    const e = ExpenseInput.parse(input);
    const u = await this.user();
    const day = e.day ?? (await this.today());
    const [r] = await this.db
      .insert(expenses)
      .values({
        userId: u.id,
        day,
        amountPaise: Math.round(e.amount * 100),
        category: e.category.toLowerCase(),
        note: e.note ?? null,
        source: e.source,
        confirmed: e.source === "manual" || e.source === "voice",
      })
      .returning();
    await this.confirmNoSpend(day);
    return r!;
  }

  async confirmExpense(
    id: number,
    patch: { confirmed?: boolean; category?: string; amount?: number },
  ) {
    const u = await this.user();
    const [r] = await this.db
      .update(expenses)
      .set({
        ...(patch.confirmed !== undefined ? { confirmed: patch.confirmed } : {}),
        ...(patch.category ? { category: patch.category.toLowerCase() } : {}),
        ...(patch.amount !== undefined ? { amountPaise: Math.round(patch.amount * 100) } : {}),
      })
      .where(and(eq(expenses.id, id), eq(expenses.userId, u.id)))
      .returning();
    if (!r) throw new NotFound(`no expense ${id}`);
    return r;
  }

  async deleteExpense(id: number) {
    const u = await this.user();
    const r = await this.db
      .delete(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.userId, u.id)))
      .returning();
    if (!r.length) throw new NotFound(`no expense ${id}`);
  }

  async expenses(
    opts: { from?: string; to?: string; q?: string; sort?: string; category?: string } = {},
  ) {
    const u = await this.user();
    const conds = [eq(expenses.userId, u.id)];
    if (opts.from) conds.push(gte(expenses.day, opts.from));
    if (opts.to) conds.push(lt(expenses.day, addDays(opts.to, 1)));
    if (opts.category) conds.push(eq(expenses.category, opts.category.toLowerCase()));
    const rows = (
      await this.db
        .select()
        .from(expenses)
        .where(and(...conds))
    ).filter((e) => matches([e.category, e.note, e.source], opts.q));
    return sortRows(rows, opts.sort ?? "newest", {
      newest: (r) => -(Date.parse(r.day) + r.createdAt.getTime() / 1e6),
      oldest: (r) => Date.parse(r.day) + r.createdAt.getTime() / 1e6,
      amount: (r) => -r.amountPaise,
      "amount-asc": (r) => r.amountPaise,
      name: (r) => r.note ?? r.category,
      "name-desc": (r) => r.note ?? r.category,
      category: (r) => r.category,
    });
  }

  async setBudget(input: z.input<typeof BudgetInput>) {
    const b = BudgetInput.parse(input);
    const u = await this.user();
    const values = {
      userId: u.id,
      month: b.month,
      kind: b.kind,
      category: b.category.toLowerCase(),
      amountPaise: Math.round(b.amount * 100),
    };
    const [r] = await this.db
      .insert(budgets)
      .values(values)
      .onConflictDoUpdate({
        target: [budgets.userId, budgets.month, budgets.kind, budgets.category],
        set: values,
      })
      .returning();
    return r!;
  }

  /** The month's budget lines; when a month has none, the latest month that has some is used. */
  async budget(month: string) {
    const u = await this.user();
    let rows = await this.db
      .select()
      .from(budgets)
      .where(and(eq(budgets.userId, u.id), eq(budgets.month, month)));
    if (!rows.length) {
      const [last] = await this.db
        .select({ m: budgets.month })
        .from(budgets)
        .where(and(eq(budgets.userId, u.id), lt(budgets.month, month)))
        .orderBy(desc(budgets.month))
        .limit(1);
      if (last)
        rows = await this.db
          .select()
          .from(budgets)
          .where(and(eq(budgets.userId, u.id), eq(budgets.month, last.m)));
    }
    return rows;
  }

  async money(day: string) {
    const month = day.slice(0, 7);
    const lines = await this.budget(month);
    const flex = lines.filter((l) => l.kind === "flex").reduce((s, l) => s + l.amountPaise, 0);
    const monthStart = `${month}-01`;
    const spent = await this.expenses({ from: monthStart, to: day });
    const today = spent.filter((e) => e.day === day).reduce((s, e) => s + e.amountPaise, 0);
    const before = spent.filter((e) => e.day !== day).reduce((s, e) => s + e.amountPaise, 0);
    const byCat = new Map<string, number>();
    for (const e of spent) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amountPaise);
    return {
      month,
      lines,
      income: lines.filter((l) => l.kind === "income").reduce((s, l) => s + l.amountPaise, 0),
      fixed: lines.filter((l) => l.kind === "fixed").reduce((s, l) => s + l.amountPaise, 0),
      saving: lines.filter((l) => l.kind === "saving").reduce((s, l) => s + l.amountPaise, 0),
      flex,
      spentMonth: before + today,
      byCategory: [...byCat].map(([category, paise]) => ({
        category,
        paise,
        budget:
          lines.find((l) => l.kind === "flex" && l.category === category)?.amountPaise ?? null,
      })),
      today:
        flex > 0
          ? allowance({ today: day, flexBudget: flex, spentBeforeToday: before, spentToday: today })
          : null,
    };
  }

  /** Days in a range whose expenses were never logged (the nightly log is required). */
  async unloggedDays(from: string, to: string) {
    const u = await this.user();
    const logged = new Set(
      (
        await this.db
          .select({ day: dayReviews.day })
          .from(dayReviews)
          .where(
            and(
              eq(dayReviews.userId, u.id),
              eq(dayReviews.expensesLogged, true),
              gte(dayReviews.day, from),
            ),
          )
      ).map((r) => r.day),
    );
    // Only days since the user began count.
    const began = dayIn(u.timezone, u.createdAt);
    const out: string[] = [];
    for (let d = from < began ? began : from; d <= to; d = addDays(d, 1))
      if (!logged.has(d)) out.push(d);
    return out;
  }

  // ---------- Saṃvāda ----------

  async say(
    role: "user" | "sarathi" | "system",
    content: string,
    meta: Record<string, unknown> = {},
    mode?: string,
  ) {
    const u = await this.user();
    const [r] = await this.db
      .insert(messages)
      .values({ userId: u.id, role, content, meta, mode: mode ?? null })
      .returning();
    return r!;
  }

  async messages(opts: { limit?: number; before?: number; q?: string } = {}) {
    const u = await this.user();
    const conds = [eq(messages.userId, u.id)];
    if (opts.before) conds.push(lt(messages.id, opts.before));
    const rows = await this.db
      .select()
      .from(messages)
      .where(and(...conds))
      .orderBy(desc(messages.id))
      .limit(opts.q ? 5000 : (opts.limit ?? 50));
    const hit = opts.q
      ? rows.filter((m) => matches([m.content], opts.q)).slice(0, opts.limit ?? 50)
      : rows;
    return hit.reverse();
  }

  // ---------- Sākṣī ----------

  async addEvents(
    list: {
      source: string;
      kind: string;
      at: Date;
      endAt?: Date;
      data?: Record<string, unknown>;
    }[],
  ) {
    if (!list.length) return 0;
    const u = await this.user();
    await this.db.insert(events).values(
      list.map((e) => ({
        userId: u.id,
        source: e.source,
        kind: e.kind,
        at: e.at,
        endAt: e.endAt ?? null,
        data: e.data ?? {},
      })),
    );
    return list.length;
  }

  /**
   * Events, newest first by default. `q` searches the event's data as text
   * (case-insensitive, every word, any order); `sort` is newest or oldest.
   */
  async events(
    opts: {
      source?: string;
      kind?: string;
      from?: Date;
      to?: Date;
      limit?: number;
      q?: string;
      sort?: string;
    } = {},
  ) {
    const u = await this.user();
    const conds = [eq(events.userId, u.id)];
    if (opts.source) conds.push(eq(events.source, opts.source));
    if (opts.kind) conds.push(eq(events.kind, opts.kind));
    if (opts.from) conds.push(gte(events.at, opts.from));
    if (opts.to) conds.push(lt(events.at, opts.to));
    for (const w of (opts.q ?? "").split(/\s+/).filter(Boolean)) {
      const like = `%${w.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(sql`(${events.data}::text ilike ${like} or ${events.kind} ilike ${like})`);
    }
    const old = opts.sort === "oldest";
    return this.db
      .select()
      .from(events)
      .where(and(...conds))
      .orderBy(old ? asc(events.at) : desc(events.at), old ? asc(events.id) : desc(events.id))
      .limit(Math.min(opts.limit ?? 200, 5000));
  }

  /**
   * The day's totals per watcher, in the user's timezone: music minutes and
   * top artists, agent prompts per project, screen minutes per app. Sessions
   * that cross midnight count only their part inside the day.
   */
  async sakshiSummary(day: string) {
    const u = await this.user();
    const tz = u.timezone;
    const start = sql`(${day}::date::timestamp at time zone ${tz})`;
    const end = sql`((${day}::date + 1)::timestamp at time zone ${tz})`;
    const inDay = (source: string) =>
      and(
        eq(events.userId, u.id),
        eq(events.source, source),
        gte(events.at, sql`${start} - interval '1 day'`),
        lt(events.at, end),
        sql`coalesce(${events.endAt}, ${events.at}) > ${start}`,
      );
    const mins = sql<number>`coalesce(round(sum(extract(epoch from least(coalesce(${events.endAt}, ${events.at}), ${end}) - greatest(${events.at}, ${start}))) / 60.0, 1), 0)::float`;

    const [music] = await this.db
      .select({ minutes: mins, plays: sql<number>`count(*)::int` })
      .from(events)
      .where(and(inDay("music"), eq(events.kind, "play")));
    const artist = sql<string>`coalesce(nullif(${events.data}->>'artist', ''), 'unknown')`;
    const topArtists = await this.db
      .select({ artist, minutes: mins, plays: sql<number>`count(*)::int` })
      .from(events)
      .where(and(inDay("music"), eq(events.kind, "play")))
      .groupBy(artist)
      .orderBy(sql`2 desc`, sql`1`)
      .limit(5);

    const project = sql<string>`coalesce(${events.data}->>'project', 'unknown')`;
    const agentRows = await this.db
      .select({
        project,
        prompts: sql<number>`(count(*) filter (where ${events.kind} = 'user'))::int`,
        replies: sql<number>`(count(*) filter (where ${events.kind} = 'assistant'))::int`,
      })
      .from(events)
      .where(and(inDay("agent"), gte(events.at, start)))
      .groupBy(project)
      .orderBy(sql`2 desc`, sql`1`);

    const app = sql<string>`coalesce(${events.data}->>'app', 'unknown')`;
    const apps = await this.db
      .select({ app, minutes: mins, sessions: sql<number>`count(*)::int` })
      .from(events)
      .where(and(inDay("screen"), eq(events.kind, "focus")))
      .groupBy(app)
      .orderBy(sql`2 desc`, sql`1`);

    return {
      day,
      timezone: tz,
      music: {
        minutes: music?.minutes ?? 0,
        plays: music?.plays ?? 0,
        topArtists,
      },
      agent: {
        prompts: agentRows.reduce((s, r) => s + r.prompts, 0),
        replies: agentRows.reduce((s, r) => s + r.replies, 0),
        projects: agentRows,
      },
      screen: {
        minutes: Math.round(apps.reduce((s, a) => s + a.minutes, 0) * 10) / 10,
        apps,
      },
    };
  }

  /** Per source: how many events, the last one, and how many in the last 24 h. */
  async sakshiSources() {
    const u = await this.user();
    const since = new Date(this.now().getTime() - 24 * 3600_000);
    return this.db
      .select({
        source: events.source,
        total: sql<number>`count(*)::int`,
        lastAt: sql<Date | string | null>`max(${events.at})`,
        last24h: sql<number>`(count(*) filter (where ${events.at} >= ${since.toISOString()}::timestamptz))::int`,
      })
      .from(events)
      .where(eq(events.userId, u.id))
      .groupBy(events.source)
      .orderBy(asc(events.source));
  }

  // ---------- deviations ----------

  async deviations(opts: { open?: boolean; limit?: number } = {}) {
    const u = await this.user();
    const conds = [eq(deviations.userId, u.id)];
    if (opts.open) conds.push(isNull(deviations.answer));
    return this.db
      .select()
      .from(deviations)
      .where(and(...conds))
      .orderBy(desc(deviations.id))
      .limit(opts.limit ?? 50);
  }

  async answerDeviation(id: number, answer: string) {
    const u = await this.user();
    const [r] = await this.db
      .update(deviations)
      .set({ answer })
      .where(and(eq(deviations.id, id), eq(deviations.userId, u.id)))
      .returning();
    if (!r) throw new NotFound(`no deviation ${id}`);
    return r;
  }

  async markAsked(ids: number[]) {
    if (ids.length)
      await this.db
        .update(deviations)
        .set({ askedAt: this.now() })
        .where(inArray(deviations.id, ids));
  }

  // ---------- verses ----------

  async verse(id: string): Promise<VerseView | null> {
    const [v] = await this.db.select().from(verses).where(eq(verses.id, id));
    return v
      ? {
          id: v.id,
          sanskrit: v.sanskrit,
          transliteration: v.transliteration,
          translation: v.translation,
          translator: v.translator,
          source: v.source,
        }
      : null;
  }

  async searchVerses(q: string, limit = 10) {
    const rows = await this.db.select().from(verses);
    return sortBy(
      rows.filter((v) => matches([v.id, v.translation, v.transliteration, v.themes.join(" ")], q)),
      (v) => v.chapter * 1000 + v.verse,
    ).slice(0, limit);
  }

  /** The day's verse: from the themed set, the same all day, moving on each day. */
  async verseOfDay(day: string): Promise<VerseView | null> {
    // Verses that warn (anger, greed) are for the right moment in Saṃvāda, not a morning greeting.
    const themed = await this.db
      .select({ id: verses.id })
      .from(verses)
      .where(
        sql`cardinality(${verses.themes}) > 0 and not (${verses.themes} && array['anger','greed','craving']::text[])`,
      )
      .orderBy(asc(verses.chapter), asc(verses.verse));
    const pool = themed.length
      ? themed
      : await this.db
          .select({ id: verses.id })
          .from(verses)
          .orderBy(asc(verses.chapter), asc(verses.verse));
    if (!pool.length) return null;
    const n = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
    return this.verse(pool[n % pool.length]!.id);
  }

  async upsertVerses(rows: (typeof verses.$inferInsert)[]) {
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200);
      await this.db
        .insert(verses)
        .values(chunk)
        .onConflictDoUpdate({
          target: verses.id,
          set: {
            sanskrit: sql`excluded.sanskrit`,
            transliteration: sql`excluded.transliteration`,
            translation: sql`excluded.translation`,
            translator: sql`excluded.translator`,
            source: sql`excluded.source`,
          },
        });
    }
    return rows.length;
  }

  async tagVerses(tags: Record<string, string[]>) {
    for (const [id, themes] of Object.entries(tags))
      await this.db.update(verses).set({ themes }).where(eq(verses.id, id));
  }

  // ---------- AI costs ----------

  async logCall(c: Call) {
    await this.db.insert(modelCalls).values({
      job: c.job,
      provider: c.provider,
      model: c.model,
      ms: c.ms,
      ok: c.ok,
      error: c.error ?? null,
      inputTokens: c.inputTokens ?? null,
      outputTokens: c.outputTokens ?? null,
      costUsd: c.costUsd ?? null,
    });
  }

  async spentTodayUsd() {
    const since = new Date(this.now().getTime() - 24 * 3600_000);
    const [r] = await this.db
      .select({ s: sql<number>`coalesce(sum(${modelCalls.costUsd}), 0)::float` })
      .from(modelCalls)
      .where(gte(modelCalls.createdAt, since));
    return r?.s ?? 0;
  }

  async calls(limit = 100) {
    return this.db.select().from(modelCalls).orderBy(desc(modelCalls.id)).limit(limit);
  }

  // ---------- views ----------

  async todayView(day?: string): Promise<TodayView> {
    const u = await this.user();
    const d = day ?? dayIn(u.timezone, this.now());
    const list = await this.day(d);
    const now = timeIn(u.timezone, this.now());
    const pending = list.filter((k) => k.status === "pending");
    const next = pending.find((k) => !k.at || k.at >= now) ?? pending[0] ?? null;
    const total = await this.punyaTotal();
    const t = await this.tallies(addDays(d, -400), d);
    const m = await this.money(d);
    const review = await this.reviewOf(d);
    return {
      day: d,
      addressAs: u.addressAs,
      karma: list,
      next,
      punyaToday: list.filter((k) => k.status === "done").reduce((s, k) => s + k.punya, 0),
      punyaTotal: total,
      level: levelOf(total),
      tapas: tapas(t, d),
      money: m.today
        ? { allowance: m.today.allowance, spent: m.today.spentToday, left: m.today.left }
        : null,
      verse: await this.verseOfDay(d),
      reviewOpen: !review?.closedAt,
    };
  }

  /** Everything known, for the planner and for an agent over MCP. */
  async context(days = 14) {
    const u = await this.user();
    const today = dayIn(u.timezone, this.now());
    const from = addDays(today, -days);
    const recent: {
      day: string;
      karma: {
        id: number;
        area: string;
        title: string;
        at: string | null;
        minutes: number;
        status: string;
      }[];
      feedback: Awaited<ReturnType<Store["feedbackFor"]>>;
      review: Record<string, unknown> | null;
    }[] = [];
    for (let d = from; d <= today; d = addDays(d, 1)) {
      const list = await this.day(d);
      if (!list.length) continue;
      const review = await this.reviewOf(d);
      recent.push({
        day: d,
        karma: list.map((k) => ({
          id: k.id,
          area: k.area,
          title: k.title,
          at: k.at,
          minutes: k.minutes,
          status: k.status,
        })),
        feedback: await this.feedbackFor(d),
        review: review
          ? {
              mood: review.mood,
              energy: review.energy,
              win: review.win,
              struggle: review.struggle,
              note: review.note,
            }
          : null,
      });
    }
    const all = recent.flatMap((r) => r.karma);
    return {
      user: { name: u.name, addressAs: u.addressAs, timezone: u.timezone, settings: u.settings },
      today,
      now: timeIn(u.timezone, this.now()),
      facts: (await this.facts()).map((f) => ({ area: f.area, key: f.key, value: f.value })),
      visions: (await this.visions()).map((v) => ({ horizon: v.horizon, text: v.text })),
      goals: (await this.goals({ status: "active" })).map((g) => ({
        id: g.id,
        area: g.area,
        title: g.title,
        why: g.why,
        metric: g.metric,
        target: g.target,
        due: g.due,
      })),
      plan: await this.currentPlan(),
      recent,
      predictability: predictability(
        all.filter((k) => k.status !== "pending" || recent.at(-1)?.day !== today),
      ),
      deviations: (await this.deviations({ open: true, limit: 20 })).map((d) => ({
        id: d.id,
        day: d.day,
        what: d.what,
      })),
      money: await this.money(today),
      level: levelOf(await this.punyaTotal()),
    };
  }
}

/** Sorts rows by a named key from a table of keys; unknown names fall back to the first. */
function sortRows<T extends { id: number | string }>(
  rows: T[],
  sort: string,
  keys: Record<string, (r: T) => string | number | null | undefined>,
): T[] {
  const key = keys[sort] ?? Object.values(keys)[0]!;
  const dir = sort.endsWith("-desc") ? "desc" : "asc";
  return sortBy(rows, key, dir);
}
