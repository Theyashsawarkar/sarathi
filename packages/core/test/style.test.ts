import { describe, expect, it } from "vitest";
import {
  activesOf,
  breakdown,
  chooseOutfit,
  colourDistance,
  everyDays,
  feelOf,
  isDue,
  occasionOf,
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
} from "../src/index.js";

const piece = (p: Partial<Piece> & { id: number; type: string }): Piece => ({
  name: `piece ${p.id}`,
  colour: null,
  formality: 2,
  seasons: [],
  occasions: ["casual"],
  paletteFit: null,
  wornCount: 0,
  lastWorn: null,
  state: "clean",
  ...p,
});

describe("palette", () => {
  it("has twelve seasons with hex swatches", () => {
    expect(SEASONS).toHaveLength(12);
    for (const s of SEASONS)
      for (const c of [...s.best, ...s.neutrals, ...s.avoid]) expect(c).toMatch(/^#[0-9A-F]{6}$/i);
    expect(paletteFor("deep autumn")?.words).toBe("warm, deep, muted");
  });
  it("measures colours like the eye", () => {
    expect(colourDistance("#000000", "#000")).toBe(0);
    expect(colourDistance("#FF0000", "#FE0000")).toBeLessThan(2);
    expect(colourDistance("#FF0000", "#00FF00")).toBeGreaterThan(50);
    expect(colourDistance("nope", "#fff")).toBe(Number.POSITIVE_INFINITY);
  });
  it("sorts a colour into in, neutral and off", () => {
    const p = paletteFor("Deep Autumn")!;
    expect(paletteFit({ hex: "#355E3B" }, p)).toBe("in");
    expect(paletteFit({ hex: "#1C1C1C" }, p)).toBe("neutral");
    expect(paletteFit({ hex: "#FFB6C1" }, p)).toBe("off");
    expect(paletteFit({ name: "navy" }, p)).toBe("neutral");
    // grey is a neutral even when its hex sits near a colour to avoid
    expect(paletteFit({ hex: "#C0C0C0", name: "grey" }, p)).toBe("neutral");
    expect(paletteFit({ name: "pink" }, p)).toBeNull();
    expect(paletteFit({ hex: "#355E3B" }, null)).toBeNull();
  });
});

describe("wardrobe", () => {
  const items = [
    piece({ id: 1, type: "top", paletteFit: "in", wornCount: 4, occasions: ["office"] }),
    piece({ id: 2, type: "top", paletteFit: "off" }),
    piece({ id: 3, type: "bottom", paletteFit: "neutral", wornCount: 1 }),
    piece({ id: 4, type: "shoes", state: "gone" }),
  ];
  it("breaks it down, leaving out what's gone", () => {
    const b = breakdown(items);
    expect(b.total).toBe(3);
    expect(b.byType).toEqual({ top: 2, bottom: 1 });
    expect(b.byPaletteFit).toEqual({ in: 1, off: 1, neutral: 1 });
    expect(b.mostWorn).toEqual([1, 3]);
    expect(b.neverWorn).toEqual([2]);
  });
  it("finds the gaps for the life it serves, most needed first", () => {
    const g = wardrobeGaps(items, {
      officeDaysPerWeek: 5,
      formalEventsPerMonth: 6,
      gymDaysPerWeek: 3,
    });
    const keys = g.map((x) => x.key);
    expect(keys).toContain("formal-shoes");
    expect(keys).toContain("gym");
    expect(keys[0]).toBe("bottoms"); // priority 1, then key order
    expect(g.find((x) => x.key === "formal")!.why).toContain("6 formal events a month");
    for (let i = 1; i < g.length; i++)
      expect(g[i]!.priority).toBeGreaterThanOrEqual(g[i - 1]!.priority);
  });
  it("ranks shopping within the budget", () => {
    const g = wardrobeGaps(items);
    const r = rankShopping(g, 2500_00);
    const spent = r.filter((x) => x.inBudget).reduce((s, x) => s + x.pricePaise, 0);
    expect(spent).toBeLessThanOrEqual(2500_00);
    expect(r.some((x) => !x.inBudget)).toBe(true);
    expect(rankShopping(g, null).every((x) => x.inBudget)).toBe(true);
  });
});

describe("today's outfit", () => {
  const today = "2026-11-30";
  const ward = [
    piece({ id: 1, name: "navy overshirt", type: "layer", seasons: ["winter"] }),
    piece({
      id: 2,
      name: "white oxford",
      type: "top",
      formality: 3,
      occasions: ["office"],
      paletteFit: "neutral",
    }),
    piece({
      id: 3,
      name: "olive tee",
      type: "top",
      formality: 2,
      paletteFit: "in",
      lastWorn: "2026-11-29",
    }),
    piece({
      id: 4,
      name: "grey chinos",
      type: "bottom",
      formality: 3,
      occasions: ["office", "casual"],
    }),
    piece({ id: 5, name: "white sneakers", type: "shoes" }),
    piece({ id: 6, name: "gym shorts", type: "bottom", formality: 1, occasions: ["gym"] }),
    piece({ id: 7, name: "maroon kurta", type: "ethnic", formality: 4, occasions: ["festive"] }),
    piece({ id: 8, name: "black jeans", type: "bottom", state: "laundry" }),
  ];
  it("knows how the day feels", () => {
    expect(feelOf({ tMax: 34, tMin: 25, rainChance: 0 })).toBe("hot");
    expect(feelOf({ tMax: 15, tMin: 8, rainChance: 0 })).toBe("cool");
  });
  it("reads the occasion from the day", () => {
    expect(occasionOf(["Client call at 3", "Gym"])).toBe("office");
    expect(occasionOf(["Diwali puja at home"])).toBe("festive");
    expect(occasionOf(["Read 20 pages"])).toBe("casual");
  });
  it("dresses a hot office day without a layer, skipping what's in the wash", () => {
    const o = chooseOutfit({
      items: ward,
      weather: { tMax: 31, tMin: 22, rainChance: 10 },
      occasion: "office",
      today,
    });
    expect(o.itemIds).toEqual([2, 4, 5]);
    expect(o.text).toBe("white oxford + grey chinos + white sneakers: 31°C");
    expect(o.why[0]).toBe("31°C high, 22°C low");
  });
  it("adds a layer when it's cool, but not for someone who runs warm", () => {
    const cool = { tMax: 16, tMin: 9, rainChance: 0 };
    expect(
      chooseOutfit({ items: ward, weather: cool, occasion: "casual", today }).itemIds,
    ).toContain(1);
    expect(
      chooseOutfit({ items: ward, weather: cool, occasion: "casual", today, runsWarm: true })
        .itemIds,
    ).not.toContain(1);
  });
  it("avoids what was worn yesterday and picks ethnic for a festival", () => {
    const o = chooseOutfit({ items: ward, weather: null, occasion: "casual", today });
    expect(o.itemIds).not.toContain(3);
    expect(
      chooseOutfit({ items: ward, weather: null, occasion: "festive", today }).itemIds[0],
    ).toBe(7);
  });
  it("says what's missing", () => {
    const o = chooseOutfit({ items: [ward[1]!], weather: null, occasion: "office", today });
    expect(o.missing).toEqual(["bottom", "shoes"]);
    expect(chooseOutfit({ items: [], weather: null, occasion: "office", today }).text).toMatch(
      /Nothing clean/,
    );
  });
  it("learns from feedback", () => {
    expect(runsWarm(["felt great", "too warm", "Too hot by noon"])).toBe(true);
    expect(runsWarm(["too cold", null])).toBe(false);
  });
});

describe("skin care", () => {
  const P = [
    { id: 1, name: "Glycolic toner", role: "acid", ingredients: ["glycolic acid 7%"] },
    { id: 2, name: "BHA liquid", role: "acid", ingredients: ["Salicylic Acid"] },
    { id: 3, name: "Night cream", role: "retinoid", ingredients: ["retinol 0.3%"] },
    { id: 4, name: "Gel sunscreen", role: "sunscreen", ingredients: ["zinc oxide"] },
    { id: 5, name: "Cleanser", role: "cleanser", ingredients: ["glycerin"] },
  ];
  it("reads actives", () => {
    expect(activesOf(P[0]!)).toEqual(["aha"]);
    expect(activesOf(P[3]!)).toEqual(["spf"]);
  });
  it("flags two exfoliants, a retinoid with an acid and no sunscreen", () => {
    const c = skinClashes(
      [
        {
          id: 1,
          name: "skin care",
          kind: "skin",
          slot: "am",
          steps: [{ step: "cleanse", productId: 5 }],
        },
        {
          id: 2,
          name: "skin care",
          kind: "skin",
          slot: "pm",
          steps: [
            { step: "tone", productId: 1 },
            { step: "exfoliate", productId: 2 },
            { step: "treat", productId: 3 },
          ],
        },
      ],
      P,
    );
    const t = c.map((x) => x.text).join("\n");
    expect(t).toMatch(/Two exfoliants .*PM/);
    expect(t).toMatch(/retinoid with an acid/);
    expect(t).toMatch(/No sunscreen in the morning/);
  });
  it("is quiet for a sound routine", () => {
    const c = skinClashes(
      [
        {
          id: 1,
          name: "s",
          kind: "skin",
          slot: "am",
          steps: [
            { step: "cleanse", productId: 5 },
            { step: "sunscreen", productId: 4 },
          ],
        },
        { id: 2, name: "s", kind: "skin", slot: "pm", steps: [{ step: "retinol", productId: 3 }] },
      ],
      P,
    );
    expect(c).toEqual([]);
  });
  it("flags an acid in the morning with no sunscreen, by step name too", () => {
    const c = skinClashes(
      [{ id: 1, name: "s", kind: "skin", slot: "am", steps: [{ step: "salicylic acid wash" }] }],
      [],
    );
    expect(c.map((x) => x.level)).toEqual(["bad", "bad"]);
  });
  it("knows when products run out", () => {
    expect(productExpiry({ ...P[3]!, opened: "2025-10-01" }, "2026-11-30").status).toBe("expired");
    expect(productExpiry({ ...P[4]!, opened: "2025-12-10" }, "2026-11-30")).toEqual({
      until: "2026-12-10",
      status: "soon",
    });
    expect(
      productExpiry(
        { id: 9, name: "Vitamin C serum", role: "serum", ingredients: [], opened: "2026-11-01" },
        "2026-11-30",
      ).until,
    ).toBe("2027-02-01");
    expect(productExpiry(P[0]!, "2026-11-30").status).toBe("unknown");
  });
});

describe("grooming", () => {
  it("reads how often", () => {
    expect(everyDays("every 4 weeks")).toBe(28);
    expect(everyDays("monthly")).toBe(30);
    expect(everyDays("10 days")).toBe(10);
    expect(everyDays("whenever")).toBeNull();
  });
  it("knows when a haircut is due", () => {
    const r = { slot: "monthly", every: "every 4 weeks", lastDone: "2026-11-01" };
    expect(isDue(r, "2026-11-28")).toBe(false);
    expect(isDue(r, "2026-11-29")).toBe(true);
    expect(isDue({ ...r, lastDone: null }, "2026-11-01")).toBe(true);
  });
  it("names a routine as one karma", () => {
    expect(
      routineTitle({
        name: "skin care",
        slot: "am",
        steps: [{ step: "cleanser" }, { step: "sunscreen" }],
      }),
    ).toBe("AM skin care: cleanser → sunscreen");
  });
});
