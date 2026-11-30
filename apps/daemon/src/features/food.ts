/**
 * Anna (food): meals by photo (the vision model estimates, the user
 * corrects) or by words, a calorie and protein target from the body's
 * numbers and goal, the day's totals, and simple Indian meals (mess and
 * tiffin friendly) for the planner. General guidance, not medical advice.
 */
import {
  type Activity,
  addDays,
  type Body,
  type BodyGoal,
  dayTotals,
  estimateFromText,
  NOT_MEDICAL,
  type Sex,
  slotAt,
  suggestMeals,
  targets,
} from "@sarathi/core";
import { meals, metrics } from "@sarathi/db";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { NotFound, timeIn } from "../store.js";
import {
  addPhoto,
  bodyOf,
  fileDataUrl,
  intId,
  listOf,
  listQuery,
  settings,
} from "./style/shared.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day is YYYY-MM-DD");
const Slot = z.enum(["breakfast", "lunch", "snack", "dinner"]);
const DataUrl = z.string().startsWith("data:image/").max(22_000_000);
const uid = async (ctx: Ctx) => (await ctx.store.user()).id;

type MealRow = typeof meals.$inferSelect;
const mealView = (m: MealRow) => ({
  ...m,
  at: m.at.toISOString(),
  createdAt: m.createdAt.toISOString(),
  photoUrl: m.photoId ? `/api/style/photos/${m.photoId}/file` : null,
});

export const BodyInput = z.object({
  sex: z.enum(["male", "female"]).optional(),
  age: z.number().int().min(14).max(100).optional(),
  heightCm: z.number().min(120).max(230).optional(),
  weightKg: z.number().min(30).max(250).optional(),
  goalKg: z.number().min(30).max(250).nullable().optional(),
  activity: z.enum(["sedentary", "light", "moderate", "active", "very"]).optional(),
  goal: z.enum(["lose", "keep", "gain"]).optional(),
  diet: z.enum(["veg", "egg", "nonveg"]).optional(),
});
type BodyIn = z.infer<typeof BodyInput>;

/** The body's numbers: settings.body, with the newest weight from metrics. */
export async function bodyOfUser(ctx: Ctx): Promise<BodyIn> {
  const s = ((await settings(ctx)).body ?? {}) as BodyIn;
  const [w] = await ctx.store.db
    .select()
    .from(metrics)
    .where(and(eq(metrics.userId, await uid(ctx)), eq(metrics.kind, "weight")))
    .orderBy(desc(metrics.at))
    .limit(1);
  return { ...s, ...(w ? { weightKg: w.value } : {}) };
}

export async function saveBody(ctx: Ctx, input: z.input<typeof BodyInput>) {
  const b = BodyInput.parse(input);
  const cur = ((await settings(ctx)).body ?? {}) as BodyIn;
  await ctx.store.updateUser({ settings: { body: { ...cur, ...b } } });
  if (b.weightKg)
    await ctx.store.db
      .insert(metrics)
      .values({
        userId: await uid(ctx),
        kind: "weight",
        at: ctx.store.now(),
        value: b.weightKg,
        unit: "kg",
        source: "manual",
      })
      .onConflictDoUpdate({
        target: [metrics.userId, metrics.kind, metrics.at, metrics.source],
        set: { value: b.weightKg },
      });
  return targetsFor(ctx);
}

/** The day's targets, or what's still needed to work them out. */
export async function targetsFor(ctx: Ctx) {
  const b = await bodyOfUser(ctx);
  const missing = (["sex", "age", "heightCm", "weightKg"] as const).filter((k) => b[k] == null);
  if (missing.length) return { body: b, target: null, missing, note: NOT_MEDICAL };
  const t = targets({
    sex: b.sex as Sex,
    age: b.age!,
    heightCm: b.heightCm!,
    weightKg: b.weightKg!,
    activity: (b.activity ?? "light") as Activity,
    goal: (b.goal ?? "keep") as BodyGoal,
  } satisfies Body);
  return { body: b, target: t, missing: [] as string[], note: NOT_MEDICAL };
}

