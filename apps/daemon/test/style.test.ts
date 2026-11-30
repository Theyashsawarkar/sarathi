/**
 * The style coach and Darśana against the sarathi_test_style database, with a
 * fake model and a fake Open-Meteo (no network). Made-up person and data only.
 */
import { existsSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ensureRoutineKarma } from "../src/features/style/data.js";
import { harness, PNG, systemOf, testUrl } from "./helpers-style.js";

const url = testUrl();
const d = describe.skipIf(!url);

let nextPiece: Record<string, unknown> = {};
const h = harness((job, req) => {
  const sys = systemOf(req);
  if (sys.includes("personal stylist"))
    return {
      faceShape: "oval",
      hair: { type: "wavy", density: "thick", colour: "dark brown" },
      skin: { type: "combination", concerns: ["tan"], tone: "medium" },
      undertone: "warm",
      contrast: "medium",
      season: "Deep Autumn",
      best: ["#355E3B", "nope", "8B0000"],
      haircuts: [{ name: "textured crop", tellBarber: "short sides, 2 on the clipper" }],
    };
  if (sys.includes("wardrobe app")) return nextPiece;
  if (sys.includes("label"))
    return {
      name: "Daily Gel Sunscreen",
      brand: "Madeup",
      role: "sunscreen",
      ingredients: ["Zinc Oxide", "Glycerin"],
    };
  return { job };
});

