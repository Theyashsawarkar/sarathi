/**
 * Sārathi's data. Every row carries user_id: one user now, a product later.
 * Money is in paise (integers), times are timestamptz, days are `date`
 * in the user's own timezone.
 */
import {
  bigserial,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true });
const created = () => ts("created_at").notNull().defaultNow();

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** How Sārathi addresses them by default (Pārtha). */
  addressAs: text("address_as").notNull().default("Pārtha"),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  /** wake, sleep, planning hour, persona strength, money settings… */
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
});

/** Everything learnt about the user, one fact a row; a newer fact supersedes. */
export const profileFacts = pgTable(
  "profile_facts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    area: text("area").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    /** intake, samvada, sandhya, watcher, manual */
    source: text("source").notNull(),
    confidence: real("confidence").notNull().default(1),
    createdAt: created(),
    supersededAt: ts("superseded_at"),
  },
  (t) => [index("profile_facts_user_area").on(t.userId, t.area, t.key)],
);

/** Who they want to become, per horizon. */
export const visions = pgTable("visions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  horizon: text("horizon").notNull(),
  text: text("text").notNull(),
  createdAt: created(),
  supersededAt: ts("superseded_at"),
});

export const goals = pgTable("goals", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  parentId: integer("parent_id"),
  area: text("area").notNull(),
  title: text("title").notNull(),
  why: text("why"),
  metric: text("metric"),
  target: text("target"),
  due: date("due"),
  /** active, done, dropped, paused */
  status: text("status").notNull().default("active"),
  createdAt: created(),
});

/** Every version of the plan (Yātrā): what changed and why. */
export const plans = pgTable("plans", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  version: integer("version").notNull(),
  summary: text("summary").notNull(),
  reason: text("reason").notNull(),
  body: jsonb("body").$type<Record<string, unknown>>().notNull().default({}),
  /** who wrote it: the agent's name, or "sarathi" */
  author: text("author").notNull(),
  createdAt: created(),
});

/** Tasks (karma) for a day. nitya = a daily routine item. */
export const karma = pgTable(
  "karma",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    planId: integer("plan_id"),
    goalId: integer("goal_id"),
    area: text("area").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    /** "HH:MM" in the user's timezone, or null for any time */
    at: text("at"),
    minutes: integer("minutes").notNull().default(15),
    punya: integer("punya").notNull().default(10),
    kind: text("kind").notNull().default("karma"),
    /** pending, done, skipped, moved */
    status: text("status").notNull().default("pending"),
    doneAt: ts("done_at"),
    calendarEventId: text("calendar_event_id"),
    sort: integer("sort").notNull().default(0),
    createdAt: created(),
  },
  (t) => [index("karma_user_day").on(t.userId, t.day)],
);

/** The card after each karma. */
export const karmaFeedback = pgTable("karma_feedback", {
  id: serial("id").primaryKey(),
  karmaId: integer("karma_id")
    .notNull()
    .references(() => karma.id),
  /** 1–5 */
  effort: integer("effort"),
  mood: integer("mood"),
  note: text("note"),
  skipReason: text("skip_reason"),
  createdAt: created(),
});

/** Sandhyā: the evening review that closes a day. */
export const dayReviews = pgTable(
  "day_reviews",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    mood: integer("mood"),
    energy: integer("energy"),
    win: text("win"),
    struggle: text("struggle"),
    note: text("note"),
    expensesLogged: boolean("expenses_logged").notNull().default(false),
    closedAt: ts("closed_at"),
  },
  (t) => [uniqueIndex("day_reviews_user_day").on(t.userId, t.day)],
);

/** Saṃvāda: the one conversation. */
export const messages = pgTable(
  "messages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    /** user, sarathi, system */
    role: text("role").notNull(),
    content: text("content").notNull(),
    /** sakha, guru, acharya, yoddha */
    mode: text("mode"),
    /** a verse id quoted with it, and anything else the app shows */
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: created(),
  },
  (t) => [index("messages_user_time").on(t.userId, t.createdAt)],
);

