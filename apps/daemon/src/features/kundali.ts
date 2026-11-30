/**
 * The Kuṇḍalī: the 12-house life chart, rebuilt weekly (Sunday 22:00).
 *
 * Scores come from the data where it can say (core/kundali: karma per
 * area, routine, reviews, money, sleep, late screens, reading, skills,
 * agent hours, recovery after slips, people reached); the model reads
 * everything learnt (facts, goals, patterns, talks, digests) to place the
 * user's strengths and patterns in their houses, score the houses the data
 * can't (partner, dharma…) and write the report: personality, values,
 * triggers, best hours, the people map, risks. Every version is kept.
 *
 * Also here: memory search over messages and facts (kundali/memory.ts).
 */
import {
  addDays,
  bestHours,
  HOUSES,
  type House,
  houseBasis,
  houseScores,
  type ModelHouse,
  mergeHouses,
  type Signals,
  type Tally,
} from "@sarathi/core";
import {
  dayReviews,
  deviations,
  events,
  karma,
  karmaFeedback,
  kundali as kundaliT,
  metrics,
  patterns,
  skills,
} from "@sarathi/db";
import { and, avg, desc, eq, gte, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { pace } from "./books.js";
import { dayStart } from "./career/days.js";
import { digests } from "./career.js";
import { memorySearch } from "./kundali/memory.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

export const WINDOW_DAYS = 28;

export interface Report {
  personality: string;
  values: string;
  triggers: string;
  bestHours: string;
  people: string;
  risks: string;
}
const SECTIONS: [keyof Report, string][] = [
  ["personality", "Personality"],
  ["values", "Values"],
  ["triggers", "Triggers"],
  ["bestHours", "Best hours"],
  ["people", "People"],
  ["risks", "Risks"],
];

/** The report is kept as Markdown, one `## ` section each. */
export function reportToMarkdown(r: Partial<Report>): string {
  return SECTIONS.filter(([k]) => r[k]?.trim())
    .map(([k, h]) => `## ${h}\n${r[k]!.trim()}`)
    .join("\n\n");
}

/** What the data says over the last four weeks. */
export async function gatherSignals(
  ctx: Ctx,
): Promise<{ signals: Signals; hours: ReturnType<typeof bestHours> }> {
  const { store } = ctx;
  const u = await store.user();
  const today = await store.today();
  const from = addDays(today, -WINDOW_DAYS);
  const rows = await store.db
    .select({
      id: karma.id,
      day: karma.day,
      area: karma.area,
      kind: karma.kind,
      status: karma.status,
      at: karma.at,
    })
    .from(karma)
    .where(and(eq(karma.userId, u.id), gte(karma.day, from), lt(karma.day, today)));
  const areas: Record<string, Tally> = {};
  const nitya: Tally = { done: 0, planned: 0 };
  const byDay = new Map<string, Tally & { skipped: number }>();
  for (const k of rows) {
    if (k.status === "moved") continue;
    let t = areas[k.area];
    if (!t) {
      t = { done: 0, planned: 0 };
      areas[k.area] = t;
    }
    t.planned++;
    const d = byDay.get(k.day) ?? { done: 0, planned: 0, skipped: 0 };
    d.planned++;
    if (k.status === "done") {
      t.done++;
      d.done++;
    }
    if (k.status === "skipped") d.skipped++;
    byDay.set(k.day, d);
    if (k.kind === "nitya") {
      nitya.planned++;
      if (k.status === "done") nitya.done++;
    }
  }
  // Recovery: after a day with a skip, was the next day mostly done?
  let slips = 0;
  let recovered = 0;
  for (const [day, d] of byDay) {
    if (!d.skipped) continue;
    const next = byDay.get(addDays(day, 1));
    if (!next?.planned) continue;
    slips++;
    if (next.done / next.planned >= 0.6) recovered++;
  }
  const [rev] = await store.db
    .select({ mood: avg(dayReviews.mood), energy: avg(dayReviews.energy) })
    .from(dayReviews)
    .where(and(eq(dayReviews.userId, u.id), gte(dayReviews.day, from)));
  const [eff] = await store.db
    .select({ effort: avg(karmaFeedback.effort) })
    .from(karmaFeedback)
    .innerJoin(karma, eq(karmaFeedback.karmaId, karma.id))
    .where(and(eq(karma.userId, u.id), gte(karma.day, from)));
  const num = (v: unknown) => (v == null ? null : Number(v));

  const money = await store.money(today).catch(() => null);
  const unlogged = await store.unloggedDays(from, addDays(today, -1)).catch(() => null);
  const began = u.createdAt.toISOString().slice(0, 10);
  const loggable = Math.max(
    1,
    Math.min(WINDOW_DAYS, Math.round((Date.parse(today) - Date.parse(began)) / 86_400_000)),
  );

  const start = dayStart(u.timezone, from);
  const [sleep] = await store.db
    .select({ v: avg(metrics.value) })
    .from(metrics)
    .where(and(eq(metrics.userId, u.id), eq(metrics.kind, "sleep"), gte(metrics.at, start)));
  let sleepHours = num(sleep?.v);
  if (sleepHours != null && sleepHours > 24) sleepHours = sleepHours / 60; // minutes

  const local = sql`(${events.at} at time zone ${u.timezone})::time`;
  const [late] = await store.db
    .select({
      min: sql<number>`coalesce(sum(extract(epoch from coalesce(${events.endAt}, ${events.at}) - ${events.at})) / 60, 0)::float`,
      n: sql<number>`count(*)::int`,
    })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "screen"),
        eq(events.kind, "focus"),
        gte(events.at, start),
        sql`(${local} >= '23:30' or ${local} < '04:00')`,
      ),
    );
  const [anyScreen] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.userId, u.id), eq(events.source, "screen"), gte(events.at, start)));
  const [people] = await store.db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "narada"),
        sql`${events.kind} in ('mail_sent','chat_sent','whatsapp_sent','message_sent')`,
        gte(events.at, start),
      ),
    );
  const sk = await store.db
    .select({ f: skills.freshness })
    .from(skills)
    .where(eq(skills.userId, u.id));
  const dg = await digests(ctx, WINDOW_DAYS);
  const reading = await pace(ctx).catch(() => null);
  const view = await store.todayView(today).catch(() => null);

  const signals: Signals = {
    areas,
    nitya,
    mood: num(rev?.mood),
    energy: num(rev?.energy),
    effort: num(eff?.effort),
    ...(view ? { tapas: view.tapas } : {}),
    spentOfBudget: money && money.flex > 0 ? money.spentMonth / money.flex : null,
    savingRate: money && money.income > 0 ? money.saving / money.income : null,
    expensesLogged: unlogged ? Math.max(0, 1 - unlogged.length / loggable) : null,
    sleepHours,
    lateScreenMinutes: anyScreen?.n ? (late?.min ?? 0) / WINDOW_DAYS : null,
    pagesPerDay: reading && Object.keys(reading.perDay).length ? reading.pace : null,
    skillsFresh: sk.filter((s) => s.f === "fresh").length,
    skillsStale: sk.filter((s) => s.f !== "fresh").length,
    agentHoursWeek: dg.length
      ? Math.round(
          (dg.reduce((s, d) => s + d.projects.reduce((a, p) => a + p.hours, 0), 0) / WINDOW_DAYS) *
            7 *
            10,
        ) / 10
      : null,
    recovery: slips >= 2 ? recovered / slips : null,
    peopleContactsWeek: people?.n ? (people.n / WINDOW_DAYS) * 7 : null,
  };
  return { signals, hours: bestHours(rows) };
}