d("style", () => {
  beforeAll(() => h.setup(url!), 180_000);
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  it("saves photos, reads the appearance and palette, and serves the file", async () => {
    const p = await h.req("POST", "/api/style/photos", { dataUrl: PNG, kind: "face" });
    expect(p.status).toBe(200);
    expect(p.json.url).toBe(`/api/style/photos/${p.json.id}/file`);
    const file = await h.app.request(p.json.url, { headers: { host: "127.0.0.1" } });
    expect(file.headers.get("content-type")).toBe("image/png");
    expect(
      (
        await h.req("POST", "/api/style/photos", {
          dataUrl: "data:text/plain;base64,aGk=",
          kind: "face",
        })
      ).status,
    ).toBe(400);

    const a = await h.req("POST", "/api/style/appearance/analyse", {});
    expect(a.status).toBe(200);
    expect(a.json.data.faceShape).toBe("oval");
    // bad hexes dropped, good ones kept; missing lists come from the season's preset
    expect(a.json.palette.best).toEqual(["#355E3B", "#8B0000"]);
    expect(a.json.palette.neutrals.length).toBe(4);
    expect(a.json.photoIds).toEqual([p.json.id]);
    // the photo went only to the vision job, as an image
    const parts = h.calls[0]!.req.messages[1]!.content as { type: string; url?: string }[];
    expect(parts.some((x) => x.type === "image" && x.url?.startsWith("data:image/png"))).toBe(true);
  });

  it("says plainly what's missing before an analysis", async () => {
    const r = await h.req("POST", "/api/style/appearance/analyse", {});
    expect(r.status).toBe(500);
    expect(r.json.error).toMatch(/add a face photo first/);
    const g = (await h.req("GET", "/api/style/setup")).json as string[];
    expect(g.join("\n")).toMatch(/town/);
    expect(g.join("\n")).toMatch(/wardrobe \(0 pieces/);
  });

  it("tags wardrobe pieces by photo, sorts them by the palette, searches and sorts", async () => {
    await h.req("POST", "/api/style/appearance", {
      data: { faceShape: "square" },
      season: "Deep Autumn",
    });
    nextPiece = {
      name: "olive overshirt",
      type: "layer",
      colour: "olive",
      hex: "#355E3B",
      formality: 3,
      seasons: ["winter"],
      occasions: ["casual", "office", "party"],
    };
    const a = await h.req("POST", "/api/style/wardrobe", { dataUrl: PNG });
    expect(a.json).toMatchObject({
      name: "olive overshirt",
      type: "layer",
      paletteFit: "in",
      occasions: ["casual", "office"],
    });
    expect(a.json.photoId).toBeGreaterThan(0);
    await h.req("POST", "/api/style/wardrobe", {
      name: "Pink polo",
      type: "top",
      hex: "#FFB6C1",
      colour: "pink",
    });
    await h.req("POST", "/api/style/wardrobe", {
      name: "Navy chinos",
      type: "bottom",
      colour: "navy",
    });

    const all = (await h.req("GET", "/api/style/wardrobe?sort=name")).json;
    expect(all.map((x: { name: string }) => x.name)).toEqual([
      "Navy chinos",
      "olive overshirt",
      "Pink polo",
    ]);
    expect(all.find((x: { name: string }) => x.name === "Pink polo").paletteFit).toBe("off");
    expect(all.find((x: { name: string }) => x.name === "Navy chinos").paletteFit).toBe("neutral");
    expect((await h.req("GET", "/api/style/wardrobe?sort=name-desc")).json[0].name).toBe(
      "Pink polo",
    );
    expect((await h.req("GET", "/api/style/wardrobe?q=OVERSHIRT%20olive")).json).toHaveLength(1);
    expect((await h.req("GET", "/api/style/wardrobe?q=olive&type=top")).json).toHaveLength(0);
    expect(
      (await h.req("GET", "/api/style/wardrobe?fit=off")).json.map((x: { name: string }) => x.name),
    ).toEqual(["Pink polo"]);

    const b = (await h.req("GET", "/api/style/breakdown")).json;
    expect(b.breakdown.total).toBe(3);
    expect(b.gaps.map((g: { key: string }) => g.key)).toContain("shoes");

    // a new palette re-sorts the wardrobe
    await h.req("POST", "/api/style/appearance", {
      data: {},
      season: "True Winter",
      best: ["#FFB6C1"],
    });
    expect(
      (await h.req("GET", "/api/style/wardrobe?fit=in")).json.map((x: { name: string }) => x.name),
    ).toContain("Pink polo");
  });

  it("chooses today's outfit from the weather and the day, then learns from wearing and feedback", async () => {
    const s = await h.req("POST", "/api/style/settings", { place: "Pune", officeDaysPerWeek: 5 });
    expect(s.json.location).toMatchObject({ lat: 18.52, name: "Pune, India" });
    for (const p of [
      { name: "White oxford", type: "top", formality: 3, occasions: ["office"] },
      { name: "Grey tee", type: "top", formality: 2 },
      { name: "Grey chinos", type: "bottom", formality: 3, occasions: ["office"] },
      { name: "White sneakers", type: "shoes" },
      { name: "Navy overshirt", type: "layer", seasons: ["winter"] },
    ])
      await h.req("POST", "/api/style/wardrobe", p);
    await h.store.addKarma("2026-11-30", { area: "career", title: "Client call at 3" });
    const o = await h.req("POST", "/api/style/outfit", {});
    expect(o.json.occasion).toBe("office");
    expect(o.json.text).toBe("White oxford + Grey chinos + White sneakers: 31°C");
    expect(o.json.items.map((i: { name: string }) => i.name)).toEqual([
      "White oxford",
      "Grey chinos",
      "White sneakers",
    ]);
    expect(o.json.weather.why[0]).toBe("31°C high, 22°C low");

    const w = await h.req("POST", "/api/style/outfit/wore", {});
    expect(w.json.worn).toBe(true);
    const shirt = (await h.req("GET", "/api/style/wardrobe?q=oxford")).json[0];
    expect(shirt).toMatchObject({ wornCount: 1, lastWorn: "2026-11-30", state: "laundry" });
    // wearing twice doesn't count twice
    await h.req("POST", "/api/style/outfit/wore", {});
    expect((await h.req("GET", "/api/style/wardrobe?q=oxford")).json[0].wornCount).toBe(1);

    await h.req("POST", "/api/style/outfit/rate", { rating: 3, feedback: "too warm by noon" });
    // the next cool day, no layer for someone who ran warm; the shirt's in the wash
    h.clock = new Date("2026-12-01T09:00:00+05:30");
    h.weather = { tMax: 16, tMin: 9, rain: 0 };
    const next = await h.req("POST", "/api/style/outfit", { occasion: "casual" });
    expect(next.json.text).not.toMatch(/overshirt|oxford/i);
    h.weather = { tMax: 31, tMin: 22, rain: 10 };
    expect((await h.req("POST", "/api/style/wardrobe/clean", {})).json.clean).toBe(1);
    expect((await h.req("GET", "/api/style/outfits?q=oxford")).json).toHaveLength(1);
  });

  it("flags skin-care clashes, reads labels, tracks expiry and turns routines into nitya karma", async () => {
    const acid = (
      await h.req("POST", "/api/style/products", {
        name: "Glycolic toner",
        role: "acid",
        ingredients: ["glycolic acid"],
        opened: "2025-11-01",
      })
    ).json;
    const retinol = (
      await h.req("POST", "/api/style/products", {
        name: "Retinol serum",
        role: "retinoid",
        ingredients: ["retinol"],
      })
    ).json;
    const sun = (await h.req("POST", "/api/style/products", { dataUrl: PNG })).json;
    expect(sun).toMatchObject({
      name: "Daily Gel Sunscreen",
      role: "sunscreen",
      ingredients: ["Zinc Oxide", "Glycerin"],
    });

    await h.req("POST", "/api/style/routines", {
      kind: "skin",
      name: "skin care",
      slot: "am",
      steps: [{ step: "cleanser" }],
    });
    await h.req("POST", "/api/style/routines", {
      kind: "skin",
      name: "skin care",
      slot: "pm",
      steps: [
        { step: "toner", productId: acid.id },
        { step: "serum", productId: retinol.id },
      ],
    });
    await h.req("POST", "/api/style/routines", {
      kind: "grooming",
      name: "haircut",
      slot: "monthly",
      every: "every 4 weeks",
      lastDone: "2026-10-20",
      steps: [],
    });
    const cl = (await h.req("GET", "/api/style/clashes")).json
      .map((c: { text: string }) => c.text)
      .join("\n");
    expect(cl).toMatch(/retinoid with an acid/);
    expect(cl).toMatch(/No sunscreen in the morning/);

    const prods = (await h.req("GET", "/api/style/products?sort=expiry")).json;
    expect(prods[0]).toMatchObject({
      name: "Glycolic toner",
      expiry: { status: "expired", until: "2026-11-01" },
    });
    expect((await h.req("GET", "/api/style/products?q=ZINC")).json).toHaveLength(1);

    // the planner forgot them: the morning adds the AM and PM routines and the due haircut, once
    await h.store.addKarma("2026-11-30", { area: "body", title: "Walk 30 minutes" });
    const added = await ensureRoutineKarma(h.ctx(), "2026-11-30");
    expect(added.map((k) => k.title)).toEqual([
      "AM skin care: cleanser",
      "PM skin care: toner → serum",
      "haircut",
    ]);
    expect(added.every((k) => k.kind === "nitya" && k.area === "style")).toBe(true);
    expect(await ensureRoutineKarma(h.ctx(), "2026-11-30")).toEqual([]);

    const ctxText = await import("../src/features/style.js").then((m) =>
      m.style.context!(h.ctx(), "2026-11-30"),
    );
    expect(ctxText).toMatch(/nitya karma/);
    expect(ctxText).toMatch(/AM skin care: cleanser/);
    expect(ctxText).toMatch(/Products to replace: Glycolic toner/);

    await h.req("POST", "/api/style/routines/3/done", {});
    expect((await h.req("GET", "/api/style/routines?q=haircut")).json[0].lastDone).toBe(
      "2026-11-30",
    );
  });

  it("ranks shopping within the clothes budget; buying adds a piece and an expense", async () => {
    await h.store.setBudget({ month: "2026-11", kind: "flex", category: "clothes", amount: 4000 });
    const s = (await h.req("POST", "/api/style/shopping/suggest", {})).json;
    expect(s.budgetLeftPaise).toBe(400000);
    expect(s.added.length).toBeGreaterThan(2);
    expect(
      s.added.some((r: { why: string }) => r.why.includes("over this month's clothes budget")),
    ).toBe(true);
    // suggesting again doesn't double
    expect((await h.req("POST", "/api/style/shopping/suggest", {})).json.added).toHaveLength(0);

    const mine = (
      await h.req("POST", "/api/style/shopping", {
        item: "White leather sneakers",
        price: 2499,
        link: "https://example.com/shoe",
      })
    ).json;
    const b = (await h.req("POST", `/api/style/shopping/${mine.id}/bought`, { price: 2299 })).json;
    expect(b.piece).toMatchObject({ name: "White leather sneakers", type: "shoes" });
    expect(b.expense).toMatchObject({ amountPaise: 229900, category: "clothes" });
    const open = (await h.req("GET", "/api/style/shopping?bought=no&sort=name")).json;
    expect(open.some((r: { id: number }) => r.id === mine.id)).toBe(false);
    expect((await h.req("GET", "/api/style/shopping?bought=yes")).json).toHaveLength(1);
    expect(
      (await h.req("GET", "/api/style/shopping?q=sneakers%20WHITE&bought=all")).json.length,
    ).toBeGreaterThan(0);
  });

  it("chat actions: wore, rated, shopping, location", async () => {
    const { style } = await import("../src/features/style.js");
    const act = (t: string) => style.actions!.find((a) => a.type === t)!;
    await h.req("POST", "/api/style/wardrobe", { name: "Grey tee", type: "top" });
    expect(act("wore_outfit").schema.safeParse({ type: "wore_outfit" }).success).toBe(true);
    await act("wore_outfit").run(h.ctx(), { type: "wore_outfit" });
    await act("rate_outfit").run(h.ctx(), {
      type: "rate_outfit",
      feedback: "felt great",
      rating: 5,
    });
    const o = (await h.req("GET", "/api/style/outfit")).json;
    expect(o).toMatchObject({ worn: true, rating: 5, feedback: "felt great" });
    await act("add_shopping").run(h.ctx(), {
      type: "add_shopping",
      item: "Black belt",
      price: 700,
    });
    expect((await h.req("GET", "/api/style/shopping")).json[0]).toMatchObject({
      item: "Black belt",
      pricePaise: 70000,
    });
    await act("set_location").run(h.ctx(), { type: "set_location", place: "Pune" });
    expect((await h.store.user()).settings.location).toMatchObject({ lat: 18.52 });
  });
});

d("darsana", () => {
  beforeAll(() => h.setup(url!), 180_000);
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  it("explains what it needs, then imagines the future self at a healthy pace", async () => {
    const r = await h.req("POST", "/api/darsana/future", { weeks: 16 });
    expect(r.json.error).toMatch(/full-body photo/);
    expect((await h.req("POST", "/api/darsana/future", { weeks: 3 })).status).toBe(400);

    await h.req("POST", "/api/style/photos", { dataUrl: PNG, kind: "body" });
    await h.req("POST", "/api/style/photos", { dataUrl: PNG, kind: "face" });
    await h.req("POST", "/api/food/body", {
      sex: "male",
      age: 29,
      heightCm: 176,
      weightKg: 84,
      goalKg: 74,
    });
    const f = await h.req("POST", "/api/darsana/future", { weeks: 16 });
    expect(f.status).toBe(200);
    expect(f.json).toMatchObject({
      kind: "future",
      label: "imagined",
      costUsd: 0.04,
      provider: "fake",
    });
    expect(f.json.data.numbers).toMatchObject({ fromKg: 84, toKg: 76, perWeekKg: 0.5 });
    expect(f.json.prompt).toMatch(/84 kg to about 76 kg/);
    expect(f.json.prompt).toMatch(/Never an extreme/);
    const img = await h.app.request(f.json.url, { headers: { host: "127.0.0.1" } });
    expect(img.status).toBe(200);
    const call = h.calls.at(-1)!;
    expect(call.req.wantImages).toBe(true);
    expect(
      (call.req.messages[0]!.content as { type: string }[]).filter((p) => p.type === "image"),
    ).toHaveLength(2);

    const cmp = (await h.req("GET", "/api/darsana/compare")).json;
    expect(cmp.before.kind).toBe("body");
    expect(cmp.imagined.id).toBe(f.json.id);
    expect((await h.req("GET", "/api/darsana/spent")).json).toEqual({ images: 1, usd: 0.04 });
    const calls = await h.store.calls();
    expect(calls[0]).toMatchObject({ job: "image", ok: true, costUsd: 0.04 });
  });

  it("tries on a shopping item and shows a haircut, saved and searchable", async () => {
    await h.req("POST", "/api/style/photos", { dataUrl: PNG, kind: "body" });
    await h.req("POST", "/api/style/photos", { dataUrl: PNG, kind: "face" });
    const shop = (await h.req("POST", "/api/style/shopping", { item: "Rust overshirt" })).json;
    const t = await h.req("POST", "/api/darsana/try-on", { shoppingId: shop.id });
    expect(t.json).toMatchObject({
      kind: "try-on",
      label: "imagined",
      data: { pieces: ["Rust overshirt"] },
    });
    const c = await h.req("POST", "/api/darsana/haircut", {
      style: "textured crop",
      view: "side",
      tellBarber: "2 on the sides",
    });
    expect(c.json).toMatchObject({
      kind: "haircut",
      data: { view: "side", style: "textured crop" },
    });
    expect(existsSync(`${process.env.XDG_DATA_HOME}/sarathi/images`)).toBe(true);

    const list = (await h.req("GET", "/api/darsana/images?q=CROP%20textured")).json;
    expect(list.map((x: { kind: string }) => x.kind)).toEqual(["haircut"]);
    expect((await h.req("GET", "/api/darsana/images?sort=oldest")).json[0].kind).toBe("try-on");
    await h.req("PATCH", `/api/darsana/images/${c.json.id}`, { kept: false });
    expect((await h.req("GET", "/api/darsana/images")).json).toHaveLength(1);
    expect((await h.req("GET", "/api/darsana/images?kept=all")).json).toHaveLength(2);
  });
});
