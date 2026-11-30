/**
 * Programmes the model builds: the ask (goal, days, minutes, place), what it
 * is told (facts, injuries, goals, the equipment, the exercises that fit),
 * and the check of what comes back (zod; unknown or impossible exercises
 * are dropped and named).
 */
import type { Models } from "@sarathi/models";
import { z } from "zod";

export const GOALS = ["strength", "muscle", "endurance", "general"] as const;

export const BuildInput = z.object({
  goal: z.enum(GOALS),
  daysPerWeek: z.number().int().min(1).max(6).default(3),
  minutes: z.number().int().min(15).max(150).default(60),
  placeId: z.number().int().optional(),
  /** anything else: "knee hurts on deep squats", "want bigger shoulders" */
  notes: z.string().max(2000).optional(),
});
export type BuildInput = z.input<typeof BuildInput>;

const Reps = z.union([
  z.number().int().min(1).max(100),
  z.string().regex(/^\s*\d+\s*(?:[-–]\s*\d+)?\s*$/),
  z.tuple([z.number().int().min(1), z.number().int().min(1)]),
]);

const n = <T extends z.ZodType>(t: T) => t.nullable().optional();

export const ProgExercise = z.object({
  slug: z.string().min(1),
  sets: z.number().int().min(1).max(10),
  reps: n(Reps),
  seconds: n(z.number().int().min(5).max(600)),
  kg: n(z.number().min(0).max(400)),
  rpe: n(z.number().min(5).max(10)),
  restS: n(z.number().int().min(10).max(300)),
  tempo: n(z.string().regex(/^\d+-\d+-\d+-\d+$/)),
  group: n(z.string().max(4)),
  note: n(z.string().max(300)),
});

export const ProgDay = z.object({
  name: z.string().min(1).max(60),
  focus: n(z.string().max(200)),
  exercises: z.array(ProgExercise).min(1).max(14),
});

export const ProgBody = z.object({
  name: z.string().min(1).max(80),
  deloadEvery: n(z.number().int().min(3).max(8)),
  notes: n(z.string().max(2000)),
  progression: n(z.string().max(600)),
  days: z.array(ProgDay).min(1).max(7),
});
export type ProgBody = z.infer<typeof ProgBody>;

/** What is saved in programmes.body. */
export interface ProgrammeBody extends ProgBody {
  daysPerWeek: number;
  minutes: number;
  placeId: number | null;
  /** exercises the model named that aren't in the library or the place */
  dropped: string[];
  /** true when no injury was known: the page asks */
  askInjuries: boolean;
}

export interface Option {
  slug: string;
  name: string;
  pattern: string;
  muscles: string[];
  equipment: string[];
  compound: boolean;
  timed: boolean;
}

export async function buildProgramme(
  models: Models,
  input: z.output<typeof BuildInput>,
  known: {
    facts: { area: string; key: string; value: string }[];
    goals: { title: string; why: string | null }[];
    injuries: string[];
    equipment: string[];
    options: Option[];
  },
): Promise<ProgrammeBody> {
  const system = [
    "You are a careful strength coach writing a training programme for one person.",
    "Keep it general and conservative: standard exercises, sensible volume for their level, good form before load, no extreme advice. You are not a doctor or physiotherapist.",
    "If an injury or pain is known, avoid loading that area and pick gentler options; mention it in notes. Never diagnose.",
    "Use ONLY exercise slugs from the OPTIONS list (they fit the equipment at this place).",
    "Each day must fit the minutes given (warm-up included: start with a mobility item).",
    "Rest guidance: strength 120–180 s, muscle 60–90 s, endurance 30–45 s; heavy compound lifts at the top.",
    'Use double progression: a rep range per exercise (e.g. "8-12"); when every set reaches the top at RPE 8 or less, the weight goes up by the smallest step.',
    "Put a deload (lighter) week every 4–6 weeks (deloadEvery).",
    'Supersets or circuits: give exercises the same group letter ("A"); use them for isolation work or to save time, not for heavy compound lifts.',
    "kg: a cautious starting weight only when you can judge it from the facts, else null (the user finds it in the first session). Timed exercises use seconds instead of reps.",
    "Answer with one JSON object:",
    '{"name":"Upper/lower, 4 days","deloadEvery":5,"notes":"…","progression":"…","days":[{"name":"Upper A","focus":"…","exercises":[{"slug":"…","sets":3,"reps":"8-12","seconds":null,"kg":null,"rpe":8,"restS":90,"tempo":"3-1-1-0","group":null,"note":null}]}]}',
  ].join("\n");
  const user = [
    `GOAL: ${input.goal}; ${input.daysPerWeek} days a week; about ${input.minutes} minutes a session.`,
    input.notes ? `THEY SAID: ${input.notes}` : "",
    `INJURIES / PAIN known: ${known.injuries.length ? known.injuries.join("; ") : "none recorded (keep it gentle on joints)"}`,
    `FACTS: ${JSON.stringify(known.facts.slice(0, 60))}`,
    `GOALS: ${JSON.stringify(known.goals.slice(0, 12))}`,
    `EQUIPMENT here: ${known.equipment.join(", ")}`,
    `OPTIONS (slug | name | pattern | muscles | compound | timed):\n${known.options
      .map(
        (o) =>
          `${o.slug} | ${o.name} | ${o.pattern} | ${o.muscles.join(",")} | ${o.compound ? "compound" : "isolation"}${o.timed ? " | timed" : ""}`,
      )
      .join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const { value } = await models.json("programme", {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    maxTokens: 4000,
  });
  const body = ProgBody.parse(value);
  const ok = new Set(known.options.map((o) => o.slug));
  const dropped: string[] = [];
  const days = body.days
    .map((d) => ({
      ...d,
      exercises: d.exercises.filter((e) => {
        if (ok.has(e.slug)) return true;
        dropped.push(e.slug);
        return false;
      }),
    }))
    .filter((d) => d.exercises.length);
  if (!days.length) throw new Error("the programme had no exercises this place can do");
  return {
    ...body,
    days,
    daysPerWeek: input.daysPerWeek,
    minutes: input.minutes,
    placeId: input.placeId ?? null,
    dropped: [...new Set(dropped)],
    askInjuries: known.injuries.length === 0,
  };
}

/** Equipment proposed from a photo: catalog slugs only. */
export const Proposal = z.object({
  equipment: z
    .array(
      z.object({
        slug: z.string(),
        minKg: n(z.number().min(0).max(500)),
        maxKg: n(z.number().min(0).max(500)),
        note: n(z.string().max(200)),
      }),
    )
    .max(40),
});
