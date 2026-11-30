/**
 * Darśana: seeing what you'll become. The image model edits the user's own
 * photos: the future self at a milestone of the plan (at a healthy pace,
 * never an extreme body), clothes tried on before buying, haircuts and
 * beards. Every picture is saved as *imagined*, with its cost; the user's
 * photos go only to the image model.
 */

import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { futureBody } from "@sarathi/core";
import { generatedImages, metrics, profileFacts, shoppingList } from "@sarathi/db";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { NotFound } from "../store.js";
import { currentPalette, latestAppearance, ownItem } from "./style/data.js";
import {
  bodyOf,
  fileDataUrl,
  fileResponse,
  intId,
  listOf,
  listQuery,
  type PhotoRow,
  photosOf,
  photoView,
  settings,
} from "./style/shared.js";
import { type Ctx, dataDir, type Feature } from "./types.js";
import { wrap } from "./util.js";

export const IMAGINED = "imagined";
const KINDS = ["future", "try-on", "haircut", "beard"] as const;
type Kind = (typeof KINDS)[number];

type ImageRow = typeof generatedImages.$inferSelect;
const view = (r: ImageRow) => ({
  id: r.id,
  kind: r.kind,
  label: IMAGINED,
  prompt: r.prompt,
  provider: r.provider,
  model: r.model,
  costUsd: r.costUsd,
  sourcePhotoIds: r.sourcePhotoIds,
  data: r.data,
  kept: r.kept,
  url: `/api/darsana/images/${r.id}/file`,
  createdAt: r.createdAt.toISOString(),
});

const uid = async (ctx: Ctx) => (await ctx.store.user()).id;

/** The first photo of each kind is day 0; the newest is now. */
async function firstOf(ctx: Ctx, kinds: string[]): Promise<PhotoRow | null> {
  const all = await photosOf(ctx, kinds);
  return all.length ? all[all.length - 1]! : null;
}
async function newestOf(ctx: Ctx, kinds: string[]): Promise<PhotoRow | null> {
  return (await photosOf(ctx, kinds))[0] ?? null;
}

const KEEP =
  "Keep the same person: the same face, identity, skin tone, age and features; a realistic photo, not a cartoon; the same background and light.";

async function generate(
  ctx: Ctx,
  kind: Kind,
  prompt: string,
  photos: PhotoRow[],
  data: Record<string, unknown>,
  extraImages: string[] = [],
) {
  const r = await ctx.models.image("image", {
    prompt,
    images: [...photos.map((p) => fileDataUrl(p.path)), ...extraImages],
  });
  const ext = r.mime === "image/jpeg" ? "jpg" : r.mime === "image/webp" ? "webp" : "png";
  const path = join(dataDir("images"), `${Date.now()}-${kind}-${randomUUID().slice(0, 8)}.${ext}`);
  writeFileSync(path, r.bytes, { mode: 0o600 });
  const [row] = await ctx.store.db
    .insert(generatedImages)
    .values({
      userId: await uid(ctx),
      kind,
      sourcePhotoIds: photos.map((p) => p.id),
      prompt,
      provider: r.provider,
      model: r.model,
      path,
      costUsd: r.costUsd ?? null,
      data: {
        ...data,
        label: IMAGINED,
        ...(r.text.trim() ? { modelNote: r.text.trim().slice(0, 300) } : {}),
      },
    })
    .returning();
  return view(row!);
}

/** The body numbers the future self is drawn from: latest weight, the goal weight, height. */
async function bodyNumbers(ctx: Ctx) {
  const u = await ctx.store.user();
  const [w] = await ctx.store.db
    .select()
    .from(metrics)
    .where(and(eq(metrics.userId, u.id), eq(metrics.kind, "weight")))
    .orderBy(desc(metrics.at))
    .limit(1);
  const s = (await settings(ctx)).body as { weightKg?: number; goalKg?: number } | undefined;
  const facts = await ctx.store.db
    .select()
    .from(profileFacts)
    .where(and(eq(profileFacts.userId, u.id), isNull(profileFacts.supersededAt)));
  const num = (re: RegExp) => {
    const f = facts.find((x) => re.test(x.key));
    const m = f ? /(\d+(?:\.\d+)?)/.exec(f.value) : null;
    return m ? Number(m[1]) : null;
  };
  const weightKg = w?.value ?? s?.weightKg ?? num(/^(weight|body_weight|height_weight)$/);
  const goalKg = s?.goalKg ?? num(/goal.?weight|target.?weight/);
  return { weightKg, goalKg };
}