const ModelOut = z.object({
  houses: z
    .array(
      z.object({
        house: z.coerce.number().int().min(1).max(12),
        score: z.coerce.number().nullish(),
        facts: z.array(z.string()).catch([]),
        placements: z.array(z.object({ text: z.string(), kind: z.string() })).catch([]),
      }),
    )
    .catch([]),
  report: z
    .object({
      personality: z.string().catch(""),
      values: z.string().catch(""),
      triggers: z.string().catch(""),
      bestHours: z.string().catch(""),
      people: z.string().catch(""),
      risks: z.string().catch(""),
    })
    .partial()
    .catch({}),
});

export type KundaliRow = typeof kundaliT.$inferSelect;

export async function latest(ctx: Ctx, before?: number): Promise<KundaliRow | null> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(kundaliT)
    .where(and(eq(kundaliT.userId, u.id), ...(before ? [lt(kundaliT.id, before)] : [])))
    .orderBy(desc(kundaliT.id))
    .limit(1);
  return r ?? null;
}

export async function versions(ctx: Ctx) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db
    .select()
    .from(kundaliT)
    .where(eq(kundaliT.userId, u.id))
    .orderBy(desc(kundaliT.id))
    .limit(200);
  return rows.map((r) => {
    const hs = r.houses as House[];
    return {
      id: r.id,
      createdAt: r.createdAt,
      average: hs.length ? Math.round(hs.reduce((s, h) => s + h.score, 0) / hs.length) : null,
    };
  });
}

