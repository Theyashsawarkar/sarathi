/**
 * Saptāha and Parva: the weekly review (Sunday) and the monthly letter from
 * the ācārya, each kept in `letters` and posted to Saṃvāda; the monthly
 * report card on Sārathi itself; and the patterns found in answered
 * deviations. The model writes the words; the numbers come from the data,
 * and if no model answers, a plain letter is written from the numbers.
 */
import { addDays, isoWeek, matches, predictabilityTrend, sortBy, weekStart } from "@sarathi/core";
import { deviations, karma, letters, modelCalls, patterns, plans, predictions } from "@sarathi/db";
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { prompt } from "../../brain.js";
import type { Ctx } from "../types.js";
import { nights, rhythmState } from "./state.js";

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
const avg = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === "number");
  return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null;
};

/** The numbers of a span of days. */
async function spanData(ctx: Ctx, from: string, to: string) {
  const { store } = ctx;
  const u = await store.user();
  const rows = await store.db
    .select()
    .from(karma)
    .where(and(eq(karma.userId, u.id), gte(karma.day, from), lte(karma.day, to)));
  const live = rows.filter((k) => k.status !== "moved");
  const done = live.filter((k) => k.status === "done");
  const byArea: Record<string, { planned: number; done: number }> = {};
  for (const k of live) {
    const a = byArea[k.area] ?? { planned: 0, done: 0 };
    byArea[k.area] = a;
    a.planned++;
    if (k.status === "done") a.done++;
  }
  const skipped = live.filter((k) => k.status === "skipped").map((k) => k.title);
  const devs = await store.db
    .select()
    .from(deviations)
    .where(and(eq(deviations.userId, u.id), gte(deviations.day, from), lte(deviations.day, to)));
  const preds = await store.db
    .select({ day: predictions.day, score: predictions.score })
    .from(predictions)
    .where(
      and(
        eq(predictions.userId, u.id),
        gte(predictions.day, from),
        lte(predictions.day, to),
        isNotNull(predictions.score),
      ),
    );
  const n = await nights(store, from, to);
  const reviews = await store.reviews({ limit: 400 });
  const inSpan = reviews.filter((r) => r.day >= from && r.day <= to);
  return {
    from,
    to,
    planned: live.length,
    done: done.length,
    completion: pct(done.length, live.length),
    punya: done.reduce((s, k) => s + k.punya, 0),
    byArea,
    oftenSkipped: [...new Set(skipped)].slice(0, 6),
    deviations: devs.length,
    answered: devs.filter((d) => d.answer).length,
    predictability: preds.length
      ? Math.round((preds.reduce((s, p) => s + (p.score ?? 0), 0) / preds.length) * 100)
      : null,
    mood: avg(inSpan.map((r) => r.mood)),
    energy: avg(inSpan.map((r) => r.energy)),
    sleep: avg(n.map((x) => x.sleep)),
    lateScreenNights: n.filter((x) => (x.lateScreen ?? 0) >= 45).length,
    wins: inSpan
      .map((r) => r.win)
      .filter(Boolean)
      .slice(0, 7),
    struggles: inSpan
      .map((r) => r.struggle)
      .filter(Boolean)
      .slice(0, 7),
  };
}

const LetterOut = z.object({
  body: z.string().min(1),
  change: z.string().optional().nullable(),
  verse: z.string().optional().nullable(),
});

async function save(
  ctx: Ctx,
  kind: "weekly" | "monthly" | "report",
  period: string,
  mode: string,
  body: string,
  data: Record<string, unknown>,
) {
  const u = await ctx.store.user();
  const values = { userId: u.id, kind, period, mode, body, data };
  const [row] = await ctx.store.db
    .insert(letters)
    .values(values)
    .onConflictDoUpdate({
      target: [letters.userId, letters.kind, letters.period],
      set: { mode, body, data },
    })
    .returning();
  return row!;
}

async function write(
  ctx: Ctx,
  job: string,
  promptName: string,
  data: Record<string, unknown>,
): Promise<z.infer<typeof LetterOut> | null> {
  try {
    const u = await ctx.store.user();
    const { value } = await ctx.models.json(job, {
      messages: [
        { role: "system", content: prompt(promptName, { addressAs: u.addressAs }) },
        { role: "user", content: JSON.stringify(data) },
      ],
      temperature: 0.6,
    });
    return LetterOut.parse(value);
  } catch (e) {
    ctx.log(
      `${job}: the model didn't write it (${e instanceof Error ? e.message.split("\n")[0] : String(e)}); writing it from the numbers`,
    );
    return null;
  }
}