export async function futureSelf(ctx: Ctx, weeks: number) {
  const face = await firstOf(ctx, ["face"]);
  const body = await firstOf(ctx, ["body"]);
  const src = [body, face].filter((p): p is PhotoRow => !!p);
  if (!src.length)
    throw new Error(
      "add a full-body photo (and a face photo) first: the future self starts from day 0",
    );
  const { weightKg, goalKg } = await bodyNumbers(ctx);
  const plan = weightKg ? futureBody({ weightKg, goalKg, weeks }) : null;
  const look = (await latestAppearance(ctx))?.data as
    | { beard?: string; hair?: unknown }
    | undefined;
  const prompt = [
    `Show this person ${weeks} weeks from now, after following a steady, healthy plan of training, sleep and food.`,
    plan
      ? `Their weight goes from ${weightKg} kg to about ${plan.weightKg} kg (${plan.note}). Show exactly that much change, no more.`
      : "Show modest, realistic change only: a little leaner, better posture, healthier skin.",
    "Never an extreme or idealised body: no visible six-pack unless the numbers make it real, no bodybuilder proportions. Natural, healthy and believable.",
    "Same clothes style, standing the same way.",
    look?.beard ? `Keep the beard as it is (${look.beard}).` : "",
    KEEP,
  ]
    .filter(Boolean)
    .join(" ");
  return generate(ctx, "future", prompt, src, {
    weeks,
    ...(plan
      ? {
          numbers: {
            fromKg: weightKg,
            toKg: plan.weightKg,
            changeKg: plan.changeKg,
            perWeekKg: plan.perWeekKg,
          },
        }
      : {}),
  });
}