const MEAL_PROMPT = `You estimate a meal for a food log (Indian home, mess and tiffin food is common). From the photo and/or words, answer with one JSON object:
{"text":"what it is, short (e.g. 3 roti, dal, aloo sabzi, curd)","kcal":number,"proteinG":number,"confidence":"low|medium|high"}
Use usual Indian serving sizes (katori, roti); round kcal to 10. If unsure, give your best middle estimate.`;

/** Logs a meal: a photo (estimated, to be confirmed), or words (estimated unless the numbers are given). */
export async function logMeal(
  ctx: Ctx,
  input: {
    text?: string | undefined;
    dataUrl?: string | undefined;
    path?: string | undefined;
    slot?: z.infer<typeof Slot> | undefined;
    day?: string | undefined;
    kcal?: number | undefined;
    proteinG?: number | undefined;
    source?: string | undefined;
  },
) {
  const u = await ctx.store.user();
  const day = input.day ?? (await ctx.store.today());
  const slot = input.slot ?? slotAt(timeIn(u.timezone, ctx.store.now()));
  let text = input.text?.trim() || null;
  let kcal = input.kcal ?? null;
  let proteinG = input.proteinG ?? null;
  let photoId: number | null = null;
  let source = input.source ?? "typed";
  let confirmed = kcal != null;
  if (input.dataUrl || input.path) {
    const p = await addPhoto(ctx, {
      kind: "meal",
      ...(input.dataUrl ? { dataUrl: input.dataUrl } : {}),
      ...(input.path ? { path: input.path } : {}),
    });
    photoId = p.id;
    source = "photo";
    const { value } = await ctx.models.json<Record<string, unknown>>("vision", {
      messages: [
        { role: "system", content: MEAL_PROMPT },
        {
          role: "user",
          content: [
            ...(text ? [{ type: "text" as const, text: `They say: ${text}` }] : []),
            { type: "image" as const, url: fileDataUrl(p.path) },
          ],
        },
      ],
      temperature: 0.2,
    });
    text = text ?? (typeof value.text === "string" ? value.text.slice(0, 200) : "a meal");
    if (kcal == null && Number.isFinite(Number(value.kcal))) kcal = Math.round(Number(value.kcal));
    if (proteinG == null && Number.isFinite(Number(value.proteinG)))
      proteinG = Math.round(Number(value.proteinG) * 10) / 10;
    confirmed = false;
  } else if (text && (kcal == null || proteinG == null)) {
    const est = estimateFromText(text);
    if (est) {
      kcal ??= est.kcal;
      proteinG ??= est.proteinG;
    } else {
      try {
        const { value } = await ctx.models.json<Record<string, unknown>>("extract", {
          messages: [
            { role: "system", content: MEAL_PROMPT },
            { role: "user", content: text },
          ],
          temperature: 0.2,
        });
        if (kcal == null && Number.isFinite(Number(value.kcal)))
          kcal = Math.round(Number(value.kcal));
        if (proteinG == null && Number.isFinite(Number(value.proteinG)))
          proteinG = Math.round(Number(value.proteinG) * 10) / 10;
      } catch (e) {
        ctx.log(`food: no estimate for "${text}": ${String(e).split("\n")[0]}`);
      }
    }
    confirmed = false;
  }
  if (!text) throw new Error("say what you ate, or send a photo");
  const [r] = await ctx.store.db
    .insert(meals)
    .values({ userId: u.id, day, slot, text, photoId, kcal, proteinG, source, confirmed })
    .returning();
  return r!;
}