export async function byId(ctx: Ctx, id: number): Promise<KundaliRow | null> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(kundaliT)
    .where(and(eq(kundaliT.id, id), eq(kundaliT.userId, u.id)));
  return r ?? null;
}

let building: Promise<KundaliRow> | null = null;

/** Builds a new version (one at a time). */
export function rebuild(ctx: Ctx): Promise<KundaliRow> {
  building ??= build(ctx).finally(() => {
    building = null;
  });
  return building;
}

async function build(ctx: Ctx): Promise<KundaliRow> {
  const { store } = ctx;
  const u = await store.user();
  const { signals, hours } = await gatherSignals(ctx);
  const measured = houseScores(signals);
  const basis = houseBasis(signals);
  const prev = await latest(ctx);
  const prevHouses = (prev?.houses ?? []) as House[];
  const facts = (await store.facts()).map((f) => `${f.area}/${f.key}: ${f.value}`);
  const ctxAll = await store.context(WINDOW_DAYS);
  const pats = await store.db
    .select()
    .from(patterns)
    .where(and(eq(patterns.userId, u.id), isNull(patterns.supersededAt)))
    .limit(40);
  const devs = await store.db
    .select()
    .from(deviations)
    .where(eq(deviations.userId, u.id))
    .orderBy(desc(deviations.id))
    .limit(30);
  const talk = (await store.messages({ limit: 120 }))
    .filter((m) => m.role === "user")
    .map((m) => m.content.replace(/\s+/g, " ").slice(0, 240));
  const dg = (await digests(ctx, WINDOW_DAYS)).map((d) => ({
    day: d.day,
    summary: d.summary,
    mood: d.mood,
    stuck: d.projects.flatMap((p) => p.stuck),
  }));
  const sk = await store.db
    .select({ name: skills.name, level: skills.level, freshness: skills.freshness })
    .from(skills)
    .where(eq(skills.userId, u.id))
    .orderBy(desc(skills.level))
    .limit(20);

  const { value } = await ctx.models.json("kundali", {
    messages: [
      {
        role: "system",
        content: [
          "You fill a person's Jīvana Kuṇḍalī: the North Indian 12-house chart, read from their own life data, never from planets or astrology.",
          `The houses: ${HOUSES.map((h) => `${h.n} ${h.name} (${h.domain})`).join("; ")}.`,
          "For EVERY house give: score 0–100 (your reading; for houses with a measured score, read it as a check, the data wins), up to 4 short facts behind it (concrete, from the data), and placements: the person's strengths and patterns that sit in that house, 1–3 words each, kind strong | weak | pattern (e.g. discipline strong in 10, weak in 6).",
          "Then the report, plain and kind but honest, in second person, each a short paragraph: personality (from how they talk and write), values, triggers (what knocks them off), bestHours (use the measured best hours), people (who matters, how often they reach out), risks (what could go wrong next).",
          "Never quote or paraphrase scripture. Never invent facts: say less when the data is thin.",
          'Answer {"houses":[{"house","score","facts":[],"placements":[{"text","kind"}]}],"report":{"personality","values","triggers","bestHours","people","risks"}}.',
        ].join("\n"),
      },
      {
        role: "user",
        content: JSON.stringify({
          today: ctxAll.today,
          measured: Object.fromEntries(
            HOUSES.map((h) => [
              h.n,
              {
                score: measured[h.n],
                from: (basis[h.n] ?? []).map((b) => `${b.label} ${Math.round(b.value * 100)}%`),
              },
            ]),
          ),
          signals,
          bestHours: hours
            .slice(0, 5)
            .map(
              (h) =>
                `${String(h.hour).padStart(2, "0")}:00 ${Math.round(h.rate * 100)}% of ${h.planned}`,
            ),
          facts,
          visions: ctxAll.visions,
          goals: ctxAll.goals,
          patterns: pats.map((p) => p.text),
          deviations: devs.map((d) => ({ day: d.day, what: d.what, why: d.answer })),
          theirWords: talk,
          agentWork: dg,
          skills: sk,
          lastVersion: prevHouses.map((h) => ({
            house: h.house,
            score: h.score,
            placements: h.placements.map((p) => p.text),
          })),
        }).slice(0, 120_000),
      },
    ],
    temperature: 0.4,
  });
  const out = ModelOut.parse(value);
  const houses = mergeHouses(signals, out.houses as ModelHouse[], prev ? prevHouses : null);
  const report = reportToMarkdown(out.report);
  const [row] = await store.db
    .insert(kundaliT)
    .values({ userId: u.id, houses, report: report || "Not enough known yet for a report." })
    .returning();
  ctx.log(
    `kuṇḍalī v${row!.id}: average ${Math.round(houses.reduce((s, h) => s + h.score, 0) / 12)}`,
  );
  return row!;
}