/** Everything the watchers (Sākṣī) saw. */
export const events = pgTable(
  "events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    source: text("source").notNull(),
    kind: text("kind").notNull(),
    at: ts("at").notNull(),
    endAt: ts("end_at"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [index("events_user_source_at").on(t.userId, t.source, t.at)],
);

/** Artha: income, fixed costs and flexible budgets per month. */
export const budgets = pgTable(
  "budgets",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    /** YYYY-MM */
    month: text("month").notNull(),
    /** income, fixed, flex, saving */
    kind: text("kind").notNull(),
    category: text("category").notNull(),
    amountPaise: integer("amount_paise").notNull(),
  },
  (t) => [uniqueIndex("budgets_month_kind_cat").on(t.userId, t.month, t.kind, t.category)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    category: text("category").notNull(),
    note: text("note"),
    /** sms, voice, manual */
    source: text("source").notNull().default("manual"),
    confirmed: boolean("confirmed").notNull().default(true),
    createdAt: created(),
  },
  (t) => [index("expenses_user_day").on(t.userId, t.day)],
);

/** Where life went off the plan, and what they said about it. */
export const deviations = pgTable("deviations", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  day: date("day").notNull(),
  karmaId: integer("karma_id"),
  what: text("what").notNull(),
  askedAt: ts("asked_at"),
  answer: text("answer"),
  createdAt: created(),
});

/**
 * The verse library. Only verses imported from a published edition, with
 * the source named; nothing here is ever generated.
 */
export const verses = pgTable("verses", {
  /** e.g. "BG 2.47" */
  id: text("id").primaryKey(),
  work: text("work").notNull(),
  chapter: integer("chapter").notNull(),
  verse: integer("verse").notNull(),
  sanskrit: text("sanskrit").notNull(),
  transliteration: text("transliteration"),
  translation: text("translation"),
  translator: text("translator"),
  source: text("source").notNull(),
  /** themes a verse fits: duty, fear, discipline, mind… */
  themes: text("themes").array().notNull().default([]),
});

/** Every AI call: which job, which provider, what it cost. */
export const modelCalls = pgTable("model_calls", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  job: text("job").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  costUsd: real("cost_usd"),
  ms: integer("ms").notNull(),
  ok: boolean("ok").notNull(),
  error: text("error"),
  createdAt: created(),
});

// ───────────────────────── phases 3–9 ─────────────────────────
// Rows the phone makes carry `client_id` (made on the phone), so a resend
// from its offline outbox never doubles.

/** Phone-made ids for the tables above (one table, so old ones stay as they are). */
export const clientIds = pgTable("client_ids", {
  clientId: text("client_id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  /** what the call made: { table, id } or the stored answer */
  result: jsonb("result").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
});

/** Measurements over time: weight, sleep, steps, heart rate, pages, lifts… */
export const metrics = pgTable(
  "metrics",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(),
    at: ts("at").notNull(),
    value: real("value").notNull(),
    unit: text("unit"),
    /** health-connect, manual, assessment, watcher… */
    source: text("source").notNull().default("manual"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("metrics_user_kind_at").on(t.userId, t.kind, t.at),
    uniqueIndex("metrics_dedupe").on(t.userId, t.kind, t.at, t.source),
  ],
);

/** Day 0 and the monthly baseline: wheel of life, fitness test, measurements. */
export const assessments = pgTable("assessments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull(), // day0, monthly
  day: date("day").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
});

/** Each night's prediction for tomorrow, scored the next night. */
export const predictions = pgTable(
  "predictions",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    /** karma (chance it's done), mood, energy, bedtime, screen */
    kind: text("kind").notNull(),
    karmaId: integer("karma_id"),
    expected: jsonb("expected").$type<Record<string, unknown>>().notNull(),
    actual: jsonb("actual").$type<Record<string, unknown>>(),
    /** 0–1, how close it was */
    score: real("score"),
    scoredAt: ts("scored_at"),
    createdAt: created(),
  },
  (t) => [index("predictions_user_day").on(t.userId, t.day)],
);

