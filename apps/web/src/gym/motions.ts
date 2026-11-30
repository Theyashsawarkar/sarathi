/**
 * The mannequin's movements: each is two poses (the ends of a rep) in joint
 * angles, how the figure meets the floor (or the bar, or the bench), and
 * which way is the lowering (eccentric) half, so the exercise's tempo times
 * it. Angles are degrees.
 *
 * Conventions (the figure faces +Z, its left is +X):
 * - pitch: the whole body leans forward (90 = face down, -90 = on its back)
 * - spine: the torso bends forward from the pelvis
 * - hip / sh: a thigh / upper arm swings forward (relative to the pelvis / chest)
 * - hipAb / shAb: out to the side; tw: the upper arm turns on its own axis
 * - knee: the shin folds back; el: the forearm folds forward
 * - ankle: extra point of the foot (toes down); feet stay flat on the floor
 *   by themselves when `flatFeet` is on
 */

export type Joint =
  | "pitch"
  | "spine"
  | "neck"
  | "hipL"
  | "hipR"
  | "hipAbL"
  | "hipAbR"
  | "kneeL"
  | "kneeR"
  | "ankleL"
  | "ankleR"
  | "shL"
  | "shR"
  | "shAbL"
  | "shAbR"
  | "twL"
  | "twR"
  | "elL"
  | "elR";
export type Pose = Partial<Record<Joint, number>>;

export type Marker = "hands" | "toes" | "heels" | "knees" | "back" | "pelvis";

export type Anchor =
  /** feet on the floor, between them at the middle */
  | { kind: "feet" }
  /** hands on a bar at a height (pull-up, dip) */
  | { kind: "hands"; y: number }
  /** the pelvis at a height (on a bench, on the floor) */
  | { kind: "pelvis"; y: number }
  /** lean (pitch) until both sets of points touch the floor; `a` stays put */
  | { kind: "solve"; a: Marker; b: Marker; from: number; to: number };

export type Prop = "bench" | "bar" | "dips";

export interface Motion {
  a: Pose;
  b: Pose;
  /** which half is the lowering: a→b or b→a */
  ecc: "ab" | "ba";
  anchor: Anchor;
  flatFeet: boolean;
  /** the side camera shows it best */
  side: boolean;
  props?: Prop[];
  /** where a barbell sits: in the hands (default) or on the upper back */
  barOn?: "hands" | "back";
  /** seconds per rep when the exercise has no tempo */
  tempo?: string;
}

const both = (
  j: "hip" | "hipAb" | "knee" | "ankle" | "sh" | "shAb" | "tw" | "el",
  v: number,
): Pose => ({ [`${j}L`]: v, [`${j}R`]: v }) as Pose;

const STAND: Pose = { ...both("shAb", 8), ...both("el", 6) };
const arms = (sh: number, el: number, shAb = 8, tw = 0): Pose => ({
  ...both("sh", sh),
  ...both("el", el),
  ...both("shAb", shAb),
  ...both("tw", tw),
});
const legs = (hip: number, knee: number, ankle = 0): Pose => ({
  ...both("hip", hip),
  ...both("knee", knee),
  ...both("ankle", ankle),
});

const squatBottom: Pose = { pitch: 22, spine: 14, neck: -18, ...legs(117, 125) };

