/**
 * The contract between the daemon, the dashboard, the phone app and the
 * MCP tools. Inputs are validated with these schemas on the daemon.
 */
import { z } from "zod";

export const AREAS = ["body", "mind", "career", "money", "people", "style", "habits"] as const;
export const Area = z.enum(AREAS);
export type Area = z.infer<typeof Area>;

export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day is YYYY-MM-DD");
export const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "a time is HH:MM");

export const KarmaStatus = z.enum(["pending", "done", "skipped", "moved"]);
export type KarmaStatus = z.infer<typeof KarmaStatus>;

export const KarmaInput = z.object({
  area: Area,
  title: z.string().min(1).max(200),
  detail: z.string().max(4000).optional(),
  at: HHMM.optional(),
  minutes: z.number().int().min(1).max(600).default(15),
  punya: z.number().int().min(0).max(200).optional(),
  kind: z.enum(["karma", "nitya"]).default("karma"),
  goalId: z.number().int().optional(),
});
export type KarmaInput = z.input<typeof KarmaInput>;

export const Karma = z.object({
  id: z.number(),
  day: Day,
  area: z.string(),
  title: z.string(),
  detail: z.string().nullable(),
  at: z.string().nullable(),
  minutes: z.number(),
  punya: z.number(),
  kind: z.string(),
  status: KarmaStatus,
  doneAt: z.string().nullable(),
  goalId: z.number().nullable(),
});
export type Karma = z.infer<typeof Karma>;

export const Feedback = z.object({
  effort: z.number().int().min(1).max(5).optional(),
  mood: z.number().int().min(1).max(5).optional(),
  note: z.string().max(4000).optional(),
  skipReason: z.string().max(1000).optional(),
});
export type Feedback = z.infer<typeof Feedback>;

export const FactInput = z.object({
  area: z.string().min(1).max(40),
  key: z.string().min(1).max(120),
  value: z.string().min(1).max(8000),
  source: z.enum(["intake", "samvada", "sandhya", "watcher", "manual"]).default("intake"),
  confidence: z.number().min(0).max(1).default(1),
});
export type FactInput = z.input<typeof FactInput>;

export const GoalInput = z.object({
  area: Area,
  title: z.string().min(1).max(200),
  why: z.string().max(4000).optional(),
  metric: z.string().max(200).optional(),
  target: z.string().max(200).optional(),
  due: Day.optional(),
  parentId: z.number().int().optional(),
});

export const ReviewInput = z.object({
  day: Day,
  mood: z.number().int().min(1).max(5).optional(),
  energy: z.number().int().min(1).max(5).optional(),
  win: z.string().max(4000).optional(),
  struggle: z.string().max(4000).optional(),
  note: z.string().max(8000).optional(),
});

export const ExpenseInput = z.object({
  day: Day.optional(),
  /** rupees, may have paise */
  amount: z.number().positive().max(10_000_000),
  category: z.string().min(1).max(40),
  note: z.string().max(400).optional(),
  source: z.enum(["sms", "voice", "manual"]).default("manual"),
});
export type ExpenseInput = z.input<typeof ExpenseInput>;

export const BudgetInput = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  kind: z.enum(["income", "fixed", "flex", "saving"]),
  category: z.string().min(1).max(40),
  amount: z.number().min(0).max(100_000_000),
});

export const ChatInput = z.object({
  text: z.string().min(1).max(8000),
});

/** What the widget and the Today screen show. */
export interface TodayView {
  day: string;
  addressAs: string;
  karma: Karma[];
  next: Karma | null;
  punyaToday: number;
  punyaTotal: number;
  level: { adhyaya: number; name: string; into: number; needed: number };
  tapas: number;
  money: { allowance: number; spent: number; left: number } | null;
  verse: VerseView | null;
  reviewOpen: boolean;
}

export interface VerseView {
  id: string;
  sanskrit: string;
  transliteration: string | null;
  translation: string | null;
  translator: string | null;
  source: string;
}

export interface ListQuery {
  q?: string;
  sort?: string;
}