/** Patterns found in deviations and data ("gym fails after late Sundays"). */
export const patterns = pgTable("patterns", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  area: text("area"),
  text: text("text").notNull(),
  evidence: jsonb("evidence").$type<unknown[]>().notNull().default([]),
  confidence: real("confidence").notNull().default(0.5),
  createdAt: created(),
  supersededAt: ts("superseded_at"),
});

/** The weekly review, the monthly letter, the burnout notes. */
export const letters = pgTable(
  "letters",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    kind: text("kind").notNull(), // weekly, monthly
    /** 2026-W48 or 2026-11 */
    period: text("period").notNull(),
    mode: text("mode"),
    body: text("body").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: created(),
  },
  (t) => [uniqueIndex("letters_user_kind_period").on(t.userId, t.kind, t.period)],
);

/** Every photo the user gave: face, hair, skin, body, outfit, wardrobe, label, meal, gym, progress. */
export const photos = pgTable("photos", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull(),
  /** under ~/.local/share/sarathi/photos */
  path: text("path").notNull(),
  takenAt: ts("taken_at").notNull().defaultNow(),
  analysis: jsonb("analysis").$type<Record<string, unknown>>(),
  createdAt: created(),
});

/** Face shape, hair, skin, measurements, palette (versioned: newest wins). */
export const appearance = pgTable("appearance", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  /** the seasonal palette: { season, best[], neutrals[], avoid[] } */
  palette: jsonb("palette").$type<Record<string, unknown>>(),
  photoIds: integer("photo_ids").array().notNull().default([]),
  createdAt: created(),
});

export const wardrobeItems = pgTable("wardrobe_items", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  photoId: integer("photo_id"),
  name: text("name").notNull(),
  /** top, bottom, layer, shoes, ethnic, accessory */
  type: text("type").notNull(),
  colour: text("colour"),
  fit: text("fit"),
  /** 1 (loungewear) – 5 (formal) */
  formality: integer("formality"),
  seasons: text("seasons").array().notNull().default([]),
  occasions: text("occasions").array().notNull().default([]),
  /** in, neutral, off */
  paletteFit: text("palette_fit"),
  wornCount: integer("worn_count").notNull().default(0),
  lastWorn: date("last_worn"),
  /** clean, laundry, gone */
  state: text("state").notNull().default("clean"),
  createdAt: created(),
});

export const outfits = pgTable(
  "outfits",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    itemIds: integer("item_ids").array().notNull().default([]),
    text: text("text").notNull(),
    weather: jsonb("weather").$type<Record<string, unknown>>(),
    occasion: text("occasion"),
    worn: boolean("worn").notNull().default(false),
    rating: integer("rating"),
    feedback: text("feedback"),
    createdAt: created(),
  },
  (t) => [index("outfits_user_day").on(t.userId, t.day)],
);

