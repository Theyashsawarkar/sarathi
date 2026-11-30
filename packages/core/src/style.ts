/**
 * Pure logic for the style coach: the seasonal palettes, how well a colour
 * fits one, the wardrobe breakdown and its gaps, picking today's outfit from
 * the weather, the occasion and what was worn lately, skin-care clashes,
 * product expiry, when a grooming routine is due, and the shopping list's
 * ranking. No I/O: the daemon feeds it rows.
 */
import { addDays } from "./punya.js";

// ───────────── colours and palettes ─────────────

export interface Palette {
  season: string;
  /** a few words: "warm, deep, muted" */
  words: string;
  best: string[];
  neutrals: string[];
  avoid: string[];
}

/** The twelve seasonal palettes, a few swatches each (a starting point the vision model refines). */
export const SEASONS: Palette[] = [
  {
    season: "Bright Spring",
    words: "warm, clear, bright",
    best: ["#FF6F61", "#FFB000", "#00A86B", "#1E90FF", "#FF4F81", "#40E0D0"],
    neutrals: ["#F5F0E1", "#2F4F6F", "#C2B280", "#36454F"],
    avoid: ["#6E6E6E", "#8B7D7B", "#B0A8B9", "#4B3B47"],
  },
  {
    season: "True Spring",
    words: "warm, clear, light to medium",
    best: ["#FF7F50", "#FFC72C", "#7CB342", "#29B6F6", "#F06292", "#26A69A"],
    neutrals: ["#FFF8E7", "#C19A6B", "#1F3A5F", "#8B6B4A"],
    avoid: ["#000000", "#6A5ACD", "#708090", "#800020"],
  },
  {
    season: "Light Spring",
    words: "warm, light, clear",
    best: ["#FFB7A5", "#FFE08A", "#A8E6CF", "#87CEEB", "#F8A5C2", "#98D8C8"],
    neutrals: ["#FAF3E0", "#D2B48C", "#B0C4DE", "#8C7B6B"],
    avoid: ["#000000", "#4B0082", "#556B2F", "#5C4033"],
  },
  {
    season: "Light Summer",
    words: "cool, light, soft",
    best: ["#AEC6CF", "#F4C2C2", "#B39EB5", "#98D7C2", "#C3B1E1", "#89CFF0"],
    neutrals: ["#F0F0F5", "#A9A9B8", "#6E7F99", "#BDB5AA"],
    avoid: ["#FF4500", "#000000", "#FFD700", "#8B4513"],
  },
  {
    season: "True Summer",
    words: "cool, soft, medium",
    best: ["#6A8CAF", "#C27BA0", "#7FA6A1", "#9A8FBF", "#D47F8D", "#5F9EA0"],
    neutrals: ["#E8E8EE", "#8E9AAF", "#4A5568", "#A39E93"],
    avoid: ["#FF8C00", "#FFD700", "#8B4513", "#000000"],
  },
  {
    season: "Soft Summer",
    words: "cool-neutral, muted, medium",
    best: ["#8FA3AD", "#B5838D", "#7D9D8C", "#9C8AA5", "#6D8299", "#C9A9A6"],
    neutrals: ["#D8D3CD", "#8B8589", "#5B6770", "#A59E93"],
    avoid: ["#FF0000", "#FFA500", "#000000", "#FFFF00"],
  },
  {
    season: "Soft Autumn",
    words: "warm-neutral, muted, medium",
    best: ["#A67B5B", "#8F9779", "#C08081", "#6B8E8E", "#D2A679", "#7E6B8F"],
    neutrals: ["#EFE6D8", "#B5A48B", "#6F5E53", "#4E5B53"],
    avoid: ["#000000", "#FF1493", "#00BFFF", "#FFFFFF"],
  },
  {
    season: "True Autumn",
    words: "warm, rich, medium",
    best: ["#C1440E", "#D4A017", "#556B2F", "#008080", "#8B4513", "#B7410E"],
    neutrals: ["#F3E5AB", "#A0785A", "#5C4033", "#3B3C36"],
    avoid: ["#FF69B4", "#E6E6FA", "#000000", "#C0C0C0"],
  },
  {
    season: "Deep Autumn",
    words: "warm, deep, muted",
    best: ["#7B3F00", "#B8860B", "#355E3B", "#006D6F", "#8B0000", "#C46210"],
    neutrals: ["#EDE0C8", "#6B4F3A", "#2F3B2F", "#1C1C1C"],
    avoid: ["#FFB6C1", "#E0FFFF", "#D8BFD8", "#C0C0C0"],
  },
  {
    season: "Deep Winter",
    words: "cool, deep, clear",
    best: ["#8B0A50", "#00416A", "#006A4E", "#4B0082", "#B22222", "#008B8B"],
    neutrals: ["#FFFFFF", "#2F2F2F", "#1B1F3B", "#5A5A5A"],
    avoid: ["#F5DEB3", "#FFDAB9", "#D2B48C", "#E9967A"],
  },
  {
    season: "True Winter",
    words: "cool, clear, high contrast",
    best: ["#DC143C", "#0047AB", "#009B77", "#8E4585", "#E0115F", "#00CED1"],
    neutrals: ["#FFFFFF", "#000000", "#36454F", "#1C2841"],
    avoid: ["#DAA520", "#CD853F", "#F5DEB3", "#808000"],
  },
  {
    season: "Bright Winter",
    words: "cool-neutral, bright, clear",
    best: ["#FF0080", "#0066FF", "#00C78C", "#9400D3", "#FF2400", "#00FFFF"],
    neutrals: ["#FFFFFF", "#000000", "#2C3E50", "#7F8C8D"],
    avoid: ["#C2B280", "#BC8F8F", "#8B7D6B", "#D2B48C"],
  },
];

