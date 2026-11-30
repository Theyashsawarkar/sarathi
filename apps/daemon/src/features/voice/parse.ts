/**
 * Quick voice paths: a spoken answer turned into a form's fields ("gym was
 * good, legs dead, 4 out of 5" → rating 4, effort 5, note…). The model is
 * asked for JSON; what comes back is checked here and anything that doesn't
 * fit is dropped, never guessed.
 */
import { z } from "zod";

export const PARSE_KINDS = ["feedback", "review", "expenses"] as const;
export type ParseKind = (typeof PARSE_KINDS)[number];

const scale = z.coerce.number().int().min(1).max(5);
/** a 1–5 field: out-of-range or unreadable becomes "not said" */
const opt5 = scale.optional().catch(undefined);
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .catch(undefined)
    .transform((s) => (s ? s : undefined));

export const FeedbackFields = z.object({
  /** how it went overall */
  rating: opt5,
  /** how hard it was */
  effort: opt5,
  mood: opt5,
  note: text(4000),
  /** said it was skipped, and why */
  skipped: z.boolean().optional().catch(undefined),
  skipReason: text(1000),
});
export const ReviewFields = z.object({
  mood: opt5,
  energy: opt5,
  win: text(4000),
  struggle: text(4000),
  note: text(8000),
});
const Expense = z.object({
  amount: z.coerce.number().positive().max(10_000_000),
  category: z.string().trim().min(1).max(40),
  note: text(400),
});
export const ExpensesFields = z.object({
  expenses: z
    .array(z.unknown())
    .catch([])
    .default([])
    .transform((list) =>
      list.flatMap((x) => {
        const r = Expense.safeParse(x);
        return r.success ? [r.data] : [];
      }),
    ),
});

export const PARSE_SCHEMAS = {
  feedback: FeedbackFields,
  review: ReviewFields,
  expenses: ExpensesFields,
} as const;

const SHAPES: Record<ParseKind, string> = {
  feedback: `{"rating":1-5|null,"effort":1-5|null,"mood":1-5|null,"note":"…"|null,"skipped":true|false,"skipReason":"…"|null}
rating = how it went overall ("4 out of 5", "it was great" ≈ 5, "meh" ≈ 3). effort = how hard it was ("legs dead", "brutal" ≈ 5, "easy" ≈ 2). mood = how they feel. note = the rest in their words, short.`,
  review: `{"mood":1-5|null,"energy":1-5|null,"win":"…"|null,"struggle":"…"|null,"note":"…"|null}
The day's review: mood and energy 1–5, the day's win and struggle in their words, short.`,
  expenses: `{"expenses":[{"amount":number (rupees),"category":"food|travel|groceries|bills|shopping|health|fun|other","note":"…"|null}]}
Every amount they spent, in rupees ("two fifty" = 250, "1.2k" = 1200). Nothing said: an empty list.`,
};

/** The messages for the model: the shape wanted and the person's words (Hindi, Marathi or English). */
export function parseMessages(kind: ParseKind, said: string) {
  return [
    {
      role: "system" as const,
      content: `Turn what the person said (English, Hindi or Marathi, often mixed) into form fields. Answer with one JSON object only, in this shape:\n${SHAPES[kind]}\nUse null for anything they didn't say. Never invent a number.`,
    },
    { role: "user" as const, content: said },
  ];
}

/** Checks the model's answer: only valid fields survive, nulls become "not said". */
export function checkParsed<K extends ParseKind>(
  kind: K,
  value: unknown,
): z.infer<(typeof PARSE_SCHEMAS)[K]> {
  const obj =
    typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null),
        )
      : {};
  return PARSE_SCHEMAS[kind].parse(obj) as z.infer<(typeof PARSE_SCHEMAS)[K]>;
}