/** Skin care and grooming: each step becomes AM/PM karma. */
export const routines = pgTable("routines", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  /** skin, grooming, hair */
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  /** am, pm, weekly, monthly */
  slot: text("slot").notNull(),
  /** [{ step, productId?, note? }] */
  steps: jsonb("steps").$type<unknown[]>().notNull().default([]),
  /** e.g. "every 4 weeks" for a haircut; null for daily */
  every: text("every"),
  lastDone: date("last_done"),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const skinProducts = pgTable("skin_products", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  brand: text("brand"),
  ingredients: text("ingredients").array().notNull().default([]),
  /** cleanser, moisturiser, sunscreen, retinoid, acid, serum… */
  role: text("role"),
  opened: date("opened"),
  runsOut: date("runs_out"),
  photoId: integer("photo_id"),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const shoppingList = pgTable("shopping_list", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  item: text("item").notNull(),
  why: text("why"),
  /** clothes, skin, gym, books, home… */
  category: text("category").notNull().default("clothes"),
  pricePaise: integer("price_paise"),
  link: text("link"),
  priority: integer("priority").notNull().default(3),
  bought: boolean("bought").notNull().default(false),
  boughtAt: ts("bought_at"),
  createdAt: created(),
});

/** Darśana: imagined pictures (future self, try-on, haircut). Always labelled imagined. */
export const generatedImages = pgTable("generated_images", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  kind: text("kind").notNull(), // future, try-on, haircut, beard
  sourcePhotoIds: integer("source_photo_ids").array().notNull().default([]),
  prompt: text("prompt").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  path: text("path").notNull(),
  costUsd: real("cost_usd"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  kept: boolean("kept").notNull().default(true),
  createdAt: created(),
});

export const meals = pgTable(
  "meals",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    day: date("day").notNull(),
    at: ts("at").notNull().defaultNow(),
    /** breakfast, lunch, snack, dinner */
    slot: text("slot"),
    text: text("text").notNull(),
    photoId: integer("photo_id"),
    kcal: integer("kcal"),
    proteinG: real("protein_g"),
    /** photo (estimated), voice, typed */
    source: text("source").notNull().default("typed"),
    confirmed: boolean("confirmed").notNull().default(true),
    createdAt: created(),
  },
  (t) => [index("meals_user_day").on(t.userId, t.day)],
);

// ── Gym ──

export const places = pgTable("places", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  name: text("name").notNull(),
  /** gym, home, travel */
  kind: text("kind").notNull().default("gym"),
  isDefault: boolean("is_default").notNull().default(false),
  createdAt: created(),
});

export const equipment = pgTable("equipment", {
  id: serial("id").primaryKey(),
  placeId: integer("place_id")
    .notNull()
    .references(() => places.id),
  /** a catalog slug: barbell, dumbbells, bench, cable, pullup-bar, bodyweight… */
  slug: text("slug").notNull(),
  minKg: real("min_kg"),
  maxKg: real("max_kg"),
  stepKg: real("step_kg"),
  note: text("note"),
});

/** The exercise library: how each is done, with the cues. Seeded from the repo. */
export const exercises = pgTable("exercises", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  /** push, pull, legs, core, cardio, mobility */
  pattern: text("pattern").notNull(),
  muscles: text("muscles").array().notNull().default([]),
  equipment: text("equipment").array().notNull().default([]),
  compound: boolean("compound").notNull().default(false),
  setup: text("setup").notNull(),
  procedure: text("procedure").array().notNull().default([]),
  breathing: text("breathing").notNull(),
  mistakes: text("mistakes").array().notNull().default([]),
  easier: text("easier"),
  harder: text("harder"),
  cues: text("cues").array().notNull().default([]),
  /** "2-0-1-0" down-pause-up-pause seconds */
  tempo: text("tempo"),
  /** an animation clip id in the app's mannequin, if one exists */
  animation: text("animation"),
});

/** A training programme (versioned like plans). */
export const programmes = pgTable("programmes", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  /** strength, muscle, endurance, general */
  goal: text("goal").notNull(),
  /** { days: [{ name, exercises: [{ slug, sets, reps, kg?, rpe?, restS, tempo? }] }], deloadEvery } */
  body: jsonb("body").$type<Record<string, unknown>>().notNull(),
  week: integer("week").notNull().default(1),
  active: boolean("active").notNull().default(true),
  createdAt: created(),
});

export const workouts = pgTable("workouts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  day: date("day").notNull(),
  karmaId: integer("karma_id"),
  programmeId: integer("programme_id"),
  placeId: integer("place_id"),
  /** the session planned: [{ slug, sets: [{ reps, kg, rpe, restS }] }] */
  planned: jsonb("planned").$type<unknown[]>().notNull().default([]),
  startedAt: ts("started_at"),
  endedAt: ts("ended_at"),
  feel: integer("feel"),
  note: text("note"),
  createdAt: created(),
});

