/** The style coach: photos, appearance, palette, wardrobe, today's outfit, routines, skin products, shopping list. */
import { OCCASIONS, type Occasion, productExpiry, SEASONS } from "@sarathi/core";
import { z } from "zod";
import {
  addItem,
  addItemByPhoto,
  addProduct,
  addProductByPhoto,
  addRoutine,
  addShopping,
  analyseAppearance,
  boughtShopping,
  clashes,
  currentPalette,
  deleteItem,
  deleteProduct,
  deleteRoutine,
  deleteShopping,
  ensureRoutineKarma,
  ItemInput,
  latestAppearance,
  laundryDone,
  listItems,
  listOutfits,
  listProducts,
  listRoutines,
  listShopping,
  outfitOf,
  outfitView,
  ProductInput,
  paletteFrom,
  pickOutfit,
  RoutineInput,
  rateOutfit,
  routineDone,
  routinesFor,
  ShopInput,
  saveAppearance,
  setupGaps,
  suggestShopping,
  TYPES,
  updateItem,
  updateProduct,
  updateRoutine,
  updateShopping,
  wardrobeReport,
  woreOutfit,
} from "./style/data.js";
import {
  addPhoto,
  bodyOf,
  deletePhoto,
  fileResponse,
  geocode,
  getPhoto,
  intId,
  listQuery,
  PhotoKind,
  photosOf,
  photoView,
  settings,
} from "./style/shared.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day is YYYY-MM-DD");
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a time is HH:MM");
const Occ = z.enum(OCCASIONS);
const DataUrl = z.string().startsWith("data:image/").max(22_000_000);

const SettingsInput = z.object({
  place: z.string().min(2).max(80).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  outfitAt: HHMM.optional(),
  routineAmAt: HHMM.optional(),
  routinePmAt: HHMM.optional(),
  officeDaysPerWeek: z.number().int().min(0).max(7).optional(),
  formalEventsPerMonth: z.number().int().min(0).max(31).optional(),
  gymDaysPerWeek: z.number().int().min(0).max(7).optional(),
  festiveEventsPerYear: z.number().int().min(0).max(100).optional(),
});

/** Saves where the user lives (by name, through the geocoder, or lat/lon), their week, and times. */
export async function saveStyleSettings(ctx: Ctx, input: z.input<typeof SettingsInput>) {
  const s = SettingsInput.parse(input);
  const cur = await settings(ctx);
  const patch: Record<string, unknown> = {};
  if (s.lat != null && s.lon != null)
    patch.location = { lat: s.lat, lon: s.lon, ...(s.place ? { name: s.place } : {}) };
  else if (s.place) {
    const g = await geocode(s.place);
    if (!g) throw new Error(`couldn't find ${s.place} (check the spelling, or send lat/lon)`);
    patch.location = g;
  }
  for (const k of ["outfitAt", "routineAmAt", "routinePmAt"] as const) if (s[k]) patch[k] = s[k];
  const life = { ...((cur.style as Record<string, unknown>) ?? {}) };
  for (const k of [
    "officeDaysPerWeek",
    "formalEventsPerMonth",
    "gymDaysPerWeek",
    "festiveEventsPerYear",
  ] as const)
    if (s[k] != null) life[k] = s[k];
  patch.style = life;
  const u = await ctx.store.updateUser({ settings: patch });
  return {
    location: u.settings.location ?? null,
    style: u.settings.style,
    outfitAt: u.settings.outfitAt ?? "06:30",
  };
}

async function overview(ctx: Ctx) {
  const today = await ctx.store.today();
  const s = await settings(ctx);
  const a = await latestAppearance(ctx);
  const routines = await listRoutines(ctx);
  return {
    today,
    appearance: a ? { ...a, createdAt: a.createdAt.toISOString() } : null,
    palette: await currentPalette(ctx),
    seasons: SEASONS.map((x) => x.season),
    outfit: await outfitView(ctx, await outfitOf(ctx, today)),
    report: await wardrobeReport(ctx),
    routines,
    due: (await routinesFor(ctx, today))
      .filter((r) => r.slot !== "am" && r.slot !== "pm")
      .map((r) => r.id),
    clashes: await clashes(ctx),
    setup: await setupGaps(ctx),
    settings: {
      location: s.location ?? null,
      style: s.style ?? {},
      outfitAt: s.outfitAt ?? "06:30",
    },
    photos: (await photosOf(ctx, ["face", "face-side", "hair", "skin", "body", "progress"])).map(
      photoView,
    ),
  };
}