/** The Sunday review of the week holding `day` (default: today's week). */
export async function weeklyReview(ctx: Ctx, day?: string) {
  const today = day ?? (await ctx.store.today());
  const from = weekStart(today);
  const to = addDays(from, 6);
  const period = isoWeek(from);
  // biome-ignore lint/complexity/useMathMinMax: days are strings
  const data = await spanData(ctx, from, to < today ? to : today);
  const st = await rhythmState(ctx.store, addDays(to, 1));
  const pats = await patternList(ctx, { limit: 5 });
  const lighter = data.completion != null && data.planned >= 5 && data.completion < 60;
  const facts = {
    ...data,
    lighter,
    burnout: st.burnout.signs,
    lifeMode: st.lifeMode.mode,
    observeFirst: st.observe.on,
    patterns: pats.map((p) => p.text),
  };
  const out = await write(ctx, "review", "review", facts);
  const body =
    out?.body ??
    [
      `Saptāha ${period}: ${data.done} of ${data.planned} karma done${data.completion != null ? ` (${data.completion}%)` : ""}, ${data.punya} puṇya.`,
      data.oftenSkipped.length ? `What slipped: ${data.oftenSkipped.join(", ")}.` : "",
      lighter ? "Next week will be lighter: a plan you can keep beats one you can't." : "",
      data.predictability != null ? `I predicted the week ${data.predictability}% right.` : "",
    ]
      .filter(Boolean)
      .join(" ");
  const change = out?.change ?? (lighter ? "A lighter plan next week." : null);
  const row = await save(ctx, "weekly", period, "guru", body, { ...facts, change });
  await ctx.store.say(
    "sarathi",
    change ? `${body}\n\nOne change for next week: ${change}` : body,
    { letter: row.id, kind: "weekly", period },
    "guru",
  );
  ctx.notify("Saptāha: the week's review", body.slice(0, 160));
  return row;
}

/** The month as YYYY-MM before a day's month. */
export const prevMonth = (day: string) => addDays(`${day.slice(0, 7)}-01`, -1).slice(0, 7);
const monthEnd = (m: string) => addDays(`${addDays(`${m}-28`, 4).slice(0, 7)}-01`, -1);

/** The monthly letter from the ācārya (Parva), for a month (default: last month). */
export async function monthlyLetter(ctx: Ctx, month?: string) {
  const m = month ?? prevMonth(await ctx.store.today());
  const data = await spanData(ctx, `${m}-01`, monthEnd(m));
  const pats = await patternList(ctx, { limit: 8 });
  const plan = await ctx.store.currentPlan();
  const goals = (await ctx.store.goals({ status: "active" })).map((g) => g.title);
  const facts = {
    month: m,
    ...data,
    patterns: pats.map((p) => p.text),
    plan: plan?.summary ?? null,
    goals,
  };
  const out = await write(ctx, "letter", "letter", facts);
  const verse = out?.verse && (await ctx.store.verse(out.verse)) ? out.verse : null;
  const body =
    out?.body ??
    `Parva ${m}. ${data.done} of ${data.planned} karma done${data.completion != null ? ` (${data.completion}%)` : ""}. ${data.answered} of ${data.deviations} deviations talked through. The month is over; the field is still yours.`;
  const row = await save(ctx, "monthly", m, "acharya", body, { ...facts, verse });
  await ctx.store.say(
    "sarathi",
    body,
    { letter: row.id, kind: "monthly", period: m, ...(verse ? { verse } : {}) },
    "acharya",
  );
  ctx.notify("Parva: a letter for the month", body.slice(0, 160));
  return row;
}

/** Sārathi's own report card for a month: its predictions, how often its plans were followed, its cost. */
export async function reportCard(ctx: Ctx, month?: string) {
  const { store } = ctx;
  const u = await store.user();
  const m = month ?? prevMonth(await store.today());
  const from = `${m}-01`;
  const to = monthEnd(m);
  const data = await spanData(ctx, from, to);
  const preds = await store.db
    .select({ day: predictions.day, score: predictions.score })
    .from(predictions)
    .where(and(eq(predictions.userId, u.id), gte(predictions.day, from), lte(predictions.day, to)));
  const weeks = predictabilityTrend(preds);
  const [cost] = await store.db
    .select({
      usd: sql<number>`coalesce(sum(${modelCalls.costUsd}), 0)::float`,
      calls: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where not ${modelCalls.ok}))::int`,
    })
    .from(modelCalls)
    .where(
      and(
        gte(modelCalls.createdAt, new Date(`${from}T00:00:00Z`)),
        lt(modelCalls.createdAt, new Date(`${addDays(to, 1)}T00:00:00Z`)),
      ),
    );
  const [pv] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(plans)
    .where(
      and(
        eq(plans.userId, u.id),
        gte(plans.createdAt, new Date(`${from}T00:00:00Z`)),
        lt(plans.createdAt, new Date(`${addDays(to, 1)}T00:00:00Z`)),
      ),
    );
  const card = {
    month: m,
    predictability: data.predictability,
    weeks,
    followed: data.completion,
    planVersions: pv?.n ?? 0,
    deviations: data.deviations,
    answered: data.answered,
    costUsd: Math.round((cost?.usd ?? 0) * 100) / 100,
    modelCalls: cost?.calls ?? 0,
    failedCalls: cost?.failed ?? 0,
  };
  const grade = (x: number | null) =>
    x == null ? "–" : x >= 85 ? "A" : x >= 70 ? "B" : x >= 55 ? "C" : x >= 40 ? "D" : "E";
  const body = [
    `Sārathi's report card, ${m}.`,
    `Predicting you: ${card.predictability ?? "–"}% (${grade(card.predictability)}).`,
    `Plans followed: ${card.followed ?? "–"}% (${grade(card.followed)}), over ${card.planVersions} plan versions.`,
    `Deviations: ${card.deviations}, ${card.answered} talked through.`,
    `Cost: $${card.costUsd.toFixed(2)} over ${card.modelCalls} model calls${card.failedCalls ? ` (${card.failedCalls} failed)` : ""}.`,
  ].join(" ");
  return save(ctx, "report", m, "guru", body, {
    ...card,
    grades: { predictability: grade(card.predictability), followed: grade(card.followed) },
  });
}