async function ownMeal(ctx: Ctx, id: number) {
  const [r] = await ctx.store.db
    .select()
    .from(meals)
    .where(and(eq(meals.id, id), eq(meals.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no meal ${id}`);
  return r;
}

const MealPatch = z.object({
  text: z.string().min(1).max(200).optional(),
  slot: Slot.optional(),
  kcal: z.number().int().min(0).max(5000).nullable().optional(),
  proteinG: z.number().min(0).max(400).nullable().optional(),
  day: Day.optional(),
});

/** The user's correction: the numbers become theirs (confirmed). */
export async function correctMeal(ctx: Ctx, id: number, patch: unknown) {
  const cur = await ownMeal(ctx, id);
  const p = MealPatch.parse(patch);
  const [r] = await ctx.store.db
    .update(meals)
    .set({ ...p, confirmed: true })
    .where(eq(meals.id, cur.id))
    .returning();
  return r!;
}

export async function listMeals(
  ctx: Ctx,
  o: {
    q?: string | undefined;
    sort?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    slot?: string | undefined;
  },
) {
  const conds = [eq(meals.userId, await uid(ctx))];
  if (o.from) conds.push(gte(meals.day, o.from));
  if (o.to) conds.push(lte(meals.day, o.to));
  if (o.slot) conds.push(eq(meals.slot, o.slot));
  const rows = await ctx.store.db
    .select()
    .from(meals)
    .where(and(...conds));
  return listOf(
    rows,
    (r) => [r.text, r.slot, r.source, r.day],
    o,
    {
      newest: (r) => -r.at.getTime(),
      oldest: (r) => r.at.getTime(),
      name: (r) => r.text,
      "name-desc": (r) => r.text,
      protein: (r) => (r.proteinG == null ? null : -r.proteinG),
      kcal: (r) => (r.kcal == null ? null : -r.kcal),
    },
    "newest",
  ).map(mealView);
}

/** A day: its meals, totals, the target and what's left, and a few meals that fit. */
export async function foodDay(ctx: Ctx, day: string) {
  const list = await listMeals(ctx, { from: day, to: day, sort: "oldest" });
  const totals = dayTotals(list);
  const t = await targetsFor(ctx);
  const left = t.target
    ? {
        kcal: t.target.kcal - totals.kcal,
        proteinG: Math.round((t.target.proteinG - totals.proteinG) * 10) / 10,
      }
    : null;
  const diet = (t.body.diet ?? undefined) as "veg" | "egg" | "nonveg" | undefined;
  const suggestions = suggestMeals({
    proteinLeftG: left?.proteinG ?? 60,
    kcalLeft: left?.kcal ?? 600,
    ...(diet ? { diet } : {}),
    limit: 5,
  });
  return { day, meals: list, totals, ...t, left, suggestions };
}

/** Totals per day over a range (newest first), for the history. */
export async function history(ctx: Ctx, days: number) {
  const today = await ctx.store.today();
  const list = await listMeals(ctx, { from: addDays(today, -(days - 1)), to: today });
  const by = new Map<string, typeof list>();
  for (const m of list) by.set(m.day, [...(by.get(m.day) ?? []), m]);
  return [...by.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([day, ms]) => ({ day, ...dayTotals(ms) }));
}

export const food: Feature = {
  name: "food",

  routes(app, ctx) {
    app.get("/api/food/day", async (c) =>
      c.json(
        await foodDay(
          ctx,
          c.req.query("day") ? Day.parse(c.req.query("day")) : await ctx.store.today(),
        ),
      ),
    );
    app.get("/api/food/meals", async (c) =>
      c.json(
        await listMeals(ctx, {
          ...listQuery(c),
          from: c.req.query("from") || undefined,
          to: c.req.query("to") || undefined,
          slot: c.req.query("slot") || undefined,
        }),
      ),
    );
    app.post("/api/food/meals", async (c) => {
      const b = await bodyOf(
        c,
        z.object({
          text: z.string().max(200).optional(),
          dataUrl: DataUrl.optional(),
          slot: Slot.optional(),
          day: Day.optional(),
          kcal: z.number().int().min(0).max(5000).optional(),
          proteinG: z.number().min(0).max(400).optional(),
        }),
      );
      return c.json(mealView(await logMeal(ctx, b)));
    });
    app.patch("/api/food/meals/:id", async (c) =>
      c.json(mealView(await correctMeal(ctx, intId(c.req.param("id")), await c.req.json()))),
    );
    app.delete("/api/food/meals/:id", async (c) => {
      const m = await ownMeal(ctx, intId(c.req.param("id")));
      await ctx.store.db.delete(meals).where(eq(meals.id, m.id));
      return c.json({ deleted: m.id });
    });
    app.get("/api/food/history", async (c) =>
      c.json(await history(ctx, Math.min(90, Number(c.req.query("days") ?? 14) || 14))),
    );
    app.get("/api/food/targets", async (c) => c.json(await targetsFor(ctx)));
    app.post("/api/food/body", async (c) =>
      c.json(await saveBody(ctx, await bodyOf(c, BodyInput))),
    );
  },

  tools(s, ctx) {
    s.registerTool(
      "sarathi_meal_log",
      {
        description:
          'Log a meal: words ("3 roti, dal, curd"), a photo path (the vision model estimates), or exact kcal/proteinG. slot breakfast/lunch/snack/dinner (default from the time).',
        inputSchema: {
          text: z.string().optional(),
          path: z.string().optional(),
          slot: Slot.optional(),
          day: Day.optional(),
          kcal: z.number().optional(),
          proteinG: z.number().optional(),
        },
      },
      wrap(
        async (a: {
          text?: string;
          path?: string;
          slot?: z.infer<typeof Slot>;
          day?: string;
          kcal?: number;
          proteinG?: number;
        }) => mealView(await logMeal(ctx, a)),
      ),
    );
    s.registerTool(
      "sarathi_food",
      {
        description:
          "A day's meals, totals, the calorie/protein target and what's left, with simple Indian meal ideas.",
        inputSchema: { day: Day.optional() },
      },
      wrap(async (a: { day?: string }) => foodDay(ctx, a.day ?? (await ctx.store.today()))),
    );
    s.registerTool(
      "sarathi_body_set",
      {
        description:
          "Save the body's numbers for the food targets: sex, age, heightCm, weightKg, goalKg, activity (sedentary/light/moderate/active/very), goal (lose/keep/gain), diet (veg/egg/nonveg).",
        inputSchema: BodyInput.shape,
      },
      wrap(async (a: z.input<typeof BodyInput>) => saveBody(ctx, a)),
    );
  },

  actions: [
    {
      type: "log_meal",
      example: '{"type":"log_meal","text":"3 roti, dal, curd","slot":"lunch"}',
      when: "the user says what they ate",
      schema: z.object({
        type: z.literal("log_meal"),
        text: z.string().min(1).max(200),
        slot: Slot.optional(),
        kcal: z.number().int().min(0).max(5000).optional(),
        proteinG: z.number().min(0).max(400).optional(),
        day: Day.optional(),
      }),
      run: async (ctx, a) => {
        const { type: _t, ...rest } = a as { type: string; text: string };
        const m = await logMeal(ctx, { ...rest, source: "voice" });
        return { text: m.text, kcal: m.kcal, proteinG: m.proteinG };
      },
    },
  ],

  async context(ctx, day) {
    const d = await foodDay(ctx, day);
    const lines: string[] = [];
    if (d.target)
      lines.push(
        `Target: ${d.target.kcal} kcal, ${d.target.proteinG} g protein a day (${d.body.goal ?? "keep"} weight; general guidance, not medical advice).`,
      );
    else
      lines.push(
        `Food target unknown: ask for ${d.missing.join(", ")} (and goal, activity, veg or not).`,
      );
    if (d.meals.length)
      lines.push(
        `Eaten on ${day}: ${d.meals.map((m) => m.text).join("; ")} = ${d.totals.kcal} kcal, ${d.totals.proteinG} g protein.`,
      );
    lines.push(
      `Simple meals that fit (mess/tiffin friendly): ${d.suggestions.map((s) => `${s.name} (${s.serving}, ~${s.kcal} kcal, ${s.proteinG} g protein)`).join("; ")}.`,
    );
    return lines.join("\n");
  },
};