export const sets = pgTable("sets", {
  id: serial("id").primaryKey(),
  workoutId: integer("workout_id")
    .notNull()
    .references(() => workouts.id),
  slug: text("slug").notNull(),
  idx: integer("idx").notNull(),
  plannedReps: integer("planned_reps"),
  actualReps: integer("actual_reps"),
  plannedKg: real("planned_kg"),
  actualKg: real("actual_kg"),
  seconds: integer("seconds"),
  rpe: real("rpe"),
  plannedRestS: integer("planned_rest_s"),
  actualRestS: integer("actual_rest_s"),
  /** [{ kind: "+15" | "-15" | "skip", at }] */
  adjustments: jsonb("adjustments").$type<unknown[]>().notNull().default([]),
  doneAt: ts("done_at").notNull().defaultNow(),
});

// ── Career ──

export const skills = pgTable(
  "skills",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    area: text("area").notNull().default("career"),
    /** 0–5 */
    level: real("level").notNull().default(1),
    lastUsed: date("last_used"),
    /** fresh, fading, outdated */
    freshness: text("freshness").notNull().default("fresh"),
    /** what changed in the world, when outdated */
    note: text("note"),
    evidence: jsonb("evidence").$type<unknown[]>().notNull().default([]),
    confirmed: boolean("confirmed").notNull().default(false),
    nextQuizAt: date("next_quiz_at"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("skills_user_name").on(t.userId, t.name)],
);

export const learningPaths = pgTable("learning_paths", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  goalId: integer("goal_id"),
  title: text("title").notNull(),
  why: text("why"),
  /** [{ title, kind: read|build|practise, done, karmaId? }] */
  steps: jsonb("steps").$type<unknown[]>().notNull().default([]),
  status: text("status").notNull().default("active"),
  createdAt: created(),
});

// ── Books (Vāgdevī) ──

export const books = pgTable(
  "books",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    /** Vāgdevī's id, when it came from there */
    externalId: text("external_id"),
    title: text("title").notNull(),
    author: text("author"),
    /** suggested, reading, finished, dropped */
    status: text("status").notNull().default("reading"),
    pages: integer("pages"),
    progress: real("progress"),
    why: text("why"),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
    createdAt: created(),
  },
  (t) => [index("books_user_status").on(t.userId, t.status)],
);

export const highlights = pgTable("highlights", {
  id: serial("id").primaryKey(),
  bookId: integer("book_id")
    .notNull()
    .references(() => books.id),
  text: text("text").notNull(),
  note: text("note"),
  at: ts("at").notNull().defaultNow(),
});

// ── The Kuṇḍalī ──

export const kundali = pgTable("kundali", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  /** [{ house 1–12, score 0–100, trend, facts[], placements[] }] */
  houses: jsonb("houses").$type<unknown[]>().notNull(),
  report: text("report").notNull(),
  createdAt: created(),
});

// ── Google Calendar ──

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id),
    calendarId: text("calendar_id").notNull(),
    googleId: text("google_id").notNull(),
    etag: text("etag"),
    title: text("title"),
    start: ts("start"),
    end: ts("end"),
    allDay: boolean("all_day").notNull().default(false),
    /** confirmed, cancelled */
    status: text("status").notNull().default("confirmed"),
    karmaId: integer("karma_id"),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("calendar_events_google").on(t.userId, t.calendarId, t.googleId),
    index("calendar_events_start").on(t.userId, t.start),
  ],
);

/** Product (phase 9): sign-in for people other than the first user. */
export const sessions = pgTable("sessions", {
  /** sha-256 of the token */
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id),
  label: text("label"),
  createdAt: created(),
  lastSeenAt: ts("last_seen_at"),
  revokedAt: ts("revoked_at"),
});