/** For the prompts: the strongest and weakest houses of the latest version. */
function summary(r: KundaliRow): string {
  const hs = [...(r.houses as House[])].sort((a, b) => b.score - a.score);
  const name = (h: House) =>
    `${h.house} ${HOUSES[h.house - 1]?.domain.split(",")[0]} ${h.score}${h.trend === "up" ? "↑" : h.trend === "down" ? "↓" : ""}`;
  return `Kuṇḍalī (${r.createdAt.toISOString().slice(0, 10)}): strongest ${hs.slice(0, 3).map(name).join(", ")}; weakest ${hs.slice(-3).reverse().map(name).join(", ")}.`;
}

export const kundali: Feature = {
  name: "kundali",
  jobs: [{ name: "weekly", cron: "0 22 * * 0", run: async (ctx) => void (await rebuild(ctx)) }],
  async context(ctx) {
    const r = await latest(ctx);
    return r ? summary(r) : null;
  },
  routes(app, ctx) {
    app.get("/api/kundali", async (c) =>
      c.json({ latest: await latest(ctx), versions: await versions(ctx) }),
    );
    app.get("/api/kundali/:id{[0-9]+}", async (c) => {
      const r = await byId(ctx, Number(c.req.param("id")));
      return r ? c.json(r) : c.json({ error: "no such version" }, 404);
    });
    app.post("/api/kundali/rebuild", async (c) => c.json(await rebuild(ctx)));
    app.get("/api/search", async (c) =>
      c.json(
        await memorySearch(ctx, c.req.query("q") ?? "", Number(c.req.query("limit") ?? 30) || 30),
      ),
    );
  },
  tools(s, ctx) {
    s.registerTool(
      "sarathi_kundali",
      {
        description:
          "The user's Jīvana Kuṇḍalī (life chart from their data): 12 houses with score, trend, facts and placements (strengths/patterns), and the report (personality, values, triggers, best hours, people, risks). Latest version unless an id is given; `versions` lists them.",
        inputSchema: { id: z.number().int().optional(), versions: z.boolean().optional() },
      },
      wrap(async (a: { id?: number; versions?: boolean }) =>
        a.versions ? versions(ctx) : a.id ? byId(ctx, a.id) : latest(ctx),
      ),
    );
    s.registerTool(
      "sarathi_kundali_rebuild",
      {
        description:
          "Rebuild the Kuṇḍalī now (it is rebuilt every Sunday night anyway). Takes a model call.",
      },
      wrap(async () => rebuild(ctx)),
    );
    s.registerTool(
      "sarathi_memory_search",
      {
        description:
          "Full-text search over everything said in Saṃvāda and everything Sārathi learnt (facts): ranked hits with a «highlighted» snippet. Use for 'what did I say about…'.",
        inputSchema: { q: z.string(), limit: z.number().int().min(1).max(200).optional() },
      },
      wrap(async (a: { q: string; limit?: number }) => memorySearch(ctx, a.q, a.limit ?? 30)),
    );
  },
  cli(program, withCtx) {
    program
      .command("kundali")
      .description(
        "The life chart: the 12 houses and the report (`kundali rebuild` makes a new version)",
      )
      .argument("[action]", "rebuild")
      .action(
        withCtx(async (ctx, action?: string) => {
          const r = action === "rebuild" ? await rebuild(ctx) : await latest(ctx);
          if (!r) return console.log("No Kuṇḍalī yet: `sarathi kundali rebuild` makes the first.");
          for (const h of r.houses as House[]) {
            const info = HOUSES[h.house - 1]!;
            const arrow = { up: "↑", down: "↓", flat: "→", new: "·" }[h.trend];
            console.log(
              `${String(h.house).padStart(2)} ${info.name.padEnd(8)} ${String(h.score).padStart(3)} ${arrow}  ${info.domain.padEnd(30)} ${h.placements.map((p) => `${p.kind === "weak" ? "-" : p.kind === "strong" ? "+" : "~"}${p.text}`).join(" ")}`,
            );
          }
          console.log(`\n${r.report}`);
        }),
      );
  },
};
