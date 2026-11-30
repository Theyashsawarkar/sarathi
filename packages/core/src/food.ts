/**
 * Pure logic for food and the body's numbers: a calorie and protein target
 * (Mifflin–St Jeor and an activity factor, protein in g/kg), simple Indian
 * meals a mess or tiffin can give, a rough estimate from words, the day's
 * totals, and the realistic pace Darśana's future self is drawn at.
 * General and conservative guidance, not medical advice.
 */

export const NOT_MEDICAL =
  "General guidance from standard formulas, not medical advice: see a doctor or dietitian for a health condition.";

export type Sex = "male" | "female";
export type Activity = "sedentary" | "light" | "moderate" | "active" | "very";
export type BodyGoal = "lose" | "keep" | "gain";

export const ACTIVITY_FACTOR: Record<Activity, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very: 1.9,
};

export interface Body {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activity?: Activity;
  goal?: BodyGoal;
}

/** Resting energy (kcal/day), Mifflin–St Jeor. */
export function bmr(b: Pick<Body, "sex" | "age" | "heightCm" | "weightKg">): number {
  return 10 * b.weightKg + 6.25 * b.heightCm - 5 * b.age + (b.sex === "male" ? 5 : -161);
}

export interface Targets {
  kcal: number;
  proteinG: number;
  bmr: number;
  maintenance: number;
  note: string;
}

/**
 * The day's targets. Losing: a deficit of 15% (never more than 500 kcal, and
 * never below resting energy or 1500/1200 kcal). Gaining: a 10% surplus (at
 * most 300). Protein 1.6 g/kg when changing weight, 1.2 to keep, on a
 * healthy reference weight when BMI is over 30. Rounded to 10 kcal / 5 g.
 */
export function targets(b: Body): Targets {
  const rest = bmr(b);
  const maintenance = rest * ACTIVITY_FACTOR[b.activity ?? "light"];
  const goal = b.goal ?? "keep";
  let kcal = maintenance;
  if (goal === "lose") {
    const floor = Math.max(rest, b.sex === "male" ? 1500 : 1200);
    kcal = Math.max(floor, maintenance - Math.min(500, maintenance * 0.15));
  } else if (goal === "gain") kcal = maintenance + Math.min(300, maintenance * 0.1);
  const h = b.heightCm / 100;
  const bmi = b.weightKg / (h * h);
  const refKg = bmi > 30 ? 25 * h * h : b.weightKg;
  const perKg = goal === "keep" ? 1.2 : 1.6;
  return {
    kcal: Math.round(kcal / 10) * 10,
    proteinG: Math.round((refKg * perKg) / 5) * 5,
    bmr: Math.round(rest),
    maintenance: Math.round(maintenance),
    note: NOT_MEDICAL,
  };
}

export interface MealLike {
  kcal: number | null;
  proteinG: number | null;
}

export function dayTotals(meals: MealLike[]): { kcal: number; proteinG: number; count: number } {
  let kcal = 0;
  let proteinG = 0;
  for (const m of meals) {
    kcal += m.kcal ?? 0;
    proteinG += m.proteinG ?? 0;
  }
  return { kcal: Math.round(kcal), proteinG: Math.round(proteinG * 10) / 10, count: meals.length };
}

export interface Dish {
  name: string;
  /** words that name it in a log ("dal", "daal") */
  words: string[];
  /** a usual serving */
  serving: string;
  kcal: number;
  proteinG: number;
  diet: "veg" | "egg" | "nonveg";
  slots: string[];
  /** a mess or tiffin gives it */
  mess: boolean;
  /** pieces in a serving, for counted dishes ("3 idli" is one serving) */
  per?: number;
}