export const style: Feature = {
  name: "style",

  routes(app, ctx) {
    app.get("/api/style", async (c) => c.json(await overview(ctx)));

    // photos
    app.get("/api/style/photos", async (c) => {
      const kind = c.req.query("kind");
      return c.json((await photosOf(ctx, kind ? kind.split(",") : undefined)).map(photoView));
    });
    app.post("/api/style/photos", async (c) => {
      const b = await bodyOf(
        c,
        z.object({ dataUrl: DataUrl, kind: PhotoKind, takenAt: z.string().optional() }),
      );
      return c.json(photoView(await addPhoto(ctx, b)));
    });
    app.get("/api/style/photos/:id/file", async (c) =>
      fileResponse((await getPhoto(ctx, intId(c.req.param("id")))).path),
    );
    app.delete("/api/style/photos/:id", async (c) =>
      c.json(await deletePhoto(ctx, intId(c.req.param("id")))),
    );

    // appearance
    app.get("/api/style/appearance", async (c) => c.json(await latestAppearance(ctx)));
    app.post("/api/style/appearance/analyse", async (c) => {
      const b = await bodyOf(
        c,
        z.object({ photoIds: z.array(z.number().int()).max(8).optional() }),
      );
      return c.json(await analyseAppearance(ctx, b.photoIds));
    });
    app.post("/api/style/appearance", async (c) => {
      const b = await bodyOf(
        c,
        z.object({
          data: z.record(z.string(), z.unknown()).default({}),
          season: z.string().max(40).optional(),
          best: z.array(z.string()).max(12).optional(),
          neutrals: z.array(z.string()).max(12).optional(),
          avoid: z.array(z.string()).max(12).optional(),
        }),
      );
      return c.json(await saveAppearance(ctx, b.data, paletteFrom(b)));
    });

    // wardrobe
    app.get("/api/style/wardrobe", async (c) =>
      c.json(
        await listItems(ctx, {
          ...listQuery(c),
          type: c.req.query("type") || undefined,
          occasion: c.req.query("occasion") || undefined,
          fit: c.req.query("fit") || undefined,
          state: c.req.query("state") || undefined,
        }),
      ),
    );
    app.post("/api/style/wardrobe", async (c) => {
      const b = await bodyOf(c, ItemInput.partial().extend({ dataUrl: DataUrl.optional() }));
      const { dataUrl, ...rest } = b;
      if (dataUrl) return c.json(await addItemByPhoto(ctx, { dataUrl }, rest));
      return c.json(await addItem(ctx, ItemInput.parse(rest)));
    });
    app.patch("/api/style/wardrobe/:id", async (c) =>
      c.json(await updateItem(ctx, intId(c.req.param("id")), await c.req.json())),
    );
    app.delete("/api/style/wardrobe/:id", async (c) =>
      c.json(await deleteItem(ctx, intId(c.req.param("id")))),
    );
    app.post("/api/style/wardrobe/clean", async (c) => {
      const b = await bodyOf(c, z.object({ ids: z.array(z.number().int()).optional() }));
      return c.json(await laundryDone(ctx, b.ids));
    });
    app.get("/api/style/breakdown", async (c) => c.json(await wardrobeReport(ctx)));

    // outfits
    app.get("/api/style/outfit", async (c) => {
      const day = c.req.query("day") ? Day.parse(c.req.query("day")) : await ctx.store.today();
      return c.json(await outfitView(ctx, await outfitOf(ctx, day)));
    });
    app.post("/api/style/outfit", async (c) => {
      const b = await bodyOf(c, z.object({ day: Day.optional(), occasion: Occ.optional() }));
      const day = b.day ?? (await ctx.store.today());
      return c.json(await outfitView(ctx, await pickOutfit(ctx, day, b.occasion)));
    });
    app.post("/api/style/outfit/wore", async (c) => {
      const b = await bodyOf(
        c,
        z.object({ day: Day.optional(), itemIds: z.array(z.number().int()).optional() }),
      );
      const day = b.day ?? (await ctx.store.today());
      return c.json(await outfitView(ctx, await woreOutfit(ctx, day, b.itemIds)));
    });
    app.post("/api/style/outfit/rate", async (c) => {
      const b = await bodyOf(
        c,
        z.object({
          day: Day.optional(),
          rating: z.number().int().min(1).max(5).optional(),
          feedback: z.string().max(300).optional(),
        }),
      );
      return c.json(await rateOutfit(ctx, b.day ?? (await ctx.store.today()), b));
    });
    app.get("/api/style/outfits", async (c) => c.json(await listOutfits(ctx, listQuery(c))));

    // routines
    app.get("/api/style/routines", async (c) => c.json(await listRoutines(ctx, listQuery(c))));
    app.post("/api/style/routines", async (c) =>
      c.json(await addRoutine(ctx, await bodyOf(c, RoutineInput))),
    );
    app.patch("/api/style/routines/:id", async (c) =>
      c.json(await updateRoutine(ctx, intId(c.req.param("id")), await c.req.json())),
    );
    app.delete("/api/style/routines/:id", async (c) =>
      c.json(await deleteRoutine(ctx, intId(c.req.param("id")))),
    );
    app.post("/api/style/routines/:id/done", async (c) =>
      c.json(await routineDone(ctx, intId(c.req.param("id")), await ctx.store.today())),
    );
    app.post("/api/style/routines/karma", async (c) => {
      const b = await bodyOf(c, z.object({ day: Day.optional() }));
      return c.json(await ensureRoutineKarma(ctx, b.day ?? (await ctx.store.today())));
    });

    // skin products
    app.get("/api/style/products", async (c) => c.json(await listProducts(ctx, listQuery(c))));
    app.post("/api/style/products", async (c) => {
      const b = await bodyOf(c, ProductInput.partial().extend({ dataUrl: DataUrl.optional() }));
      const { dataUrl, ...rest } = b;
      if (dataUrl) return c.json(await addProductByPhoto(ctx, { dataUrl }));
      return c.json(await addProduct(ctx, ProductInput.parse(rest)));
    });
    app.patch("/api/style/products/:id", async (c) =>
      c.json(await updateProduct(ctx, intId(c.req.param("id")), await c.req.json())),
    );
    app.delete("/api/style/products/:id", async (c) =>
      c.json(await deleteProduct(ctx, intId(c.req.param("id")))),
    );
    app.get("/api/style/clashes", async (c) => c.json(await clashes(ctx)));

    // shopping
    app.get("/api/style/shopping", async (c) =>
      c.json(
        await listShopping(ctx, { ...listQuery(c), bought: c.req.query("bought") || undefined }),
      ),
    );
    app.post("/api/style/shopping", async (c) =>
      c.json(await addShopping(ctx, await bodyOf(c, ShopInput))),
    );
    app.post("/api/style/shopping/suggest", async (c) => c.json(await suggestShopping(ctx)));
    app.patch("/api/style/shopping/:id", async (c) =>
      c.json(await updateShopping(ctx, intId(c.req.param("id")), await c.req.json())),
    );
    app.delete("/api/style/shopping/:id", async (c) =>
      c.json(await deleteShopping(ctx, intId(c.req.param("id")))),
    );
    app.post("/api/style/shopping/:id/bought", async (c) => {
      const b = await bodyOf(
        c,
        z.object({
          price: z.number().nonnegative().optional(),
          name: z.string().max(120).optional(),
          type: z.enum(TYPES).optional(),
        }),
      );
      return c.json(await boughtShopping(ctx, intId(c.req.param("id")), b));
    });

    app.get("/api/style/setup", async (c) => c.json(await setupGaps(ctx)));
    app.post("/api/style/settings", async (c) =>
      c.json(await saveStyleSettings(ctx, await bodyOf(c, SettingsInput))),
    );
  },

  tools(s, ctx) {
    s.registerTool(
      "sarathi_photo_add",
      {
        description:
          "Add one of the user's photos from a local file (jpg/png/webp) for the style intake: face (front), face-side, hair, skin, body (full body), outfit, progress. Photos stay in Sārathi's store and go only to the vision/image model.",
        inputSchema: { path: z.string(), kind: PhotoKind, takenAt: z.string().optional() },
      },
      wrap(async (a: { path: string; kind: PhotoKind; takenAt?: string }) =>
        photoView(await addPhoto(ctx, a)),
      ),
    );
    s.registerTool(
      "sarathi_appearance_analyse",
      {
        description:
          "Read the newest face/hair/skin/body photos with the vision model: face shape, hair, skin, undertone, contrast, seasonal colour palette (best/neutrals/avoid hex swatches) and haircut ideas. Saves a new appearance version.",
        inputSchema: { photoIds: z.array(z.number().int()).optional() },
      },
      wrap(async (a: { photoIds?: number[] }) => analyseAppearance(ctx, a.photoIds)),
    );
    s.registerTool(
      "sarathi_appearance_set",
      {
        description: `Save the appearance yourself (e.g. after looking at the photos and talking): data {faceShape, hair, skin, undertone, contrast, eyeColour, haircuts[], notes} and the season (${SEASONS.map((x) => x.season).join(", ")}) with optional hex swatches. Merges over the last version.`,
        inputSchema: {
          data: z.record(z.string(), z.unknown()),
          season: z.string().optional(),
          best: z.array(z.string()).optional(),
          neutrals: z.array(z.string()).optional(),
          avoid: z.array(z.string()).optional(),
        },
      },
      wrap(
        async (a: {
          data: Record<string, unknown>;
          season?: string;
          best?: string[];
          neutrals?: string[];
          avoid?: string[];
        }) => saveAppearance(ctx, a.data, paletteFrom(a)),
      ),
    );
    s.registerTool(
      "sarathi_wardrobe_add",
      {
        description:
          "Add a piece of clothing: from a photo path (the vision model tags it; your fields override) or from fields alone. type: top, bottom, layer, shoes, ethnic, accessory; formality 1–5; occasions office, casual, gym, festive, formal, date, travel.",
        inputSchema: {
          path: z.string().optional(),
          name: z.string().optional(),
          type: z.enum(TYPES).optional(),
          colour: z.string().optional(),
          hex: z.string().optional(),
          fit: z.string().optional(),
          formality: z.number().int().optional(),
          seasons: z.array(z.string()).optional(),
          occasions: z.array(z.string()).optional(),
        },
      },
      wrap(async (a: Partial<z.infer<typeof ItemInput>> & { path?: string }) => {
        const { path, ...rest } = a;
        if (path) return addItemByPhoto(ctx, { path }, rest);
        return addItem(ctx, ItemInput.parse(rest));
      }),
    );
    s.registerTool(
      "sarathi_wardrobe",
      {
        description:
          "The wardrobe, searched and sorted (newest, oldest, name, name-desc, worn, last-worn), with the breakdown and gaps.",
        inputSchema: {
          q: z.string().optional(),
          type: z.string().optional(),
          sort: z.string().optional(),
        },
      },
      wrap(async (a: { q?: string; type?: string; sort?: string }) => ({
        items: await listItems(ctx, a),
        ...(await wardrobeReport(ctx)),
      })),
    );
    s.registerTool(
      "sarathi_routine_add",
      {
        description:
          'Add a skin-care, grooming or hair routine. slot am/pm (daily, become nitya karma) or weekly/monthly with every ("every 4 weeks" for a haircut). steps: [{step, productId?}] in order. Ask for the current routine first and keep what works.',
        inputSchema: {
          kind: z.enum(["skin", "grooming", "hair"]),
          name: z.string(),
          slot: z.enum(["am", "pm", "weekly", "monthly"]),
          steps: z.array(z.object({ step: z.string(), productId: z.number().int().optional() })),
          every: z.string().optional(),
          lastDone: Day.optional(),
        },
      },
      wrap(async (a: z.input<typeof RoutineInput>) => ({
        routine: await addRoutine(ctx, a),
        clashes: await clashes(ctx),
      })),
    );
    s.registerTool(
      "sarathi_product_add",
      {
        description:
          "Add a skin-care product: from a label photo path (the vision model reads name and ingredients) or fields (name, brand, role: cleanser/moisturiser/sunscreen/serum/retinoid/acid/toner…, ingredients[], opened, runsOut).",
        inputSchema: {
          path: z.string().optional(),
          name: z.string().optional(),
          brand: z.string().optional(),
          role: z.string().optional(),
          ingredients: z.array(z.string()).optional(),
          opened: Day.optional(),
          runsOut: Day.optional(),
        },
      },
      wrap(async (a: Partial<z.input<typeof ProductInput>> & { path?: string }) => {
        const { path, ...rest } = a;
        if (path) return addProductByPhoto(ctx, { path });
        return addProduct(ctx, ProductInput.parse(rest));
      }),
    );
    s.registerTool(
      "sarathi_style_status",
      {
        description:
          "The style coach at a glance: what the intake still needs, the appearance and palette, today's outfit, routines, skin-care clashes, products running out, the wardrobe breakdown and gaps.",
      },
      wrap(async () => {
        const o = await overview(ctx);
        const products = (await listProducts(ctx)).filter(
          (p) => p.expiry.status === "soon" || p.expiry.status === "expired",
        );
        return {
          ...o,
          photos: o.photos.length,
          productsToReplace: products.map((p) => ({ id: p.id, name: p.name, ...p.expiry })),
        };
      }),
    );
    s.registerTool(
      "sarathi_style_settings",
      {
        description:
          "Save the user's town (place, or lat/lon: for the weather), their usual week (officeDaysPerWeek, formalEventsPerMonth, gymDaysPerWeek, festiveEventsPerYear) and times (outfitAt, routineAmAt, routinePmAt as HH:MM).",
        inputSchema: SettingsInput.shape,
      },
      wrap(async (a: z.input<typeof SettingsInput>) => saveStyleSettings(ctx, a)),
    );
    s.registerTool(
      "sarathi_outfit",
      {
        description:
          "Choose (or re-choose) the outfit for a day from the weather, the occasion and what's clean.",
        inputSchema: { day: Day.optional(), occasion: Occ.optional() },
      },
      wrap(async (a: { day?: string; occasion?: Occasion }) =>
        outfitView(ctx, await pickOutfit(ctx, a.day ?? (await ctx.store.today()), a.occasion)),
      ),
    );
    s.registerTool(
      "sarathi_shopping_add",
      {
        description:
          "Add to the shopping list (item, why, category clothes/skin/gym/…, price in rupees, link, priority 1–5).",
        inputSchema: ShopInput.shape,
      },
      wrap(async (a: z.input<typeof ShopInput>) => addShopping(ctx, a)),
    );
  },

  actions: [
    {
      type: "wore_outfit",
      example: '{"type":"wore_outfit"}',
      when: "the user says they wore today's suggested outfit",
      schema: z.object({ type: z.literal("wore_outfit"), day: Day.optional() }),
      run: async (ctx, a) => {
        const { day } = a as { day?: string };
        const o = await woreOutfit(ctx, day ?? (await ctx.store.today()));
        return { text: o.text };
      },
    },
    {
      type: "rate_outfit",
      example: '{"type":"rate_outfit","rating":4,"feedback":"too warm by noon"}',
      when: "the user says how today's outfit felt (felt great, too warm, too cold)",
      schema: z.object({
        type: z.literal("rate_outfit"),
        rating: z.number().int().min(1).max(5).optional(),
        feedback: z.string().max(300).optional(),
      }),
      run: async (ctx, a) => {
        const { rating, feedback } = a as { rating?: number; feedback?: string };
        const o = await rateOutfit(ctx, await ctx.store.today(), { rating, feedback });
        return { rating: o.rating, feedback: o.feedback };
      },
    },
    {
      type: "add_shopping",
      example: '{"type":"add_shopping","item":"white sneakers","why":"only one pair","price":2500}',
      when: "the user wants to buy something (clothes, skin care, gym)",
      schema: z.object({
        type: z.literal("add_shopping"),
        item: z.string().min(1).max(160),
        why: z.string().max(300).optional(),
        category: z.string().max(30).optional(),
        price: z.number().nonnegative().optional(),
      }),
      run: async (ctx, a) => {
        const { type: _t, ...rest } = a as z.input<typeof ShopInput> & { type: string };
        const r = await addShopping(ctx, rest);
        return { id: r.id, item: r.item };
      },
    },
    {
      type: "routine_done",
      example: '{"type":"routine_done","name":"haircut"}',
      when: "the user did a grooming routine that isn't daily (haircut, beard trim, nails)",
      schema: z.object({ type: z.literal("routine_done"), name: z.string().min(1).max(60) }),
      run: async (ctx, a) => {
        const r = await routineDone(ctx, (a as { name: string }).name, await ctx.store.today());
        return { name: r.name, lastDone: r.lastDone };
      },
    },
    {
      type: "set_location",
      example: '{"type":"set_location","place":"Pune"}',
      when: "the user says which town they live in (for the weather)",
      schema: z.object({ type: z.literal("set_location"), place: z.string().min(2).max(80) }),
      run: async (ctx, a) => saveStyleSettings(ctx, { place: (a as { place: string }).place }),
    },
    {
      type: "laundry_done",
      example: '{"type":"laundry_done"}',
      when: "the user says the laundry is done (clothes are clean again)",
      schema: z.object({ type: z.literal("laundry_done") }),
      run: async (ctx) => laundryDone(ctx),
    },
  ],

  jobs: [
    {
      name: "outfit",
      setting: "outfitAt",
      fallback: "06:30",
      run: async (ctx) => {
        const day = await ctx.store.today();
        await ensureRoutineKarma(ctx, day).catch((e) =>
          ctx.log(`style: routine karma: ${String(e)}`),
        );
        const existing = await outfitOf(ctx, day);
        if (existing?.worn) return;
        const pieces = await listItems(ctx);
        if (!pieces.length) return;
        const o = await pickOutfit(ctx, day);
        const view = await outfitView(ctx, o);
        ctx.notify("Today's outfit", o.text);
        ctx.toPhone("outfit", view, 12 * 3600);
      },
    },
  ],

  async context(ctx, day) {
    const lines: string[] = [];
    const o = await outfitOf(ctx, day);
    if (o)
      lines.push(
        `Outfit for ${day}: ${o.text}${o.worn ? " (worn)" : ""}${o.feedback ? ` — "${o.feedback}"` : ""}`,
      );
    const rs = await routinesFor(ctx, day);
    if (rs.length) {
      lines.push(
        "Routines to put in the day as nitya karma (area style; AM right after waking, PM before sleep; weekly/monthly ones are due):",
      );
      for (const r of rs)
        lines.push(
          `- ${r.slot.toUpperCase()} ${r.name}: ${(r.steps as { step: string }[]).map((x) => x.step).join(" → ") || "(no steps yet)"}${r.every ? ` (every ${r.every.replace(/^every /, "")})` : ""}`,
        );
    }
    const cl = await clashes(ctx);
    if (cl.length)
      lines.push(`Skin-care issues to raise gently: ${cl.map((c) => c.text).join(" ")}`);
    const today = await ctx.store.today();
    const products = (await listProducts(ctx)).filter((p) => p.active);
    const out = products.filter(
      (p) =>
        productExpiry(p, today).status !== "ok" && productExpiry(p, today).status !== "unknown",
    );
    if (out.length)
      lines.push(
        `Products to replace: ${out.map((p) => `${p.name} (${p.expiry.status}, ${p.expiry.until})`).join(", ")}`,
      );
    const pal = await currentPalette(ctx);
    if (pal) lines.push(`Colour palette: ${pal.season} (${pal.words})`);
    const gaps = await setupGaps(ctx);
    if (gaps.length) lines.push(`Style intake still needs (ask one at a time): ${gaps.join("; ")}`);
    return lines.length ? lines.join("\n") : null;
  },

  cli(program, withCtx) {
    program
      .command("outfit")
      .description("today's outfit (chosen now if there's none yet)")
      .option("--again", "choose again")
      .action(
        withCtx(async (ctx: Ctx, opts: { again?: boolean }) => {
          const day = await ctx.store.today();
          let o = await outfitOf(ctx, day);
          if (!o || opts.again) o = await pickOutfit(ctx, day);
          console.log(o.text);
          const why = (o.weather as { why?: string[] } | null)?.why;
          if (why?.length) console.log(`  ${why.join(" · ")}`);
        }),
      );
  },
};