export async function tryOn(
  ctx: Ctx,
  input: { shoppingId?: number; itemIds?: number[]; description?: string },
) {
  const body = await newestOf(ctx, ["body"]);
  if (!body) throw new Error("add a full-body photo first: try-on dresses that photo");
  const pieces: string[] = [];
  const extra: string[] = [];
  const photoIds: number[] = [];
  if (input.shoppingId) {
    const [s] = await ctx.store.db
      .select()
      .from(shoppingList)
      .where(and(eq(shoppingList.id, input.shoppingId), eq(shoppingList.userId, await uid(ctx))));
    if (!s) throw new NotFound(`no shopping item ${input.shoppingId}`);
    pieces.push(s.item);
  }
  for (const id of input.itemIds ?? []) {
    const it = await ownItem(ctx, id);
    pieces.push(
      `${it.name}${it.colour ? ` (${it.colour.replace(/#[0-9a-f]{6}/i, "").trim()})` : ""}`,
    );
    if (it.photoId) {
      const [p] = await photosOf(ctx, undefined, [it.photoId]);
      if (p) {
        extra.push(fileDataUrl(p.path));
        photoIds.push(p.id);
      }
    }
  }
  if (input.description) pieces.push(input.description);
  if (!pieces.length) throw new Error("pick a shopping item or wardrobe pieces to try on");
  const pal = await currentPalette(ctx);
  const prompt = [
    `Dress the person in the first photo in: ${pieces.join(" + ")}.`,
    extra.length ? "The other photos show those pieces: match their colour, fabric and cut." : "",
    "A good, natural fit for their body; everything else (pose, background) the same.",
    pal ? `(Their colour palette is ${pal.season}.)` : "",
    KEEP,
  ]
    .filter(Boolean)
    .join(" ");
  return generate(
    ctx,
    "try-on",
    prompt,
    [body],
    {
      pieces,
      ...(input.shoppingId ? { shoppingId: input.shoppingId } : {}),
      ...(input.itemIds ? { itemIds: input.itemIds } : {}),
      photoIds,
    },
    extra,
  );
}

export async function haircut(
  ctx: Ctx,
  input: { style: string; view: "front" | "side"; kind?: "haircut" | "beard"; tellBarber?: string },
) {
  const photo =
    input.view === "side"
      ? ((await newestOf(ctx, ["face-side"])) ?? (await newestOf(ctx, ["face"])))
      : await newestOf(ctx, ["face"]);
  if (!photo) throw new Error("add a face photo (front, and side if you can) first");
  const kind = input.kind ?? "haircut";
  const prompt = [
    kind === "beard"
      ? `Give this person this beard style: ${input.style}. Keep the hair exactly as it is.`
      : `Give this person this haircut: ${input.style}. Keep the beard and facial hair exactly as they are.`,
    `Their own hair colour and texture; a real barber's result, ${input.view === "side" ? "seen from the side" : "seen from the front"}.`,
    KEEP,
  ].join(" ");
  return generate(ctx, kind, prompt, [photo], {
    style: input.style,
    view: input.view,
    ...(input.tellBarber ? { tellBarber: input.tellBarber } : {}),
  });
}

async function ownImage(ctx: Ctx, id: number): Promise<ImageRow> {
  const [r] = await ctx.store.db
    .select()
    .from(generatedImages)
    .where(and(eq(generatedImages.id, id), eq(generatedImages.userId, await uid(ctx))));
  if (!r) throw new NotFound(`no imagined picture ${id}`);
  return r;
}

export async function listImages(
  ctx: Ctx,
  o: {
    q?: string | undefined;
    sort?: string | undefined;
    kind?: string | undefined;
    kept?: string | undefined;
  },
) {
  const rows = (
    await ctx.store.db
      .select()
      .from(generatedImages)
      .where(eq(generatedImages.userId, await uid(ctx)))
      .orderBy(asc(generatedImages.id))
  ).filter(
    (r) =>
      (!o.kind || r.kind === o.kind) &&
      (o.kept === "all" ? true : o.kept === "no" ? !r.kept : r.kept),
  );
  return listOf(
    rows,
    (r) => [
      r.kind,
      r.prompt,
      String((r.data as { style?: string }).style ?? ""),
      ...((r.data as { pieces?: string[] }).pieces ?? []),
    ],
    o,
    {
      newest: (r) => -r.createdAt.getTime(),
      oldest: (r) => r.createdAt.getTime(),
      name: (r) => `${r.kind} ${(r.data as { style?: string }).style ?? ""}`,
      "name-desc": (r) => `${r.kind} ${(r.data as { style?: string }).style ?? ""}`,
      cost: (r) => (r.costUsd == null ? null : -r.costUsd),
    },
    "newest",
  ).map(view);
}

/** Before (day 0), imagined (the latest future self) and now (the newest progress or body photo). */
export async function compare(ctx: Ctx) {
  const first = await firstOf(ctx, ["body", "face"]);
  const [imagined] = (await listImages(ctx, { kind: "future" })).slice(0, 1);
  const now = (await newestOf(ctx, ["progress"])) ?? (await newestOf(ctx, ["body"]));
  return {
    before: first ? photoView(first) : null,
    imagined: imagined ?? null,
    now: now && now.id !== first?.id ? photoView(now) : null,
  };
}

export async function spent(ctx: Ctx) {
  const rows = await ctx.store.db
    .select({ c: generatedImages.costUsd })
    .from(generatedImages)
    .where(eq(generatedImages.userId, await uid(ctx)));
  return {
    images: rows.length,
    usd: Math.round(rows.reduce((s, r) => s + (r.c ?? 0), 0) * 1000) / 1000,
  };
}

const FutureIn = z.object({
  weeks: z
    .number()
    .int()
    .refine((w) => [8, 16, 26, 52].includes(w), "8, 16, 26 or 52 weeks"),
});
const TryIn = z.object({
  shoppingId: z.number().int().optional(),
  itemIds: z.array(z.number().int()).max(5).optional(),
  description: z.string().max(200).optional(),
});
const CutIn = z.object({
  style: z.string().min(2).max(120),
  view: z.enum(["front", "side"]).default("front"),
  kind: z.enum(["haircut", "beard"]).default("haircut"),
  tellBarber: z.string().max(300).optional(),
});

export const darsana: Feature = {
  name: "darsana",

  routes(app, ctx) {
    app.get("/api/darsana/images", async (c) =>
      c.json(
        await listImages(ctx, {
          ...listQuery(c),
          kind: c.req.query("kind") || undefined,
          kept: c.req.query("kept") || undefined,
        }),
      ),
    );
    app.get("/api/darsana/images/:id/file", async (c) =>
      fileResponse((await ownImage(ctx, intId(c.req.param("id")))).path),
    );
    app.patch("/api/darsana/images/:id", async (c) => {
      const b = await bodyOf(c, z.object({ kept: z.boolean() }));
      const r = await ownImage(ctx, intId(c.req.param("id")));
      const [u] = await ctx.store.db
        .update(generatedImages)
        .set({ kept: b.kept })
        .where(eq(generatedImages.id, r.id))
        .returning();
      return c.json(view(u!));
    });
    app.get("/api/darsana/compare", async (c) => c.json(await compare(ctx)));
    app.get("/api/darsana/spent", async (c) => c.json(await spent(ctx)));
    app.get("/api/darsana/haircuts", async (c) => {
      const a = (await latestAppearance(ctx))?.data as
        | { haircuts?: unknown; faceShape?: string }
        | undefined;
      return c.json({
        faceShape: a?.faceShape ?? null,
        haircuts: Array.isArray(a?.haircuts) ? a.haircuts : [],
      });
    });
    app.post("/api/darsana/future", async (c) =>
      c.json(await futureSelf(ctx, (await bodyOf(c, FutureIn)).weeks)),
    );
    app.post("/api/darsana/try-on", async (c) => c.json(await tryOn(ctx, await bodyOf(c, TryIn))));
    app.post("/api/darsana/haircut", async (c) =>
      c.json(await haircut(ctx, await bodyOf(c, CutIn))),
    );
  },

  tools(s, ctx) {
    s.registerTool(
      "sarathi_darsana",
      {
        description:
          "Make an imagined picture (always labelled imagined, cost tracked): kind future (weeks 8/16/26/52, from day-0 photos at a healthy pace), try-on (shoppingId or wardrobe itemIds, on the full-body photo), haircut or beard (style, view front/side, tellBarber).",
        inputSchema: {
          kind: z.enum(KINDS),
          weeks: z.number().int().optional(),
          shoppingId: z.number().int().optional(),
          itemIds: z.array(z.number().int()).optional(),
          style: z.string().optional(),
          view: z.enum(["front", "side"]).optional(),
          tellBarber: z.string().optional(),
        },
      },
      wrap(
        async (a: {
          kind: Kind;
          weeks?: number;
          shoppingId?: number;
          itemIds?: number[];
          style?: string;
          view?: "front" | "side";
          tellBarber?: string;
        }) => {
          if (a.kind === "future")
            return futureSelf(ctx, FutureIn.parse({ weeks: a.weeks ?? 16 }).weeks);
          if (a.kind === "try-on") return tryOn(ctx, TryIn.parse(a));
          return haircut(ctx, CutIn.parse({ ...a, kind: a.kind }));
        },
      ),
    );
  },

  async context(ctx) {
    const s = await spent(ctx);
    if (!s.images) return null;
    const [f] = await listImages(ctx, { kind: "future" });
    const n = (f?.data as { weeks?: number; numbers?: { toKg?: number } } | undefined) ?? undefined;
    return `Darśana: ${s.images} imagined pictures ($${s.usd})${n?.weeks ? `; the latest future self is ${n.weeks} weeks on${n.numbers?.toKg ? ` at ${n.numbers.toKg} kg` : ""}` : ""}. Always call them imagined.`;
  },
};