/** Everyday Indian food, rough values per usual serving. */
export const DISHES: Dish[] = [
  {
    name: "Roti",
    per: 1,
    words: ["roti", "chapati", "chapatti", "phulka"],
    serving: "1 roti",
    kcal: 100,
    proteinG: 3,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Rice",
    words: ["rice", "chawal"],
    serving: "1 cup cooked",
    kcal: 200,
    proteinG: 4,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Dal",
    words: ["dal", "daal", "dhal", "sambar", "sambhar"],
    serving: "1 katori",
    kcal: 150,
    proteinG: 8,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Rajma",
    words: ["rajma"],
    serving: "1 katori",
    kcal: 210,
    proteinG: 11,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Chole",
    words: ["chole", "chana masala", "chhole"],
    serving: "1 katori",
    kcal: 220,
    proteinG: 10,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Paneer sabzi",
    words: ["paneer"],
    serving: "1 katori",
    kcal: 280,
    proteinG: 14,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Sabzi",
    words: ["sabzi", "sabji", "bhaji", "aloo gobi", "bhindi"],
    serving: "1 katori",
    kcal: 120,
    proteinG: 3,
    diet: "veg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Curd",
    words: ["curd", "dahi", "yogurt", "raita"],
    serving: "1 katori",
    kcal: 100,
    proteinG: 6,
    diet: "veg",
    slots: ["lunch", "dinner", "snack"],
    mess: true,
  },
  {
    name: "Poha",
    words: ["poha"],
    serving: "1 plate",
    kcal: 250,
    proteinG: 5,
    diet: "veg",
    slots: ["breakfast"],
    mess: true,
  },
  {
    name: "Upma",
    words: ["upma"],
    serving: "1 plate",
    kcal: 250,
    proteinG: 6,
    diet: "veg",
    slots: ["breakfast"],
    mess: true,
  },
  {
    name: "Idli with sambar",
    per: 3,
    words: ["idli"],
    serving: "3 idli",
    kcal: 260,
    proteinG: 9,
    diet: "veg",
    slots: ["breakfast"],
    mess: true,
  },
  {
    name: "Dosa",
    per: 1,
    words: ["dosa"],
    serving: "1 dosa",
    kcal: 220,
    proteinG: 5,
    diet: "veg",
    slots: ["breakfast", "dinner"],
    mess: true,
  },
  {
    name: "Besan chilla",
    per: 2,
    words: ["chilla", "cheela"],
    serving: "2 chillas",
    kcal: 240,
    proteinG: 12,
    diet: "veg",
    slots: ["breakfast"],
    mess: false,
  },
  {
    name: "Sprouts chaat",
    words: ["sprouts", "moong"],
    serving: "1 bowl",
    kcal: 150,
    proteinG: 10,
    diet: "veg",
    slots: ["snack", "breakfast"],
    mess: false,
  },
  {
    name: "Roasted chana",
    words: ["roasted chana", "bhuna chana"],
    serving: "a handful (40 g)",
    kcal: 150,
    proteinG: 8,
    diet: "veg",
    slots: ["snack"],
    mess: false,
  },
  {
    name: "Milk",
    words: ["milk", "doodh"],
    serving: "1 glass",
    kcal: 150,
    proteinG: 8,
    diet: "veg",
    slots: ["breakfast", "snack"],
    mess: true,
  },
  {
    name: "Chai",
    words: ["chai", "tea"],
    serving: "1 cup",
    kcal: 80,
    proteinG: 2,
    diet: "veg",
    slots: ["breakfast", "snack"],
    mess: true,
  },
  {
    name: "Boiled eggs",
    per: 2,
    words: ["egg", "eggs", "anda", "omelette", "bhurji"],
    serving: "2 eggs",
    kcal: 150,
    proteinG: 12,
    diet: "egg",
    slots: ["breakfast", "snack"],
    mess: true,
  },
  {
    name: "Chicken curry",
    words: ["chicken"],
    serving: "1 katori",
    kcal: 300,
    proteinG: 25,
    diet: "nonveg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Fish curry",
    words: ["fish", "machli"],
    serving: "1 katori",
    kcal: 250,
    proteinG: 22,
    diet: "nonveg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Biryani",
    words: ["biryani", "pulao"],
    serving: "1 plate",
    kcal: 500,
    proteinG: 18,
    diet: "nonveg",
    slots: ["lunch", "dinner"],
    mess: true,
  },
  {
    name: "Banana",
    per: 1,
    words: ["banana", "kela"],
    serving: "1",
    kcal: 100,
    proteinG: 1,
    diet: "veg",
    slots: ["breakfast", "snack"],
    mess: true,
  },
  {
    name: "Peanuts",
    words: ["peanut", "peanuts", "moongphali"],
    serving: "a handful (30 g)",
    kcal: 170,
    proteinG: 7,
    diet: "veg",
    slots: ["snack"],
    mess: false,
  },
  {
    name: "Samosa",
    per: 1,
    words: ["samosa"],
    serving: "1",
    kcal: 260,
    proteinG: 4,
    diet: "veg",
    slots: ["snack"],
    mess: false,
  },
  {
    name: "Paratha",
    per: 1,
    words: ["paratha", "parantha"],
    serving: "1",
    kcal: 250,
    proteinG: 5,
    diet: "veg",
    slots: ["breakfast", "lunch", "dinner"],
    mess: true,
  },
];