export function paletteFor(season: string | null | undefined): Palette | null {
  if (!season) return null;
  const s = season.toLowerCase().trim();
  return SEASONS.find((p) => p.season.toLowerCase() === s) ?? null;
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
export const isHex = (s: string) => HEX.test(s.trim());

export function hexToRgb(hex: string): [number, number, number] | null {
  const m = HEX.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = Number.parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** CIE Lab, for colour distances that look right to the eye. */
function lab([r, g, b]: [number, number, number]): [number, number, number] {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

/** Distance between two hex colours (ΔE76); Infinity when either isn't a colour. */
export function colourDistance(a: string, b: string): number {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return Number.POSITIVE_INFINITY;
  const [l1, a1, b1] = lab(ra);
  const [l2, a2, b2] = lab(rb);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** Black, white, greys, navy, beige, denim…: they go with any palette. */
const NEUTRAL_WORDS =
  /\b(black|white|grey|gray|charcoal|navy|beige|cream|off[- ]?white|ivory|khaki|tan|denim|camel|taupe|stone)\b/i;

/**
 * How a piece's colour sits with the palette: "in" (near a best colour),
 * "neutral" (near a neutral, or a neutral by name), "off" (near a colour to
 * avoid, or far from everything). Unknown without a colour.
 */
export function paletteFit(
  colour: { hex?: string | null; name?: string | null },
  palette: Pick<Palette, "best" | "neutrals" | "avoid"> | null,
): "in" | "neutral" | "off" | null {
  if (!palette) return null;
  const hex = colour.hex && isHex(colour.hex) ? colour.hex : null;
  if (!hex) return colour.name && NEUTRAL_WORDS.test(colour.name) ? "neutral" : null;
  const near = (list: string[]) => Math.min(...list.map((c) => colourDistance(hex, c)));
  const best = near(palette.best);
  const neutral = near(palette.neutrals);
  const avoid = near(palette.avoid);
  const min = Math.min(best, neutral, avoid);
  const neutralName = !!colour.name && NEUTRAL_WORDS.test(colour.name);
  if (min > 30) return neutralName ? "neutral" : "off";
  if (min === avoid) return neutralName ? "neutral" : "off";
  if (min === neutral) return "neutral";
  return "in";
}

// ───────────── the wardrobe ─────────────

export const ITEM_TYPES = ["top", "bottom", "layer", "shoes", "ethnic", "accessory"] as const;
export const OCCASIONS = [
  "office",
  "casual",
  "gym",
  "festive",
  "formal",
  "date",
  "travel",
] as const;
export type Occasion = (typeof OCCASIONS)[number];

export interface Piece {
  id: number;
  name: string;
  type: string;
  colour: string | null;
  formality: number | null;
  seasons: string[];
  occasions: string[];
  paletteFit: string | null;
  wornCount: number;
  lastWorn: string | null;
  /** clean, laundry, gone */
  state: string;
}

export interface Breakdown {
  total: number;
  byPaletteFit: Record<string, number>;
  byOccasion: Record<string, number>;
  byType: Record<string, number>;
  byColour: Record<string, number>;
  bySeason: Record<string, number>;
  /** the most and least worn (ids) */
  mostWorn: number[];
  neverWorn: number[];
}

function tally(xs: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of xs) out[x] = (out[x] ?? 0) + 1;
  return out;
}

export function breakdown(items: Piece[]): Breakdown {
  const live = items.filter((i) => i.state !== "gone");
  return {
    total: live.length,
    byPaletteFit: tally(live.map((i) => i.paletteFit ?? "unknown")),
    byOccasion: tally(live.flatMap((i) => i.occasions)),
    byType: tally(live.map((i) => i.type)),
    byColour: tally(live.map((i) => (i.colour ?? "unknown").toLowerCase())),
    bySeason: tally(live.flatMap((i) => (i.seasons.length ? i.seasons : ["all"]))),
    mostWorn: [...live]
      .filter((i) => i.wornCount > 0)
      .sort((a, b) => b.wornCount - a.wornCount || a.id - b.id)
      .slice(0, 5)
      .map((i) => i.id),
    neverWorn: live.filter((i) => i.wornCount === 0).map((i) => i.id),
  };
}

export interface Gap {
  /** a short key, the same each time ("formal-shoes") */
  key: string;
  what: string;
  why: string;
  category: "clothes";
  type: string;
  /** 1 (most needed) – 5 */
  priority: number;
  /** a rough price in rupees, for the budget */
  estimateRupees: number;
}

/** How the user's month looks: office days, client meetings, gym days… (all optional). */
export interface Lifestyle {
  officeDaysPerWeek?: number;
  formalEventsPerMonth?: number;
  gymDaysPerWeek?: number;
  festiveEventsPerYear?: number;
}

/**
 * Where the wardrobe is thin for the life it has to serve. Each rule is a
 * floor that keeps a week going between washes; the result is sorted by
 * priority, then key.
 */
export function wardrobeGaps(items: Piece[], life: Lifestyle = {}): Gap[] {
  const live = items.filter((i) => i.state !== "gone");
  const n = (f: (i: Piece) => boolean) => live.filter(f).length;
  const has = (i: Piece, o: string) => i.occasions.includes(o);
  const gaps: Gap[] = [];
  const add = (g: Omit<Gap, "category">) => gaps.push({ ...g, category: "clothes" });
  const office = life.officeDaysPerWeek ?? 0;
  const formal = life.formalEventsPerMonth ?? 0;
  const gym = life.gymDaysPerWeek ?? 0;

  const tops = n((i) => i.type === "top");
  if (tops < 5)
    add({
      key: "tops",
      what: `${5 - tops} everyday top${5 - tops === 1 ? "" : "s"}`,
      why: `only ${tops} top${tops === 1 ? "" : "s"}: a week needs about 5 between washes`,
      type: "top",
      priority: tops < 3 ? 1 : 2,
      estimateRupees: 900,
    });
  const bottoms = n((i) => i.type === "bottom");
  if (bottoms < 3)
    add({
      key: "bottoms",
      what: `${3 - bottoms} pair${3 - bottoms === 1 ? "" : "s"} of trousers or jeans`,
      why: `only ${bottoms} bottom${bottoms === 1 ? "" : "s"}`,
      type: "bottom",
      priority: bottoms < 2 ? 1 : 2,
      estimateRupees: 1500,
    });
  const shoes = n((i) => i.type === "shoes");
  if (shoes < 2)
    add({
      key: "shoes",
      what: "everyday shoes (white or neutral sneakers)",
      why: `${shoes} pair${shoes === 1 ? "" : "s"} of shoes`,
      type: "shoes",
      priority: shoes === 0 ? 1 : 3,
      estimateRupees: 2500,
    });
  if (office > 0 || formal > 0) {
    const officeTops = n((i) => i.type === "top" && (has(i, "office") || (i.formality ?? 0) >= 3));
    const need = Math.max(3, Math.min(5, office));
    if (officeTops < need)
      add({
        key: "office-tops",
        what: `${need - officeTops} office shirt${need - officeTops === 1 ? "" : "s"}`,
        why: `${officeTops} office-ready top${officeTops === 1 ? "" : "s"} for ${office} office day${office === 1 ? "" : "s"} a week`,
        type: "top",
        priority: 2,
        estimateRupees: 1200,
      });
    const formalShoes = n((i) => i.type === "shoes" && (i.formality ?? 0) >= 4);
    if (formalShoes === 0)
      add({
        key: "formal-shoes",
        what: "formal shoes (derbies or loafers)",
        why: "no formal shoes",
        type: "shoes",
        priority: formal > 0 ? 1 : 2,
        estimateRupees: 3000,
      });
  }
  if (formal > 0) {
    const formalPieces = n((i) => (i.formality ?? 0) >= 4 || has(i, "formal"));
    const need = Math.min(4, Math.max(2, formal));
    if (formalPieces < need)
      add({
        key: "formal",
        what: "a formal piece (blazer or formal trousers)",
        why: `${formalPieces} formal piece${formalPieces === 1 ? "" : "s"}, but ${formal} formal event${formal === 1 ? "" : "s"} a month`,
        type: "layer",
        priority: 2,
        estimateRupees: 3500,
      });
  }
  if (gym > 0) {
    const gymPieces = n((i) => has(i, "gym"));
    const need = Math.min(4, gym) * 2;
    if (gymPieces < need)
      add({
        key: "gym",
        what: "gym wear (a breathable tee and shorts)",
        why: `${gymPieces} gym piece${gymPieces === 1 ? "" : "s"} for ${gym} gym day${gym === 1 ? "" : "s"} a week`,
        type: "top",
        priority: 3,
        estimateRupees: 800,
      });
  }
  if (n((i) => i.type === "layer") === 0)
    add({
      key: "layer",
      what: "a light layer (overshirt or jacket)",
      why: "nothing to layer for cool evenings or the AC",
      type: "layer",
      priority: 3,
      estimateRupees: 1800,
    });
  if (
    (life.festiveEventsPerYear ?? 2) > 0 &&
    n((i) => i.type === "ethnic" || has(i, "festive")) === 0
  )
    add({
      key: "ethnic",
      what: "one ethnic outfit (kurta set)",
      why: "nothing for festivals and weddings",
      type: "ethnic",
      priority: 4,
      estimateRupees: 2000,
    });
  const off = n((i) => i.paletteFit === "off");
  if (live.length >= 6 && off / live.length > 0.4)
    add({
      key: "palette",
      what: "tops in your best colours",
      why: `${off} of ${live.length} pieces are off your palette`,
      type: "top",
      priority: 3,
      estimateRupees: 900,
    });
  return gaps.sort((a, b) => a.priority - b.priority || a.key.localeCompare(b.key));
}

export interface ShoppingIdea {
  key: string;
  item: string;
  why: string;
  pricePaise: number;
  priority: number;
  /** fits in what's left of the clothes budget */
  inBudget: boolean;
}

/**
 * Turns gaps into a ranked shopping list that fits the clothes budget:
 * the most needed first; once the budget is spent, the rest are kept but
 * marked out of budget. Prices are in paise.
 */
export function rankShopping(gaps: Gap[], budgetLeftPaise: number | null): ShoppingIdea[] {
  let left = budgetLeftPaise ?? Number.POSITIVE_INFINITY;
  return [...gaps]
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        a.estimateRupees - b.estimateRupees ||
        a.key.localeCompare(b.key),
    )
    .map((g) => {
      const price = g.estimateRupees * 100;
      const inBudget = price <= left;
      if (inBudget) left -= price;
      return {
        key: g.key,
        item: g.what,
        why: g.why,
        pricePaise: price,
        priority: g.priority,
        inBudget,
      };
    });
}

// ───────────── today's outfit ─────────────

export interface Weather {
  tMax: number;
  tMin: number;
  /** chance of rain today, 0–100 */
  rainChance: number;
  /** Open-Meteo's WMO weather code */
  code?: number;
}

export type Feel = "hot" | "warm" | "mild" | "cool" | "cold";

/** How the day will feel, from its high (Indian summers in mind). */
export function feelOf(w: Weather): Feel {
  const t = w.tMax;
  if (t >= 32) return "hot";
  if (t >= 26) return "warm";
  if (t >= 19) return "mild";
  if (t >= 12) return "cool";
  return "cold";
}

/** The season a piece must suit for a feel. */
const SEASON_FOR: Record<Feel, string[]> = {
  hot: ["summer", "all"],
  warm: ["summer", "monsoon", "all"],
  mild: ["all", "summer", "winter", "monsoon"],
  cool: ["winter", "all"],
  cold: ["winter", "all"],
};

/** The formality an occasion wants (1 lounge – 5 formal). */
export const OCCASION_FORMALITY: Record<Occasion, number> = {
  gym: 1,
  casual: 2,
  travel: 2,
  date: 3,
  office: 3,
  festive: 4,
  formal: 5,
};

/** The occasion a day calls for, from its karma and calendar titles. */
export function occasionOf(titles: string[], weekday?: number): Occasion {
  const t = titles.join(" ").toLowerCase();
  if (/\b(wedding|puja|pooja|diwali|festival|sangeet|haldi|eid|navratri)\b/.test(t))
    return "festive";
  if (/\b(interview|presentation|pitch|board|formal|ceremony)\b/.test(t)) return "formal";
  if (/\b(client|meeting|office|standup|stand-up|review|demo)\b/.test(t)) return "office";
  if (/\b(date|dinner with)\b/.test(t)) return "date";
  if (/\b(flight|train|travel|trip|airport)\b/.test(t)) return "travel";
  if (weekday !== undefined && weekday >= 1 && weekday <= 5 && /\bwork\b/.test(t)) return "office";
  return "casual";
}

export interface OutfitPick {
  itemIds: number[];
  text: string;
  why: string[];
  /** a piece type nothing clean could fill ("shoes"), so the card can say so */
  missing: string[];
}

/**
 * Picks today's outfit: a top and a bottom (or an ethnic set), shoes, and a
 * layer when it's cool or wet. Only clean pieces; each is scored on the
 * occasion's formality, the weather's season, palette fit, and how recently
 * it was worn (nothing worn in the last 2 days if there's another choice).
 * Deterministic: ties go to the less worn piece, then the lower id.
 */
export function chooseOutfit(input: {
  items: Piece[];
  weather: Weather | null;
  occasion: Occasion;
  today: string;
  /** feedback from earlier days: "too warm" on a layer makes layers less likely */
  runsWarm?: boolean;
}): OutfitPick {
  const { items, weather, occasion, today } = input;
  const feel = weather ? feelOf(weather) : "mild";
  const want = OCCASION_FORMALITY[occasion];
  const clean = items.filter((i) => i.state === "clean");
  const recent = (i: Piece) =>
    i.lastWorn != null && i.lastWorn >= addDays(today, -2) && i.lastWorn <= today;
  const score = (i: Piece) => {
    let s = 0;
    if (i.occasions.includes(occasion)) s += 4;
    if (i.formality != null) s -= Math.abs(i.formality - want) * 2;
    const seasons = i.seasons.length ? i.seasons : ["all"];
    if (seasons.some((x) => SEASON_FOR[feel].includes(x))) s += 2;
    else s -= 3;
    if (i.paletteFit === "in") s += 2;
    else if (i.paletteFit === "neutral") s += 1;
    else if (i.paletteFit === "off") s -= 1;
    if (recent(i)) s -= 9;
    if (occasion !== "gym" && i.occasions.length === 1 && i.occasions[0] === "gym") s -= 8;
    return s;
  };
  const pick = (type: string) =>
    clean
      .filter((i) => i.type === type)
      .map((i) => ({ i, s: score(i) }))
      .sort((a, b) => b.s - a.s || a.i.wornCount - b.i.wornCount || a.i.id - b.i.id)[0]?.i ?? null;

  const why: string[] = [];
  const missing: string[] = [];
  const chosen: Piece[] = [];
  const ethnic = occasion === "festive" ? pick("ethnic") : null;
  if (ethnic) chosen.push(ethnic);
  else {
    const top = pick("top");
    const bottom = pick("bottom");
    if (top) chosen.push(top);
    else missing.push("top");
    if (bottom) chosen.push(bottom);
    else missing.push("bottom");
  }
  const wet = (weather?.rainChance ?? 0) >= 60;
  if ((feel === "cool" || feel === "cold" || (wet && feel !== "hot")) && !input.runsWarm) {
    const layer = pick("layer");
    if (layer) {
      chosen.push(layer);
      why.push(
        feel === "cool" || feel === "cold" ? "a layer for the cool" : "a layer for the rain",
      );
    }
  }
  const shoes = pick("shoes");
  if (shoes) chosen.push(shoes);
  else missing.push("shoes");

  if (weather)
    why.unshift(
      `${Math.round(weather.tMax)}°C high, ${Math.round(weather.tMin)}°C low${weather.rainChance >= 40 ? `, ${weather.rainChance}% rain` : ""}`,
    );
  why.push(`dressed for ${occasion}`);
  if (chosen.some((c) => c.paletteFit === "in")) why.push("in your colours");
  const text = chosen.length
    ? `${chosen.map((c) => c.name).join(" + ")}${weather ? `: ${Math.round(weather.tMax)}°C` : ""}${wet ? ", carry an umbrella" : ""}`
    : "Nothing clean to suggest: add pieces to your wardrobe or mark some clean.";
  return { itemIds: chosen.map((c) => c.id), text, why, missing };
}

/** Whether earlier feedback says the user runs warm (more "too warm" than "too cold"). */
export function runsWarm(feedback: (string | null)[]): boolean {
  let w = 0;
  for (const f of feedback) {
    if (!f) continue;
    if (/too (warm|hot)/i.test(f)) w++;
    if (/too (cold|cool)/i.test(f)) w--;
  }
  return w > 0;
}

// ───────────── skin care ─────────────

export type Active = "retinoid" | "aha" | "bha" | "bpo" | "vitc" | "spf" | "niacinamide";

const ACTIVE_RULES: [Active, RegExp][] = [
  ["retinoid", /\b(retin(ol|al|oic)|tretinoin|adapalene|tazarotene|retinyl|granactive)\b/i],
  ["aha", /\b(glycolic|lactic|mandelic|malic|tartaric|citric acid|aha)\b/i],
  ["bha", /\b(salicylic|betaine salicylate|bha|willow bark)\b/i],
  ["bpo", /\bbenzoyl peroxide\b/i],
  ["vitc", /\b(l-?ascorbic|ascorbic acid|ascorbyl|vitamin c)\b/i],
  [
    "spf",
    /\b(spf|sunscreen|sunblock|zinc oxide|titanium dioxide|avobenzone|octocrylene|tinosorb|uvinul)\b/i,
  ],
  ["niacinamide", /\bniacinamide\b/i],
];

export interface Product {
  id: number;
  name: string;
  role: string | null;
  ingredients: string[];
  opened?: string | null;
  runsOut?: string | null;
}

/** The actives a product carries, from its role, name and ingredients. */
export function activesOf(p: Product): Active[] {
  const hay = [p.name, p.role ?? "", ...p.ingredients].join(" | ");
  const out = new Set<Active>();
  for (const [a, re] of ACTIVE_RULES) if (re.test(hay)) out.add(a);
  if (p.role && /^(sunscreen|spf)$/i.test(p.role)) out.add("spf");
  if (p.role && /^retinoid$/i.test(p.role)) out.add("retinoid");
  return [...out];
}

export interface RoutineLike {
  id: number;
  name: string;
  kind: string;
  /** am, pm, weekly, monthly */
  slot: string;
  steps: { step: string; productId?: number | null }[];
  active?: boolean;
}

export interface Clash {
  /** bad: don't; wait: worth fixing */
  level: "bad" | "wait";
  slot: string;
  text: string;
}

/**
 * The skin-care rules: two exfoliants the same night, a retinoid with an
 * acid or benzoyl peroxide, vitamin C with benzoyl peroxide, actives that
 * belong at night in the morning, and a morning with no sunscreen.
 * General guidance, not a dermatologist's.
 */
export function skinClashes(routines: RoutineLike[], products: Product[]): Clash[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: Clash[] = [];
  const skin = routines.filter((r) => r.kind === "skin" && r.active !== false);
  const slots = new Map<string, { actives: Map<Active, string[]> }>();
  for (const r of skin) {
    const s = slots.get(r.slot) ?? { actives: new Map() };
    for (const st of r.steps) {
      const p = st.productId != null ? byId.get(st.productId) : undefined;
      const actives = p
        ? activesOf(p)
        : activesOf({ id: 0, name: st.step, role: null, ingredients: [] });
      for (const a of actives) {
        const names = s.actives.get(a) ?? [];
        names.push(p?.name ?? st.step);
        s.actives.set(a, names);
      }
    }
    slots.set(r.slot, s);
  }
  for (const [slot, { actives }] of slots) {
    const has = (a: Active) => actives.has(a);
    const names = (...as: Active[]) =>
      [...new Set(as.flatMap((a) => actives.get(a) ?? []))].join(" and ");
    const exfoliants = (actives.get("aha")?.length ?? 0) + (actives.get("bha")?.length ?? 0);
    if (exfoliants >= 2)
      out.push({
        level: "bad",
        slot,
        text: `Two exfoliants in the same ${slot.toUpperCase()} routine (${names("aha", "bha")}): use one, or alternate nights.`,
      });
    if (has("retinoid") && (has("aha") || has("bha")))
      out.push({
        level: "bad",
        slot,
        text: `A retinoid with an acid in the same ${slot.toUpperCase()} routine (${names("retinoid", "aha", "bha")}): put them on different nights.`,
      });
    if (has("retinoid") && has("bpo"))
      out.push({
        level: "bad",
        slot,
        text: `Benzoyl peroxide with a retinoid (${names("retinoid", "bpo")}): it can deactivate it; use them at different times.`,
      });
    if (has("vitc") && has("bpo"))
      out.push({
        level: "wait",
        slot,
        text: `Vitamin C with benzoyl peroxide (${names("vitc", "bpo")}): they weaken each other; split AM and PM.`,
      });
    if (slot === "am" && has("retinoid"))
      out.push({
        level: "wait",
        slot,
        text: `A retinoid in the morning (${names("retinoid")}): it belongs at night.`,
      });
    if (slot === "am" && (has("aha") || has("bha")) && !has("spf"))
      out.push({
        level: "bad",
        slot,
        text: "An acid in the morning without sunscreen: add sunscreen, or move the acid to night.",
      });
  }
  const am = slots.get("am");
  if (skin.length && (!am || !am.actives.has("spf")))
    out.push({
      level: "bad",
      slot: "am",
      text: "No sunscreen in the morning: sunscreen is the first step that matters.",
    });
  return out;
}

/** Months a product keeps once opened, by role (the usual period-after-opening). */
const PAO_MONTHS: Record<string, number> = {
  sunscreen: 12,
  "vitamin c": 3,
  vitc: 3,
  serum: 6,
  retinoid: 6,
  acid: 12,
  cleanser: 12,
  moisturiser: 12,
  moisturizer: 12,
  toner: 12,
};

/** When an opened product should be finished by, and whether that's soon. */
export function productExpiry(
  p: Product,
  today: string,
): { until: string | null; status: "ok" | "soon" | "expired" | "unknown" } {
  let until = p.runsOut ?? null;
  if (!until && p.opened) {
    const role = (p.role ?? "").toLowerCase();
    const months = activesOf(p).includes("vitc") ? 3 : (PAO_MONTHS[role] ?? 12);
    const d = new Date(`${p.opened}T12:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + months);
    until = d.toISOString().slice(0, 10);
  }
  if (!until) return { until: null, status: "unknown" };
  if (until < today) return { until, status: "expired" };
  if (until <= addDays(today, 21)) return { until, status: "soon" };
  return { until, status: "ok" };
}

// ───────────── grooming ─────────────

/** Days in an "every" phrase: "every 4 weeks", "2 weeks", "monthly", "weekly", "10 days". */
export function everyDays(every: string | null | undefined): number | null {
  if (!every) return null;
  const s = every.toLowerCase();
  if (/\bdaily\b/.test(s)) return 1;
  if (/\bweekly\b/.test(s)) return 7;
  if (/\bfortnight(ly)?\b/.test(s)) return 14;
  if (/\bmonthly\b/.test(s)) return 30;
  const m = /(\d+)\s*(day|week|month)/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "day" ? n : m[2] === "week" ? n * 7 : n * 30;
}

/** Whether a weekly/monthly routine (a haircut, a nail trim) is due today. */
export function isDue(
  r: { slot: string; every: string | null; lastDone: string | null },
  today: string,
): boolean {
  const days = everyDays(r.every) ?? (r.slot === "weekly" ? 7 : r.slot === "monthly" ? 30 : 1);
  if (!r.lastDone) return true;
  return addDays(r.lastDone, days) <= today;
}

/** A routine's steps as one karma title: "AM skin care: cleanser → moisturiser → sunscreen". */
export function routineTitle(r: { name: string; slot: string; steps: { step: string }[] }): string {
  const steps = r.steps.map((s) => s.step).filter(Boolean);
  const head = r.slot === "am" || r.slot === "pm" ? `${r.slot.toUpperCase()} ${r.name}` : r.name;
  return steps.length ? `${head}: ${steps.join(" → ")}` : head;
}
