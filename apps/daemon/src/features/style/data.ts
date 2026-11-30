/**
 * The style coach's reads and writes: appearance and palette, the wardrobe,
 * today's outfit, routines, skin products and the shopping list. Routes,
 * tools and chat actions (style.ts) call these.
 */
import {
  addDays,
  breakdown,
  chooseOutfit,
  isDue,
  isHex,
  type Lifestyle,
  OCCASIONS,
  type Occasion,
  occasionOf,
  type Palette,
  type Piece,
  paletteFit,
  paletteFor,
  productExpiry,
  rankShopping,
  routineTitle,
  runsWarm,
  SEASONS,
  skinClashes,
  wardrobeGaps,
} from "@sarathi/core";
import {
  appearance,
  calendarEvents,
  outfits,
  routines,
  shoppingList,
  skinProducts,
  wardrobeItems,
} from "@sarathi/db";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { z } from "zod";
import { NotFound } from "../../store.js";
import type { Ctx } from "../types.js";
import {
  addPhoto,
  fileDataUrl,
  listOf,
  locationOf,
  photosOf,
  settings,
  str,
  strs,
  weatherFor,
} from "./shared.js";

const uid = async (ctx: Ctx) => (await ctx.store.user()).id;

// ───────────── appearance and palette ─────────────

export type AppearanceRow = typeof appearance.$inferSelect;

export async function latestAppearance(ctx: Ctx): Promise<AppearanceRow | null> {
  const [r] = await ctx.store.db
    .select()
    .from(appearance)
    .where(eq(appearance.userId, await uid(ctx)))
    .orderBy(desc(appearance.id))
    .limit(1);
  return r ?? null;
}

export async function currentPalette(ctx: Ctx): Promise<Palette | null> {
  const a = await latestAppearance(ctx);
  const p = a?.palette as Partial<Palette> | null | undefined;
  if (!p?.season) return null;
  return {
    season: p.season,
    words: p.words ?? paletteFor(p.season)?.words ?? "",
    best: p.best ?? [],
    neutrals: p.neutrals ?? [],
    avoid: p.avoid ?? [],
  };
}

/** A palette from what a model (or an agent) said, filled from the season's preset. */
export function paletteFrom(v: {
  season?: unknown;
  best?: unknown;
  neutrals?: unknown;
  avoid?: unknown;
  words?: unknown;
}): Palette | null {
  const season = str(v.season, 40);
  const preset = paletteFor(season);
  const hexes = (x: unknown) =>
    Array.isArray(x)
      ? x
          .filter((h): h is string => typeof h === "string" && isHex(h))
          .map((h) => (h.startsWith("#") ? h : `#${h}`).toUpperCase())
          .slice(0, 12)
      : [];
  const best = hexes(v.best);
  const neutrals = hexes(v.neutrals);
  const avoid = hexes(v.avoid);
  if (!preset && !best.length) return null;
  return {
    season: preset?.season ?? season ?? "Custom",
    words: str(v.words, 80) ?? preset?.words ?? "",
    best: best.length ? best : (preset?.best ?? []),
    neutrals: neutrals.length ? neutrals : (preset?.neutrals ?? []),
    avoid: avoid.length ? avoid : (preset?.avoid ?? []),
  };
}

const APPEARANCE_PROMPT = `You are a careful personal stylist reading a person's photos (face front and side, hair, skin, full body).
Describe only what the photos show; say "unclear" when you can't tell. Be kind and practical; nothing about attractiveness.
Answer with one JSON object:
{"faceShape":"oval|round|square|oblong|heart|diamond|triangle","hair":{"type":"straight|wavy|curly|coily","density":"thin|medium|thick","colour":"...","hairline":"..."},
"skin":{"type":"oily|dry|combination|normal|unclear","concerns":["..."],"tone":"fair|light|medium|tan|deep"},
"undertone":"warm|cool|neutral|olive","contrast":"low|medium|high","eyeColour":"...","beard":"...","bodyType":"... (only from a full-body photo)",
"season":"one of: ${SEASONS.map((s) => s.season).join(", ")}",
"best":["#RRGGBB",... 6],"neutrals":["#RRGGBB",... 4],"avoid":["#RRGGBB",... 4],
"haircuts":[{"name":"...","why":"fits the face shape because…","tellBarber":"the words to say"}],
"notes":"two short lines of advice","medical":"anything a dermatologist should see (scarring acne, rashes, changing moles), else null"}`;