export async function letterList(
  ctx: Ctx,
  o: { kind?: string; q?: string; sort?: string; limit?: number } = {},
) {
  const u = await ctx.store.user();
  const conds = [eq(letters.userId, u.id)];
  if (o.kind) conds.push(eq(letters.kind, o.kind));
  const rows = (
    await ctx.store.db
      .select()
      .from(letters)
      .where(and(...conds))
  ).filter((l) => matches([l.kind, l.period, l.body], o.q));
  const title = (l: (typeof rows)[number]) => `${l.kind} ${l.period}`;
  const s = o.sort ?? "newest";
  const sorted =
    s === "oldest"
      ? sortBy(rows, (l) => l.createdAt.getTime())
      : s === "name"
        ? sortBy(rows, title)
        : s === "name-desc"
          ? sortBy(rows, title, "desc")
          : s === "period"
            ? sortBy(rows, (l) => l.period, "desc")
            : sortBy(rows, (l) => l.createdAt.getTime(), "desc");
  return sorted.slice(0, o.limit ?? 200);
}

// ───────────────────────── patterns ─────────────────────────

const PatternsOut = z.object({
  patterns: z
    .array(
      z.object({
        area: z.string().nullable().optional(),
        text: z.string().min(1),
        confidence: z.number().min(0).max(1).catch(0.5),
        evidence: z.array(z.number().int()).catch([]),
        replaces: z.number().int().nullable().optional(),
      }),
    )
    .catch([]),
  drop: z.array(z.number().int()).catch([]).default([]),
});

/** Asks the model for patterns in the answered deviations; new ones in, replaced and dropped ones superseded. */
export async function extractPatterns(ctx: Ctx) {
  const { store } = ctx;
  const u = await store.user();
  const today = await store.today();
  const answered = await store.db
    .select()
    .from(deviations)
    .where(
      and(
        eq(deviations.userId, u.id),
        isNotNull(deviations.answer),
        gte(deviations.day, addDays(today, -90)),
      ),
    )
    .orderBy(asc(deviations.day));
  if (answered.length < 2)
    return { added: 0, dropped: 0, note: "not enough answered deviations yet" };
  const current = await patternList(ctx, {});
  const { value } = await ctx.models.json("patterns", {
    messages: [
      { role: "system", content: prompt("patterns") },
      {
        role: "user",
        content: JSON.stringify({
          deviations: answered.map((d) => ({
            id: d.id,
            day: d.day,
            what: d.what,
            answer: d.answer,
          })),
          current: current.map((p) => ({
            id: p.id,
            area: p.area,
            text: p.text,
            confidence: p.confidence,
          })),
        }),
      },
    ],
    temperature: 0.3,
  });
  const out = PatternsOut.parse(value);
  const ids = new Set(current.map((p) => p.id));
  const known = new Set(answered.map((d) => d.id));
  const gone = [...out.drop, ...out.patterns.map((p) => p.replaces ?? -1)].filter((id) =>
    ids.has(id),
  );
  let added = 0;
  await store.db.transaction(async (tx) => {
    for (const id of gone)
      await tx.update(patterns).set({ supersededAt: store.now() }).where(eq(patterns.id, id));
    for (const p of out.patterns) {
      const evidence = p.evidence.filter((id) => known.has(id));
      if (!evidence.length) continue; // every pattern stands on real deviations
      await tx.insert(patterns).values({
        userId: u.id,
        area: p.area ?? null,
        text: p.text,
        evidence,
        confidence: p.confidence,
      });
      added++;
    }
  });
  return { added, dropped: gone.length };
}

export async function patternList(
  ctx: Ctx,
  o: { q?: string; sort?: string; limit?: number; all?: boolean },
) {
  const u = await ctx.store.user();
  const conds = [eq(patterns.userId, u.id)];
  if (!o.all) conds.push(isNull(patterns.supersededAt));
  const rows = (
    await ctx.store.db
      .select()
      .from(patterns)
      .where(and(...conds))
      .orderBy(desc(patterns.id))
  ).filter((p) => matches([p.text, p.area], o.q));
  const s = o.sort ?? "confidence";
  const sorted =
    s === "newest"
      ? sortBy(rows, (p) => p.createdAt.getTime(), "desc")
      : s === "oldest"
        ? sortBy(rows, (p) => p.createdAt.getTime())
        : s === "name"
          ? sortBy(rows, (p) => p.text)
          : s === "name-desc"
            ? sortBy(rows, (p) => p.text, "desc")
            : sortBy(rows, (p) => -p.confidence);
  return sorted.slice(0, o.limit ?? 200);
}