const NUM_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  half: 0.5,
};

/**
 * A rough estimate from words ("3 roti, dal and rice"): each known dish with
 * its count (a number before it; servings otherwise). Null when nothing is
 * recognised, so the caller asks a model or the user.
 */
export function estimateFromText(
  text: string,
): { kcal: number; proteinG: number; items: string[] } | null {
  const t = ` ${text.toLowerCase().replace(/[,+&]/g, " , ")} `;
  let kcal = 0;
  let protein = 0;
  const items: string[] = [];
  const seen = new Set<string>();
  for (const d of DISHES) {
    for (const w of [...d.words].sort((a, b) => b.length - a.length)) {
      const re = new RegExp(
        `(?:\\b(\\d+(?:\\.\\d+)?|a|an|one|two|three|four|half)\\s+)?\\b${w}s?\\b`,
      );
      const m = re.exec(t);
      if (!m || seen.has(d.name)) continue;
      seen.add(d.name);
      const raw = m[1];
      const count = raw ? (NUM_WORDS[raw] ?? Number(raw)) : null;
      const n = count == null ? 1 : count / (d.per ?? 1);
      kcal += d.kcal * n;
      protein += d.proteinG * n;
      items.push(`${raw ? `${raw} ` : ""}${d.name.toLowerCase()}`);
      break;
    }
  }
  if (!items.length) return null;
  return { kcal: Math.round(kcal), proteinG: Math.round(protein), items };
}

/**
 * A few simple meals for what's left of the day: protein first, within the
 * calories left, the user's diet, mess-friendly ones first.
 */
export function suggestMeals(input: {
  proteinLeftG: number;
  kcalLeft: number;
  diet?: "veg" | "egg" | "nonveg";
  slot?: string;
  limit?: number;
}): Dish[] {
  const allowed = (d: Dish) =>
    input.diet === "veg" ? d.diet === "veg" : input.diet === "egg" ? d.diet !== "nonveg" : true;
  return DISHES.filter(
    (d) =>
      allowed(d) &&
      (!input.slot || d.slots.includes(input.slot)) &&
      d.kcal <= Math.max(150, input.kcalLeft),
  )
    .map((d) => ({ d, s: (d.proteinG / d.kcal) * 100 + (d.mess ? 1 : 0) }))
    .sort((a, b) => b.s - a.s || a.d.name.localeCompare(b.d.name))
    .slice(0, input.limit ?? 4)
    .map((x) => x.d);
}

/** The meal slot for a time of day ("HH:MM"). */
export function slotAt(hhmm: string): "breakfast" | "lunch" | "snack" | "dinner" {
  const h = Number(hhmm.slice(0, 2));
  if (h < 11) return "breakfast";
  if (h < 16) return "lunch";
  if (h < 19) return "snack";
  return "dinner";
}

/**
 * Darśana's future self: where the body can healthily be after `weeks`, at
 * a safe pace whatever the goal says: losing at most 0.5 kg a week (and
 * never more than 0.75% of body weight a week), gaining at most 0.25 kg a
 * week, never past the goal.
 */
export function futureBody(input: { weightKg: number; goalKg?: number | null; weeks: number }): {
  weightKg: number;
  changeKg: number;
  perWeekKg: number;
  note: string;
} {
  const { weightKg, weeks } = input;
  const goal = input.goalKg ?? weightKg;
  const lose = goal < weightKg;
  const pace = lose ? Math.min(0.5, weightKg * 0.0075) : goal > weightKg ? 0.25 : 0;
  const raw = pace * weeks;
  const change = lose ? -Math.min(raw, weightKg - goal) : Math.min(raw, goal - weightKg);
  const w = Math.round((weightKg + change) * 10) / 10;
  return {
    weightKg: w,
    changeKg: Math.round(change * 10) / 10,
    perWeekKg: Math.round(pace * 100) / 100,
    note:
      change === 0
        ? "the same weight, fitter: more muscle tone and better posture from steady training"
        : `${change < 0 ? "−" : "+"}${Math.abs(Math.round(change * 10) / 10)} kg in ${weeks} weeks at a steady, healthy pace`,
  };
}