/** Reads the newest face/hair/skin/body photos (or the given ones) with the vision model. */
export async function analyseAppearance(ctx: Ctx, photoIds?: number[]) {
  let list = photoIds?.length
    ? await photosOf(ctx, undefined, photoIds)
    : await photosOf(ctx, ["face", "face-side", "hair", "skin", "body"]);
  if (!photoIds?.length) {
    // the newest of each kind
    const seen = new Set<string>();
    list = list.filter((p) => (seen.has(p.kind) ? false : (seen.add(p.kind), true)));
  }
  if (!list.length)
    throw new Error("add a face photo first (and hair, skin, full body if you can)");
  const { value, result } = await ctx.models.json<Record<string, unknown>>("vision", {
    messages: [
      { role: "system", content: APPEARANCE_PROMPT },
      {
        role: "user",
        content: [
          { type: "text", text: `Photos: ${list.map((p) => p.kind).join(", ")}.` },
          ...list.map((p) => ({ type: "image" as const, url: fileDataUrl(p.path) })),
        ],
      },
    ],
    temperature: 0.2,
  });
  const palette = paletteFrom(value);
  const { best: _b, neutrals: _n, avoid: _a, ...data } = value;
  return saveAppearance(
    ctx,
    { ...data, by: `${result.provider}:${result.model}` },
    palette,
    list.map((p) => p.id),
  );
}

/** Saves a new version of the appearance (an agent can set it directly), then re-sorts the wardrobe. */
export async function saveAppearance(
  ctx: Ctx,
  data: Record<string, unknown>,
  palette: Palette | null,
  photoIds: number[] = [],
) {
  const prev = await latestAppearance(ctx);
  const [r] = await ctx.store.db
    .insert(appearance)
    .values({
      userId: await uid(ctx),
      data: { ...(prev?.data ?? {}), ...data },
      palette: (palette ?? prev?.palette ?? null) as Record<string, unknown> | null,
      photoIds: photoIds.length ? photoIds : (prev?.photoIds ?? []),
    })
    .returning();
  if (palette) await refitWardrobe(ctx, palette);
  return r!;
}

// ───────────── the wardrobe ─────────────

export type ItemRow = typeof wardrobeItems.$inferSelect;
export const TYPES = ["top", "bottom", "layer", "shoes", "ethnic", "accessory"] as const;

