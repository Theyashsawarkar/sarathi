/**
 * The gym's vocabularies: the equipment catalog (with usual weight ranges),
 * the muscles the mannequin can highlight, the motions it can animate, and
 * the shape of an exercise in the library (exercises.ts).
 */

export const MUSCLES = [
  "chest",
  "front-delts",
  "side-delts",
  "rear-delts",
  "triceps",
  "biceps",
  "forearms",
  "lats",
  "upper-back",
  "traps",
  "lower-back",
  "abs",
  "obliques",
  "glutes",
  "quads",
  "hamstrings",
  "adductors",
  "calves",
  "hip-flexors",
] as const;
export type Muscle = (typeof MUSCLES)[number];

/** The mannequin's animations; an exercise names the closest one. */
export const MOTIONS = [
  "squat",
  "hinge",
  "lunge",
  "pushup",
  "bench",
  "fly",
  "ohp",
  "row",
  "pullup",
  "dip",
  "curl",
  "triceps",
  "raise",
  "plank",
  "crunch",
  "bridge",
  "calf",
  "legraise",
  "jack",
  "mobility",
] as const;
export type Motion = (typeof MOTIONS)[number];

export const PATTERNS = ["push", "pull", "legs", "core", "mobility", "cardio"] as const;
export type Pattern = (typeof PATTERNS)[number];

export interface EquipmentKind {
  slug: string;
  name: string;
  /** strength, machines, cardio, small */
  group: string;
  /** the usual range and step at a gym, kg (the user changes them per place) */
  minKg?: number;
  maxKg?: number;
  stepKg?: number;
}

/** Everything a place can have. Bodyweight and the floor are always there. */
export const EQUIPMENT: EquipmentKind[] = [
  { slug: "bodyweight", name: "Bodyweight", group: "small" },
  { slug: "mat", name: "Mat", group: "small" },
  { slug: "dumbbells", name: "Dumbbells", group: "strength", minKg: 2.5, maxKg: 30, stepKg: 2.5 },
  {
    slug: "barbell",
    name: "Barbell and plates",
    group: "strength",
    minKg: 20,
    maxKg: 120,
    stepKg: 2.5,
  },
  { slug: "ez-bar", name: "EZ curl bar", group: "strength", minKg: 10, maxKg: 50, stepKg: 2.5 },
  { slug: "kettlebell", name: "Kettlebells", group: "strength", minKg: 8, maxKg: 24, stepKg: 4 },
  {
    slug: "plate",
    name: "Weight plates (loose)",
    group: "strength",
    minKg: 2.5,
    maxKg: 25,
    stepKg: 2.5,
  },
  { slug: "bench", name: "Flat bench", group: "strength" },
  { slug: "incline-bench", name: "Adjustable (incline) bench", group: "strength" },
  { slug: "squat-rack", name: "Squat or power rack", group: "strength" },
  {
    slug: "smith-machine",
    name: "Smith machine",
    group: "machines",
    minKg: 0,
    maxKg: 150,
    stepKg: 2.5,
  },
  { slug: "pullup-bar", name: "Pull-up bar", group: "strength" },
  { slug: "dip-bars", name: "Dip bars", group: "strength" },
  { slug: "cable", name: "Cable station", group: "machines", minKg: 2.5, maxKg: 80, stepKg: 5 },
  {
    slug: "lat-pulldown",
    name: "Lat pulldown",
    group: "machines",
    minKg: 5,
    maxKg: 100,
    stepKg: 5,
  },
  {
    slug: "seated-row",
    name: "Seated cable row",
    group: "machines",
    minKg: 5,
    maxKg: 100,
    stepKg: 5,
  },
  { slug: "leg-press", name: "Leg press", group: "machines", minKg: 20, maxKg: 300, stepKg: 10 },
  {
    slug: "leg-extension",
    name: "Leg extension",
    group: "machines",
    minKg: 5,
    maxKg: 100,
    stepKg: 5,
  },
  { slug: "leg-curl", name: "Leg curl", group: "machines", minKg: 5, maxKg: 100, stepKg: 5 },
  {
    slug: "chest-press",
    name: "Chest press machine",
    group: "machines",
    minKg: 5,
    maxKg: 120,
    stepKg: 5,
  },
  {
    slug: "pec-deck",
    name: "Pec deck / rear-delt fly",
    group: "machines",
    minKg: 5,
    maxKg: 100,
    stepKg: 5,
  },
  {
    slug: "shoulder-press",
    name: "Shoulder press machine",
    group: "machines",
    minKg: 5,
    maxKg: 100,
    stepKg: 5,
  },
  {
    slug: "calf-machine",
    name: "Calf raise machine",
    group: "machines",
    minKg: 10,
    maxKg: 150,
    stepKg: 5,
  },
  { slug: "hyperextension", name: "Back extension bench", group: "machines" },
  { slug: "bands", name: "Resistance bands", group: "small" },
  { slug: "jump-rope", name: "Skipping rope", group: "cardio" },
  { slug: "treadmill", name: "Treadmill", group: "cardio" },
  { slug: "bike", name: "Exercise bike", group: "cardio" },
  { slug: "rower", name: "Rowing machine", group: "cardio" },
  { slug: "foam-roller", name: "Foam roller", group: "small" },
];

export const EQUIPMENT_BY_SLUG = new Map(EQUIPMENT.map((e) => [e.slug, e]));

/** Always available, wherever the user is. */
export const ALWAYS = new Set(["bodyweight", "mat"]);

/** One exercise in the library, as written in exercises.ts and seeded into `exercises`. */
export interface ExerciseSeed {
  slug: string;
  name: string;
  pattern: Pattern;
  /** the mannequin's closest animation */
  animation: Motion;
  /** working muscles, the main ones first */
  muscles: Muscle[];
  /** everything needed (all of it); ["bodyweight"] when nothing is */
  equipment: string[];
  compound: boolean;
  /** held or timed (plank, dead hang), done in seconds not reps */
  timed?: boolean;
  /** other names people use (searchable), e.g. "baithak" */
  aka?: string[];
  setup: string;
  procedure: string[];
  /** "down-pause-up-pause" seconds, e.g. "3-1-1-0"; null for holds and cardio */
  tempo: string | null;
  breathing: string;
  mistakes: string[];
  easier: string;
  harder: string;
  /** 2–3 short form cues */
  cues: string[];
}