export const MOTIONS: Record<string, Motion> = {
  squat: {
    a: { ...STAND, ...arms(80, 8, 10) },
    b: { ...squatBottom, ...arms(98, 8, 10) },
    ecc: "ab",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: false,
  },
  hinge: {
    a: { ...STAND, ...arms(0, 4, 6) },
    b: { pitch: 72, spine: 6, neck: -30, ...legs(84, 22), ...arms(78, 4, 6) },
    ecc: "ab",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  lunge: {
    a: { ...STAND, hipL: 22, kneeL: 4, hipR: -22, kneeR: 4, ankleR: 25, ...arms(0, 6, 10) },
    b: { pitch: 4, hipL: 88, kneeL: 92, hipR: -12, kneeR: 92, ankleR: 55, ...arms(0, 6, 10) },
    ecc: "ab",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  pushup: {
    a: { neck: -10, ...arms(76, 0, 12), ...both("ankle", 0) },
    b: { neck: -10, ...arms(18, 92, 30), ...both("ankle", 0) },
    ecc: "ab",
    anchor: { kind: "solve", a: "hands", b: "toes", from: 45, to: 100 },
    flatFeet: false,
    side: true,
  },
  bench: {
    a: { pitch: -90, ...legs(-8, 86), ...arms(90, 2, 14) },
    b: { pitch: -90, ...legs(-8, 86), ...arms(14, 92, 55) },
    ecc: "ab",
    anchor: { kind: "pelvis", y: 0.58 },
    flatFeet: false,
    side: true,
    props: ["bench"],
  },
  fly: {
    a: { pitch: -90, ...legs(-8, 86), ...arms(90, 14, 12) },
    b: { pitch: -90, ...legs(-8, 86), ...arms(90, 22, 82) },
    ecc: "ab",
    anchor: { kind: "pelvis", y: 0.58 },
    flatFeet: false,
    side: false,
    props: ["bench"],
  },
  ohp: {
    a: { ...STAND, ...arms(28, 132, 62) },
    b: { ...STAND, ...arms(172, 6, 12) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: false,
  },
  row: {
    a: { pitch: 48, spine: 0, neck: -25, ...legs(66, 24), ...arms(48, 4, 10) },
    b: { pitch: 48, spine: 0, neck: -25, ...legs(66, 24), ...arms(-28, 88, 22) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  pullup: {
    a: { ...arms(168, 6, 24), ...legs(8, 30, 20) },
    b: { ...arms(38, 128, 42), ...legs(14, 40, 20) },
    ecc: "ba",
    anchor: { kind: "hands", y: 2.3 },
    flatFeet: false,
    side: false,
    props: ["bar"],
  },
  dip: {
    a: { pitch: 8, ...arms(-6, 4, 14), ...legs(8, 70, 20) },
    b: { pitch: 18, ...arms(-68, 86, 18), ...legs(14, 75, 20) },
    ecc: "ab",
    anchor: { kind: "hands", y: 1.2 },
    flatFeet: false,
    side: true,
    props: ["dips"],
  },
  curl: {
    a: { ...STAND, ...arms(0, 6, 8) },
    b: { ...STAND, ...arms(12, 140, 8) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  triceps: {
    a: { ...STAND, ...arms(165, 145, 10) },
    b: { ...STAND, ...arms(172, 6, 10) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  raise: {
    a: { ...STAND, ...arms(4, 12, 10) },
    b: { ...STAND, ...arms(10, 16, 86) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: false,
  },
  plank: {
    a: { neck: -8, ...arms(84, 92, 10) },
    b: { neck: -8, spine: 2, ...arms(84, 92, 10) },
    ecc: "ab",
    anchor: { kind: "solve", a: "hands", b: "toes", from: 55, to: 100 },
    flatFeet: false,
    side: true,
    tempo: "2-0-2-0",
  },
  crunch: {
    a: { pitch: -90, ...legs(62, 112), ...arms(150, 130, 40) },
    b: { pitch: -90, spine: 34, neck: 12, ...legs(62, 112), ...arms(150, 130, 40) },
    ecc: "ba",
    anchor: { kind: "pelvis", y: 0.13 },
    flatFeet: false,
    side: true,
  },
  bridge: {
    a: { ...legs(70, 105, -15), ...arms(-6, 4, 14) },
    b: { ...legs(8, 85, -15), ...arms(-6, 4, 14) },
    ecc: "ba",
    anchor: { kind: "solve", a: "heels", b: "back", from: -120, to: -50 },
    flatFeet: false,
    side: true,
  },
  calf: {
    a: { ...STAND, ...arms(0, 6, 8) },
    b: { ...STAND, ...arms(0, 6, 8), ...both("ankle", 32) },
    ecc: "ba",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: true,
  },
  legraise: {
    a: { ...arms(170, 4, 22), ...legs(4, 10, 20) },
    b: { ...arms(170, 4, 22), ...legs(96, 92, 20) },
    ecc: "ba",
    anchor: { kind: "hands", y: 2.3 },
    flatFeet: false,
    side: true,
    props: ["bar"],
  },
  jack: {
    a: { ...STAND, ...arms(0, 6, 8), ...both("hipAb", 2) },
    b: { ...STAND, ...arms(0, 10, 168), ...both("hipAb", 16) },
    ecc: "ab",
    anchor: { kind: "feet" },
    flatFeet: true,
    side: false,
    tempo: "0.4-0-0.4-0",
  },
  mobility: {
    a: { pitch: 90, spine: -14, neck: -20, ...legs(92, 92, 40), ...arms(90, 2, 8) },
    b: { pitch: 90, spine: 20, neck: 20, ...legs(92, 92, 40), ...arms(90, 2, 8) },
    ecc: "ab",
    anchor: { kind: "solve", a: "hands", b: "knees", from: 60, to: 120 },
    flatFeet: false,
    side: true,
    tempo: "2-1-2-1",
  },
};

/** The motion for an exercise: its own clip, else its pattern's, else standing squats. */
export function motionFor(animation: string | null, pattern: string, equipment: string[]): Motion {
  const byPattern: Record<string, string> = {
    push: "pushup",
    pull: "row",
    legs: "squat",
    core: "plank",
    mobility: "mobility",
    cardio: "jack",
  };
  const base = MOTIONS[animation ?? ""] ?? MOTIONS[byPattern[pattern] ?? ""] ?? MOTIONS.squat!;
  const m: Motion = { ...base, props: [...(base.props ?? [])] };
  const has = (s: string) => equipment.includes(s);
  // a barbell squat carries the bar on the back; a goblet squat holds the weight at the chest
  if (animation === "squat" && (has("barbell") || has("smith-machine"))) {
    m.barOn = "back";
    m.a = { ...m.a, ...arms(-10, 125, 72, 80) };
    m.b = { ...m.b, ...arms(-10, 125, 72, 80) };
  } else if (animation === "squat" && (has("dumbbells") || has("kettlebell"))) {
    m.a = { ...m.a, ...arms(28, 150, 14) };
    m.b = { ...m.b, ...arms(52, 150, 14) };
  }
  // a fly or a press without a bench is done standing (cables, machines, bands)
  if ((animation === "fly" || animation === "bench") && !has("bench") && !has("incline-bench")) {
    const stand = (p: Pose): Pose => ({ ...p, pitch: 6, ...legs(0, 4), spine: 0 });
    m.a = stand(m.a);
    m.b = stand(m.b);
    m.anchor = { kind: "feet" };
    m.flatFeet = true;
    m.props = [];
  }
  // a pushdown (cable, band) instead of an overhead extension
  if (animation === "triceps" && (has("cable") || has("bands"))) {
    m.a = { ...STAND, pitch: 8, ...arms(12, 100, 8) };
    m.b = { ...STAND, pitch: 8, ...arms(2, 4, 8) };
  }
  return m;
}

/** Tempo "3-1-1-0" → the four phase lengths in seconds (no phase shorter than a moment). */
export function phases(tempo: string | null | undefined, fallback = "2-0-1-1"): number[] {
  const parse = (t: string) => t.split("-").map(Number);
  let p = tempo ? parse(tempo) : parse(fallback);
  if (p.length !== 4 || p.some((x) => !Number.isFinite(x))) p = parse(fallback);
  return p.map((x, i) => (i % 2 === 0 ? Math.max(0.35, x) : Math.max(0.15, x)));
}

const ease = (t: number) => 0.5 - Math.cos(Math.PI * t) / 2;

/** The pose at a time in the rep cycle. */
export function poseAt(m: Motion, ph: number[], t: number): Pose {
  const [down, hold, up, rest] = ph as [number, number, number, number];
  const total = down + hold + up + rest;
  const x = t % total;
  // the eccentric half first: from the start of the lowering
  const [from, to] = m.ecc === "ab" ? [m.a, m.b] : [m.b, m.a];
  let k = 0;
  if (x < down) k = ease(x / down);
  else if (x < down + hold) k = 1;
  else if (x < down + hold + up) k = 1 - ease((x - down - hold) / up);
  const out: Pose = {};
  const keys = new Set([...Object.keys(from), ...Object.keys(to)]) as Set<Joint>;
  for (const j of keys) out[j] = (from[j] ?? 0) + ((to[j] ?? 0) - (from[j] ?? 0)) * k;
  return out;
}