/** The hex in a stored colour ("olive #556B2F"). */
export const hexIn = (colour: string | null) => /#[0-9a-f]{6}\b/i.exec(colour ?? "")?.[0] ?? null;
const nameIn = (colour: string | null) => (colour ?? "").replace(/#[0-9a-f]{6}\b/i, "").trim();

export const toPiece = (r: ItemRow): Piece => ({
  id: r.id,
  name: r.name,
  type: r.type,
  colour: r.colour,
  formality: r.formality,
  seasons: r.seasons,
  occasions: r.occasions,
  paletteFit: r.paletteFit,
  wornCount: r.wornCount,
  lastWorn: r.lastWorn,
  state: r.state,
});

export const itemView = (r: ItemRow) => ({
  ...r,
  colourName: nameIn(r.colour) || null,
  hex: hexIn(r.colour),
  photoUrl: r.photoId ? `/api/style/photos/${r.photoId}/file` : null,
  createdAt: r.createdAt.toISOString(),
});

async function refitWardrobe(ctx: Ctx, palette: Palette) {
  const rows = await allItems(ctx);
  for (const r of rows) {
    const fit = paletteFit({ hex: hexIn(r.colour), name: nameIn(r.colour) }, palette);
    if (fit && fit !== r.paletteFit)
      await ctx.store.db
        .update(wardrobeItems)
        .set({ paletteFit: fit })
        .where(eq(wardrobeItems.id, r.id));
  }
}

export async function allItems(ctx: Ctx, withGone = false): Promise<ItemRow[]> {
  const rows = await ctx.store.db
    .select()
    .from(wardrobeItems)
    .where(eq(wardrobeItems.userId, await uid(ctx)));
  return withGone ? rows : rows.filter((r) => r.state !== "gone");
}

export const ItemInput = z.object({
  name: z.string().min(1).max(120),
  type: z.enum(TYPES),
  colour: z.string().max(60).optional(),
  hex: z
    .string()
    .regex(/^#?[0-9a-fA-F]{6}$/)
    .optional(),
  fit: z.string().max(40).optional(),
  formality: z.number().int().min(1).max(5).optional(),
  seasons: z.array(z.string().max(20)).max(6).optional(),
  occasions: z.array(z.string().max(20)).max(8).optional(),
  state: z.enum(["clean", "laundry", "gone"]).optional(),
  photoId: z.number().int().optional(),
});
export type ItemInput = z.infer<typeof ItemInput>;

function colourText(colour?: string | null, hex?: string | null) {
  const h = hex ? (hex.startsWith("#") ? hex : `#${hex}`).toUpperCase() : null;
  return [colour?.trim(), h].filter(Boolean).join(" ") || null;
}

export async function addItem(ctx: Ctx, input: ItemInput) {
  const i = ItemInput.parse(input);
  const palette = await currentPalette(ctx);
  const colour = colourText(i.colour, i.hex);
  const [r] = await ctx.store.db
    .insert(wardrobeItems)
    .values({
      userId: await uid(ctx),
      name: i.name,
      type: i.type,
      colour,
      fit: i.fit ?? null,
      formality: i.formality ?? null,
      seasons: (i.seasons ?? []).map((s) => s.toLowerCase()),
      occasions: (i.occasions ?? []).map((s) => s.toLowerCase()),
      paletteFit: paletteFit({ hex: hexIn(colour), name: nameIn(colour) }, palette),
      state: i.state ?? "clean",
      photoId: i.photoId ?? null,
    })
    .returning();
  return r!;
}

const WARDROBE_PROMPT = `You tag one piece of clothing (or shoes) from a photo for a wardrobe app. Answer with one JSON object:
{"name":"short name, colour first (e.g. navy overshirt)","type":"top|bottom|layer|shoes|ethnic|accessory","colour":"plain colour name","hex":"#RRGGBB of the main colour",
"fit":"slim|regular|relaxed|oversized","formality":1-5 (1 lounge, 3 smart casual, 5 formal),"seasons":["summer","monsoon","winter","all"],
"occasions":["office","casual","gym","festive","formal","date","travel"]}`;

/** A piece by photo: the vision model tags it, the palette sorts it. */
export async function addItemByPhoto(
  ctx: Ctx,
  photo: { dataUrl?: string; path?: string },
  overrides: Partial<ItemInput> = {},
) {
  const p = await addPhoto(ctx, { kind: "wardrobe", ...photo });
  const { value } = await ctx.models.json<Record<string, unknown>>("vision", {
    messages: [
      { role: "system", content: WARDROBE_PROMPT },
      { role: "user", content: [{ type: "image", url: fileDataUrl(p.path) }] },
    ],
    temperature: 0.1,
  });
  const type = TYPES.find((t) => t === str(value.type, 20)?.toLowerCase()) ?? "top";
  const formality = Number(value.formality);
  const hex = str(value.hex, 9);
  const item = await addItem(ctx, {
    name: str(value.name, 120) ?? "a new piece",
    type,
    ...(str(value.colour, 60) ? { colour: str(value.colour, 60)! } : {}),
    ...(hex && isHex(hex) && hex.replace("#", "").length === 6 ? { hex } : {}),
    ...(str(value.fit, 40) ? { fit: str(value.fit, 40)! } : {}),
    ...(Number.isInteger(formality) && formality >= 1 && formality <= 5 ? { formality } : {}),
    seasons: strs(value.seasons, 4),
    occasions: strs(value.occasions, 7).filter((o) => (OCCASIONS as readonly string[]).includes(o)),
    ...overrides,
    photoId: p.id,
  });
  return item;
}

export async function updateItem(ctx: Ctx, id: number, patch: Partial<ItemInput>) {
  const cur = await ownItem(ctx, id);
  const p = ItemInput.partial().parse(patch);
  const colour =
    p.colour !== undefined || p.hex !== undefined
      ? colourText(p.colour ?? nameIn(cur.colour), p.hex ?? hexIn(cur.colour))
      : cur.colour;
  const palette = await currentPalette(ctx);
  const [r] = await ctx.store.db
    .update(wardrobeItems)
    .set({
      ...(p.name ? { name: p.name } : {}),
      ...(p.type ? { type: p.type } : {}),
      colour,
      ...(p.fit !== undefined ? { fit: p.fit } : {}),
      ...(p.formality !== undefined ? { formality: p.formality } : {}),
      ...(p.seasons ? { seasons: p.seasons.map((s) => s.toLowerCase()) } : {}),
      ...(p.occasions ? { occasions: p.occasions.map((s) => s.toLowerCase()) } : {}),
      ...(p.state ? { state: p.state } : {}),
      paletteFit:
        paletteFit({ hex: hexIn(colour), name: nameIn(colour) }, palette) ?? cur.paletteFit,
    })
    .where(eq(wardrobeItems.id, cur.id))
    .returning();
  return r!;
}

export async function ownItem(ctx: Ctx, id: number): Promise<ItemRow> {
  const [r] = await ctx.store.db
    .select()
    .from(wardrobeItems)
    .where(and(eq(wardrobeItems.id, id), eq(wardrobeItems.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no wardrobe piece ${id}`);
  return r;
}

export async function deleteItem(ctx: Ctx, id: number) {
  const r = await ownItem(ctx, id);
  await ctx.store.db.delete(wardrobeItems).where(eq(wardrobeItems.id, r.id));
  return { deleted: id };
}

export async function listItems(
  ctx: Ctx,
  o: {
    q?: string | undefined;
    sort?: string | undefined;
    type?: string | undefined;
    occasion?: string | undefined;
    fit?: string | undefined;
    state?: string | undefined;
  } = {},
) {
  const rows = (await allItems(ctx, o.state === "gone")).filter(
    (r) =>
      (!o.type || r.type === o.type) &&
      (!o.occasion || r.occasions.includes(o.occasion)) &&
      (!o.fit || (r.paletteFit ?? "unknown") === o.fit) &&
      (!o.state || r.state === o.state),
  );
  return listOf(
    rows,
    (r) => [r.name, r.type, r.colour, r.fit, r.paletteFit, ...r.occasions, ...r.seasons],
    o,
    {
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => r.name,
      "name-desc": (r) => r.name,
      worn: (r) => -r.wornCount,
      "worn-asc": (r) => r.wornCount,
      "last-worn": (r) => (r.lastWorn ? -Date.parse(r.lastWorn) : null),
      type: (r) => `${TYPES.indexOf(r.type as (typeof TYPES)[number])}\u0000${r.name}`,
    },
    "newest",
  ).map(itemView);
}

/** Puts everything (or the given pieces) back in the cupboard, clean. */
export async function laundryDone(ctx: Ctx, ids?: number[]) {
  const rows = (await allItems(ctx)).filter(
    (r) => r.state === "laundry" && (!ids?.length || ids.includes(r.id)),
  );
  for (const r of rows)
    await ctx.store.db
      .update(wardrobeItems)
      .set({ state: "clean" })
      .where(eq(wardrobeItems.id, r.id));
  return { clean: rows.length };
}

export async function lifestyle(ctx: Ctx): Promise<Lifestyle> {
  const s = (await settings(ctx)).style as Lifestyle | undefined;
  return s ?? {};
}

export async function wardrobeReport(ctx: Ctx) {
  const items = (await allItems(ctx)).map(toPiece);
  const gaps = wardrobeGaps(items, await lifestyle(ctx));
  return { breakdown: breakdown(items), gaps };
}

// ───────────── today's outfit ─────────────

export type OutfitRow = typeof outfits.$inferSelect;

export async function outfitOf(ctx: Ctx, day: string): Promise<OutfitRow | null> {
  const [r] = await ctx.store.db
    .select()
    .from(outfits)
    .where(and(eq(outfits.userId, await uid(ctx)), eq(outfits.day, day)))
    .orderBy(desc(outfits.id))
    .limit(1);
  return r ?? null;
}

/** The day's titles (karma and calendar) that hint at what it's for. */
async function dayTitles(ctx: Ctx, day: string): Promise<string[]> {
  const karma = (await ctx.store.day(day)).map((k) => k.title);
  const start = new Date(`${day}T00:00:00Z`);
  start.setUTCHours(start.getUTCHours() - 14);
  const end = new Date(start.getTime() + 48 * 3600_000);
  const cal = await ctx.store.db
    .select({ title: calendarEvents.title, start: calendarEvents.start })
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, await uid(ctx)),
        gte(calendarEvents.start, start),
        lt(calendarEvents.start, end),
        eq(calendarEvents.status, "confirmed"),
      ),
    );
  const tz = (await ctx.store.user()).timezone;
  const inDay = cal.filter(
    (e) =>
      e.start &&
      new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(e.start) === day &&
      e.title,
  );
  return [...karma, ...inDay.map((e) => e.title!)];
}

/**
 * Chooses the day's outfit (and replaces an unworn one): the weather at the
 * user's place, the day's occasion, what's clean, what was worn lately, and
 * earlier feedback.
 */
export async function pickOutfit(ctx: Ctx, day: string, occasionIn?: Occasion) {
  const loc = await locationOf(ctx);
  const weather = loc ? await weatherFor(loc, day) : null;
  const titles = await dayTitles(ctx, day);
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  const occasion = occasionIn ?? occasionOf(titles, weekday);
  const items = (await allItems(ctx)).map(toPiece);
  const recent = await ctx.store.db
    .select({ feedback: outfits.feedback })
    .from(outfits)
    .where(and(eq(outfits.userId, await uid(ctx)), gte(outfits.day, addDays(day, -30))));
  const pick = chooseOutfit({
    items,
    weather,
    occasion,
    today: day,
    runsWarm: runsWarm(recent.map((r) => r.feedback)),
  });
  const existing = await outfitOf(ctx, day);
  const values = {
    itemIds: pick.itemIds,
    text: pick.text,
    weather: {
      ...(weather ?? {}),
      known: !!weather,
      why: pick.why,
      missing: pick.missing,
    } as Record<string, unknown>,
    occasion,
  };
  if (existing && !existing.worn) {
    const [r] = await ctx.store.db
      .update(outfits)
      .set(values)
      .where(eq(outfits.id, existing.id))
      .returning();
    return r!;
  }
  if (existing?.worn) return existing;
  const [r] = await ctx.store.db
    .insert(outfits)
    .values({ userId: await uid(ctx), day, ...values })
    .returning();
  return r!;
}

/** The day's outfit as it was worn: counts each piece, sends tops and gym wear to the wash. */
export async function woreOutfit(ctx: Ctx, day: string, itemIds?: number[]) {
  let o = await outfitOf(ctx, day);
  if (!o) o = await pickOutfit(ctx, day);
  const ids = itemIds?.length ? itemIds : o.itemIds;
  const [r] = await ctx.store.db
    .update(outfits)
    .set({ worn: true, itemIds: ids })
    .where(eq(outfits.id, o.id))
    .returning();
  if (!o.worn)
    for (const id of ids) {
      const it = await ownItem(ctx, id).catch(() => null);
      if (!it) continue;
      await ctx.store.db
        .update(wardrobeItems)
        .set({
          wornCount: it.wornCount + 1,
          lastWorn: day,
          ...(it.type === "top" || it.occasions.includes("gym") ? { state: "laundry" } : {}),
        })
        .where(eq(wardrobeItems.id, it.id));
    }
  return r!;
}

export async function rateOutfit(
  ctx: Ctx,
  day: string,
  input: { rating?: number | undefined; feedback?: string | undefined },
) {
  const o = await outfitOf(ctx, day);
  if (!o) throw new NotFound(`no outfit for ${day}`);
  const [r] = await ctx.store.db
    .update(outfits)
    .set({
      ...(input.rating ? { rating: input.rating } : {}),
      ...(input.feedback ? { feedback: input.feedback.slice(0, 300) } : {}),
    })
    .where(eq(outfits.id, o.id))
    .returning();
  return r!;
}

export async function listOutfits(
  ctx: Ctx,
  o: { q?: string | undefined; sort?: string | undefined },
) {
  const rows = await ctx.store.db
    .select()
    .from(outfits)
    .where(eq(outfits.userId, await uid(ctx)));
  return listOf(
    rows,
    (r) => [r.text, r.occasion, r.feedback, r.day],
    o,
    {
      newest: (r) => -Date.parse(r.day) - r.id / 1e9,
      oldest: (r) => Date.parse(r.day),
      name: (r) => r.text,
      "name-desc": (r) => r.text,
      rating: (r) => (r.rating == null ? null : -r.rating),
    },
    "newest",
  );
}

export const outfitView = async (ctx: Ctx, o: OutfitRow | null) => {
  if (!o) return null;
  const items = (await allItems(ctx, true)).filter((i) => o.itemIds.includes(i.id));
  return {
    ...o,
    createdAt: o.createdAt.toISOString(),
    items: o.itemIds
      .map((id) => items.find((i) => i.id === id))
      .filter((x): x is ItemRow => !!x)
      .map(itemView),
  };
};

// ───────────── routines and skin products ─────────────

export type RoutineRow = typeof routines.$inferSelect;
export const Step = z.object({
  step: z.string().min(1).max(80),
  productId: z.number().int().nullable().optional(),
  note: z.string().max(200).optional(),
});
export const RoutineInput = z.object({
  kind: z.enum(["skin", "grooming", "hair"]),
  name: z.string().min(1).max(60),
  slot: z.enum(["am", "pm", "weekly", "monthly"]),
  steps: z.array(Step).max(12).default([]),
  every: z.string().max(40).nullable().optional(),
  lastDone: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  active: z.boolean().optional(),
});

type Steps = z.infer<typeof Step>[];

export async function listRoutines(
  ctx: Ctx,
  o: { q?: string | undefined; sort?: string | undefined } = {},
) {
  const rows = await ctx.store.db
    .select()
    .from(routines)
    .where(eq(routines.userId, await uid(ctx)));
  const SLOT = ["am", "pm", "weekly", "monthly"];
  return listOf(
    rows,
    (r) => [r.name, r.kind, r.slot, r.every, ...(r.steps as Steps).map((s) => s.step)],
    o,
    {
      slot: (r) => `${SLOT.indexOf(r.slot)}\u0000${r.name}`,
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => r.name,
      "name-desc": (r) => r.name,
    },
    "slot",
  );
}

export async function addRoutine(ctx: Ctx, input: z.input<typeof RoutineInput>) {
  const r = RoutineInput.parse(input);
  const [row] = await ctx.store.db
    .insert(routines)
    .values({
      userId: await uid(ctx),
      kind: r.kind,
      name: r.name,
      slot: r.slot,
      steps: r.steps,
      every: r.every ?? null,
      lastDone: r.lastDone ?? null,
      active: r.active ?? true,
    })
    .returning();
  return row!;
}

async function ownRoutine(ctx: Ctx, id: number) {
  const [r] = await ctx.store.db
    .select()
    .from(routines)
    .where(and(eq(routines.id, id), eq(routines.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no routine ${id}`);
  return r;
}

export async function updateRoutine(ctx: Ctx, id: number, patch: unknown) {
  const cur = await ownRoutine(ctx, id);
  const p = RoutineInput.partial().parse(patch);
  const [r] = await ctx.store.db
    .update(routines)
    .set({
      ...(p.kind ? { kind: p.kind } : {}),
      ...(p.name ? { name: p.name } : {}),
      ...(p.slot ? { slot: p.slot } : {}),
      ...(p.steps ? { steps: p.steps } : {}),
      ...(p.every !== undefined ? { every: p.every } : {}),
      ...(p.lastDone !== undefined ? { lastDone: p.lastDone } : {}),
      ...(p.active !== undefined ? { active: p.active } : {}),
    })
    .where(eq(routines.id, cur.id))
    .returning();
  return r!;
}

export async function deleteRoutine(ctx: Ctx, id: number) {
  const r = await ownRoutine(ctx, id);
  await ctx.store.db.delete(routines).where(eq(routines.id, r.id));
  return { deleted: id };
}

/** Marks a routine done today (a haircut, a trim), by id or by name. */
export async function routineDone(ctx: Ctx, which: number | string, day: string) {
  const all = await listRoutines(ctx);
  const r =
    typeof which === "number"
      ? all.find((x) => x.id === which)
      : (all.find((x) => x.name.toLowerCase() === which.toLowerCase()) ??
        all.find((x) => x.name.toLowerCase().includes(which.toLowerCase())));
  if (!r) throw new NotFound(`no routine called ${which}`);
  return updateRoutine(ctx, r.id, { lastDone: day });
}

const AM_AT = "07:30";
const PM_AT = "22:30";

/** The routines a day should carry as nitya karma: AM and PM every day, the rest when due. */
export async function routinesFor(ctx: Ctx, day: string) {
  return (await listRoutines(ctx)).filter(
    (r) =>
      r.active &&
      (r.slot === "am" ||
        r.slot === "pm" ||
        isDue({ slot: r.slot, every: r.every, lastDone: r.lastDone }, day)),
  );
}

/**
 * Adds the day's routines as nitya karma unless the plan already has them
 * (matched by name), so a plan that forgot one still gets it.
 */
export async function ensureRoutineKarma(ctx: Ctx, day: string) {
  const want = await routinesFor(ctx, day);
  const have = (await ctx.store.day(day)).map((k) => k.title.toLowerCase());
  const s = await settings(ctx);
  const added = [];
  for (const r of want) {
    const title = routineTitle({ name: r.name, slot: r.slot, steps: r.steps as Steps });
    const head = (title.split(":")[0] ?? title).toLowerCase();
    if (have.some((h) => h.includes(head) || h.includes(r.name.toLowerCase()))) continue;
    added.push(
      await ctx.store.addKarma(day, {
        area: "style",
        title: title.slice(0, 200),
        kind: "nitya",
        minutes: Math.max(5, Math.min(30, (r.steps as Steps).length * 3)),
        ...(r.slot === "am"
          ? { at: typeof s.routineAmAt === "string" ? s.routineAmAt : AM_AT }
          : r.slot === "pm"
            ? { at: typeof s.routinePmAt === "string" ? s.routinePmAt : PM_AT }
            : {}),
      }),
    );
  }
  return added;
}

export type ProductRow = typeof skinProducts.$inferSelect;
export const ProductInput = z.object({
  name: z.string().min(1).max(120),
  brand: z.string().max(60).nullable().optional(),
  role: z.string().max(40).nullable().optional(),
  ingredients: z.array(z.string().max(80)).max(80).optional(),
  opened: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  runsOut: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  photoId: z.number().int().nullable().optional(),
  active: z.boolean().optional(),
});

export async function addProduct(ctx: Ctx, input: z.input<typeof ProductInput>) {
  const p = ProductInput.parse(input);
  const [r] = await ctx.store.db
    .insert(skinProducts)
    .values({
      userId: await uid(ctx),
      name: p.name,
      brand: p.brand ?? null,
      role: p.role?.toLowerCase() ?? null,
      ingredients: p.ingredients ?? [],
      opened: p.opened ?? null,
      runsOut: p.runsOut ?? null,
      photoId: p.photoId ?? null,
      active: p.active ?? true,
    })
    .returning();
  return r!;
}

const LABEL_PROMPT = `Read a skin-care or grooming product's label from the photo. Answer with one JSON object:
{"name":"...","brand":"...","role":"cleanser|moisturiser|sunscreen|serum|retinoid|acid|toner|exfoliant|treatment|shampoo|other","ingredients":["the INCI list as printed, in order"]}`;

export async function addProductByPhoto(ctx: Ctx, photo: { dataUrl?: string; path?: string }) {
  const ph = await addPhoto(ctx, { kind: "label", ...photo });
  const { value } = await ctx.models.json<Record<string, unknown>>("vision", {
    messages: [
      { role: "system", content: LABEL_PROMPT },
      { role: "user", content: [{ type: "image", url: fileDataUrl(ph.path) }] },
    ],
    temperature: 0,
  });
  return addProduct(ctx, {
    name: str(value.name, 120) ?? "a product",
    brand: str(value.brand, 60),
    role: str(value.role, 40),
    ingredients: Array.isArray(value.ingredients)
      ? value.ingredients
          .filter((x): x is string => typeof x === "string")
          .map((x) => x.trim().slice(0, 80))
          .slice(0, 80)
      : [],
    photoId: ph.id,
  });
}

async function ownProduct(ctx: Ctx, id: number) {
  const [r] = await ctx.store.db
    .select()
    .from(skinProducts)
    .where(and(eq(skinProducts.id, id), eq(skinProducts.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no product ${id}`);
  return r;
}

export async function updateProduct(ctx: Ctx, id: number, patch: unknown) {
  const cur = await ownProduct(ctx, id);
  const p = ProductInput.partial().parse(patch);
  const [r] = await ctx.store.db
    .update(skinProducts)
    .set({
      ...(p.name ? { name: p.name } : {}),
      ...(p.brand !== undefined ? { brand: p.brand } : {}),
      ...(p.role !== undefined ? { role: p.role?.toLowerCase() ?? null } : {}),
      ...(p.ingredients ? { ingredients: p.ingredients } : {}),
      ...(p.opened !== undefined ? { opened: p.opened } : {}),
      ...(p.runsOut !== undefined ? { runsOut: p.runsOut } : {}),
      ...(p.active !== undefined ? { active: p.active } : {}),
    })
    .where(eq(skinProducts.id, cur.id))
    .returning();
  return r!;
}

export async function deleteProduct(ctx: Ctx, id: number) {
  const r = await ownProduct(ctx, id);
  await ctx.store.db.delete(skinProducts).where(eq(skinProducts.id, r.id));
  return { deleted: id };
}

export async function listProducts(
  ctx: Ctx,
  o: { q?: string | undefined; sort?: string | undefined } = {},
) {
  const today = await ctx.store.today();
  const rows = await ctx.store.db
    .select()
    .from(skinProducts)
    .where(eq(skinProducts.userId, await uid(ctx)));
  return listOf(
    rows,
    (r) => [r.name, r.brand, r.role, ...r.ingredients],
    o,
    {
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => r.name,
      "name-desc": (r) => r.name,
      expiry: (r) => productExpiry({ ...r }, today).until,
    },
    "name",
  ).map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
    expiry: productExpiry({ ...r }, today),
    photoUrl: r.photoId ? `/api/style/photos/${r.photoId}/file` : null,
  }));
}

export async function clashes(ctx: Ctx) {
  const rs = await listRoutines(ctx);
  const ps = (await listProducts(ctx)).filter((p) => p.active);
  return skinClashes(
    rs.map((r) => ({ ...r, steps: r.steps as Steps })),
    ps,
  );
}

// ───────────── the shopping list ─────────────

export type ShopRow = typeof shoppingList.$inferSelect;
export const ShopInput = z.object({
  item: z.string().min(1).max(160),
  why: z.string().max(300).nullable().optional(),
  category: z.string().max(30).optional(),
  /** rupees */
  price: z.number().nonnegative().max(10_000_000).nullable().optional(),
  link: z.string().url().max(500).nullable().optional(),
  priority: z.number().int().min(1).max(5).optional(),
});

export async function addShopping(ctx: Ctx, input: z.input<typeof ShopInput>) {
  const s = ShopInput.parse(input);
  const [r] = await ctx.store.db
    .insert(shoppingList)
    .values({
      userId: await uid(ctx),
      item: s.item,
      why: s.why ?? null,
      category: (s.category ?? "clothes").toLowerCase(),
      pricePaise: s.price != null ? Math.round(s.price * 100) : null,
      link: s.link ?? null,
      priority: s.priority ?? 3,
    })
    .returning();
  return r!;
}

async function ownShop(ctx: Ctx, id: number) {
  const [r] = await ctx.store.db
    .select()
    .from(shoppingList)
    .where(and(eq(shoppingList.id, id), eq(shoppingList.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no shopping item ${id}`);
  return r;
}

export async function updateShopping(ctx: Ctx, id: number, patch: unknown) {
  const cur = await ownShop(ctx, id);
  const p = ShopInput.partial().parse(patch);
  const [r] = await ctx.store.db
    .update(shoppingList)
    .set({
      ...(p.item ? { item: p.item } : {}),
      ...(p.why !== undefined ? { why: p.why } : {}),
      ...(p.category ? { category: p.category.toLowerCase() } : {}),
      ...(p.price !== undefined
        ? { pricePaise: p.price == null ? null : Math.round(p.price * 100) }
        : {}),
      ...(p.link !== undefined ? { link: p.link } : {}),
      ...(p.priority ? { priority: p.priority } : {}),
    })
    .where(eq(shoppingList.id, cur.id))
    .returning();
  return r!;
}

export async function deleteShopping(ctx: Ctx, id: number) {
  const r = await ownShop(ctx, id);
  await ctx.store.db.delete(shoppingList).where(eq(shoppingList.id, r.id));
  return { deleted: id };
}

export async function listShopping(
  ctx: Ctx,
  o: { q?: string | undefined; sort?: string | undefined; bought?: string | undefined } = {},
) {
  const rows = (
    await ctx.store.db
      .select()
      .from(shoppingList)
      .where(eq(shoppingList.userId, await uid(ctx)))
  ).filter((r) => !o.bought || o.bought === "all" || (o.bought === "yes") === r.bought);
  return listOf(
    rows,
    (r) => [r.item, r.why, r.category],
    o,
    {
      priority: (r) => r.priority * 1e12 + r.createdAt.getTime() / 1000,
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => r.item,
      "name-desc": (r) => r.item,
      price: (r) => r.pricePaise,
      "price-desc": (r) => r.pricePaise,
    },
    "priority",
  );
}

/** What's left of this month's clothes budget (paise), or null when there's none. */
export async function clothesBudgetLeft(ctx: Ctx): Promise<number | null> {
  const m = await ctx.store.money(await ctx.store.today());
  const line = m.lines.find((l) => l.kind === "flex" && l.category === "clothes");
  if (!line) return null;
  const spent = m.byCategory.find((c) => c.category === "clothes")?.paise ?? 0;
  return line.amountPaise - spent;
}

/** Adds the wardrobe's gaps to the shopping list (ranked, within the clothes budget), once each. */
export async function suggestShopping(ctx: Ctx) {
  const { gaps } = await wardrobeReport(ctx);
  const left = await clothesBudgetLeft(ctx);
  const ideas = rankShopping(gaps, left);
  const open = (await listShopping(ctx, { bought: "no" })).map((r) => r.item.toLowerCase());
  const palette = await currentPalette(ctx);
  const added = [];
  for (const [i, idea] of ideas.entries()) {
    if (open.includes(idea.item.toLowerCase())) continue;
    added.push(
      await addShopping(ctx, {
        item: idea.item,
        why: `${idea.why}${palette ? `; pick from your ${palette.season} colours` : ""}${idea.inBudget ? "" : " (over this month's clothes budget)"}`,
        category: "clothes",
        price: idea.pricePaise / 100,
        priority: Math.min(5, idea.priority + (idea.inBudget ? 0 : 1)),
      }),
    );
    if (i >= 7) break;
  }
  return { added, budgetLeftPaise: left };
}

/** A piece type from a shopping item's words. */
export function typeOfItem(item: string): ItemInput["type"] {
  const t = item.toLowerCase();
  if (/\b(shoes?|sneakers?|loafers?|derbies|boots?|sandals?|chappals?)\b/.test(t)) return "shoes";
  if (/\b(trousers?|jeans|chinos|shorts|pants|joggers)\b/.test(t)) return "bottom";
  if (/\b(overshirt|jacket|blazer|hoodie|sweater|cardigan|coat)\b/.test(t)) return "layer";
  if (/\b(kurta|sherwani|nehru|ethnic)\b/.test(t)) return "ethnic";
  if (/\b(belt|watch|cap|bag|wallet|sunglasses)\b/.test(t)) return "accessory";
  return "top";
}

/** Bought: crossed off, logged as an expense, and (for clothes) put in the wardrobe. */
export async function boughtShopping(
  ctx: Ctx,
  id: number,
  input: {
    price?: number | undefined;
    name?: string | undefined;
    type?: ItemInput["type"] | undefined;
  } = {},
) {
  const cur = await ownShop(ctx, id);
  if (cur.bought) return { item: cur, expense: null, piece: null };
  const pricePaise = input.price != null ? Math.round(input.price * 100) : cur.pricePaise;
  const [r] = await ctx.store.db
    .update(shoppingList)
    .set({ bought: true, boughtAt: ctx.store.now(), pricePaise })
    .where(eq(shoppingList.id, cur.id))
    .returning();
  const expense = pricePaise
    ? await ctx.store.addExpense({
        amount: pricePaise / 100,
        category: cur.category,
        note: cur.item,
        source: "manual",
      })
    : null;
  const piece =
    cur.category === "clothes"
      ? await addItem(ctx, {
          name: (input.name ?? cur.item).slice(0, 120),
          type: input.type ?? typeOfItem(input.name ?? cur.item),
        })
      : null;
  return { item: r!, expense, piece };
}

// ───────────── what's still missing ─────────────

/** What the style coach still needs from the user, in plain words (for the page and the prompts). */
export async function setupGaps(ctx: Ctx): Promise<string[]> {
  const out: string[] = [];
  if (!(await locationOf(ctx))) out.push("the user's town (for the weather in today's outfit)");
  const kinds = new Set((await photosOf(ctx)).map((p) => p.kind));
  if (!kinds.has("face")) out.push("a face photo (front)");
  if (!kinds.has("body")) out.push("a full-body photo");
  if (!(await latestAppearance(ctx))) out.push("the appearance reading and colour palette");
  const items = await allItems(ctx);
  if (items.length < 5)
    out.push(`the wardrobe (${items.length} pieces so far: photograph each once)`);
  if (!(await listRoutines(ctx)).length)
    out.push("the current skin-care routine (morning and night)");
  const life = await lifestyle(ctx);
  if (life.officeDaysPerWeek == null)
    out.push("their usual week (office days, formal events, gym days)");
  return out;
}
