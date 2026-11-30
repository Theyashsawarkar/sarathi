/**
 * The parts that think: Saṃvāda (the chat) and the planner. Both go through
 * the provider-agnostic model layer, and both answer in JSON that is
 * checked before anything is written.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { addDays, crisisSigns, HELPLINE, MODES } from "@sarathi/core";
import type { Models } from "@sarathi/models";
import { AREAS, KarmaInput } from "@sarathi/protocol";
import { z } from "zod";
import { rhythmState, whyNow } from "./features/rhythm/state.js";
import type { Store } from "./store.js";

const PROMPTS = join(dirname(fileURLToPath(import.meta.url)), "../../../prompts");
export function prompt(name: string, vars: Record<string, string> = {}): string {
  const text = readFileSync(join(PROMPTS, `${name}.md`), "utf8");
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Verses Sārathi may point to, with their themes (tags only; the text comes from the library). */
export const VERSE_THEMES: Record<string, string[]> = {
  "BG 2.3": ["courage", "weakness", "rousing"],
  "BG 2.14": ["endurance", "pain", "discomfort"],
  "BG 2.38": ["equanimity", "duty"],
  "BG 2.40": ["effort", "beginning", "no effort lost"],
  "BG 2.47": ["duty", "results", "anxiety"],
  "BG 2.48": ["equanimity", "success", "failure"],
  "BG 2.50": ["skill", "work", "excellence"],
  "BG 2.62": ["desire", "anger", "craving"],
  "BG 2.63": ["anger", "delusion", "losing control"],
  "BG 3.8": ["action", "laziness", "duty"],
  "BG 3.19": ["work", "detachment"],
  "BG 3.21": ["example", "leadership", "others"],
  "BG 3.35": ["svadharma", "comparison", "own path"],
  "BG 4.39": ["faith", "learning", "discipline"],
  "BG 4.40": ["doubt"],
  "BG 6.5": ["self-effort", "rising", "self"],
  "BG 6.6": ["self", "mind", "enemy"],
  "BG 6.16": ["moderation", "food", "sleep"],
  "BG 6.17": ["moderation", "routine", "food", "sleep", "balance"],
  "BG 6.26": ["focus", "mind", "wandering"],
  "BG 6.34": ["mind", "restless", "struggle"],
  "BG 6.35": ["practice", "habit", "detachment", "mind"],
  "BG 6.40": ["hope", "setback", "good effort"],
  "BG 16.21": ["desire", "anger", "greed"],
  "BG 17.15": ["speech", "people"],
  "BG 18.47": ["svadharma", "own path", "comparison"],
  "BG 18.66": ["surrender", "fear", "worry"],
  "BG 18.73": ["clarity", "resolve", "doubt"],
  "BG 18.78": ["victory", "together"],
};

const Action = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add_expense"),
    amount: z.number().positive(),
    category: z.string().min(1),
    note: z.string().optional(),
    day: z.string().optional(),
  }),
  z.object({
    type: z.literal("complete_karma"),
    id: z.number().int(),
    effort: z.number().int().min(1).max(5).optional(),
    mood: z.number().int().min(1).max(5).optional(),
    note: z.string().optional(),
  }),
  z.object({ type: z.literal("skip_karma"), id: z.number().int(), reason: z.string().optional() }),
  z.object({
    type: z.literal("add_karma"),
    day: z.string(),
    area: z.enum(AREAS),
    title: z.string().min(1),
    at: z.string().optional(),
    minutes: z.number().int().optional(),
  }),
  z.object({
    type: z.literal("answer_deviation"),
    id: z.number().int(),
    answer: z.string().min(1),
  }),
  z.object({
    type: z.literal("pin_mode"),
    mode: z.enum(["sakha", "guru", "acharya", "yoddha"]).nullable(),
  }),
  z.object({
    type: z.literal("review"),
    day: z.string(),
    mood: z.number().int().min(1).max(5).optional(),
    energy: z.number().int().min(1).max(5).optional(),
    win: z.string().optional(),
    struggle: z.string().optional(),
  }),
]);

const Reply = z.object({
  reply: z.string().min(1),
  mode: z.enum(["sakha", "guru", "acharya", "yoddha"]).catch("sakha"),
  verse: z.string().nullable().optional(),
  learnt: z
    .array(z.object({ area: z.string(), key: z.string(), value: z.string() }))
    .catch([])
    .default([]),
  actions: z.array(z.unknown()).catch([]).default([]),
  /** the deviation id when the reply asks the day's "Why?" question */
  asked_why: z.number().int().nullable().optional().catch(null),
});

/** What the areas still need, so Sārathi knows what to ask. */
const NEEDS: Record<string, string[]> = {
  body: ["height_weight", "sleep", "exercise", "food"],
  mind: ["stress", "focus"],
  career: ["role", "skills", "learning"],
  money: ["income", "fixed_costs"],
  people: ["family", "friends"],
  style: ["hair", "skin_routine", "clothes"],
  habits: ["wake_time", "sleep_time"],
};

export async function gaps(store: Store): Promise<string[]> {
  const facts = await store.facts();
  const have = new Set(facts.map((f) => `${f.area}:${f.key}`));
  const out: string[] = [];
  for (const [area, keys] of Object.entries(NEEDS)) {
    const missing = keys.filter(
      (k) => ![...have].some((h) => h.startsWith(`${area}:`) && h.includes(k)),
    );
    if (missing.length) out.push(`${area}: ${missing.join(", ")}`);
  }
  if (!(await store.visions()).length)
    out.push("visions: who they want to be in 5 years, 1 year, 90 days");
  if (!(await store.goals({ status: "active" })).length) out.push("goals: none set yet");
  return out;
}

export interface ChatResult {
  reply: string;
  mode: string;
  verse: string | null;
  learnt: number;
  actions: { type: string; ok: boolean; error?: string; detail?: Record<string, unknown> }[];
}

/** One turn of Saṃvāda: saves the user's words, asks the model, applies what it found, saves the reply. */
/** What the features add to every prompt (outfit, gym, calendar…); the daemon sets it. */
let extraContext: (day: string) => Promise<string> = async () => "";
export function setExtraContext(fn: (day: string) => Promise<string>): void {
  extraContext = fn;
}

/** Actions the features add to Saṃvāda (meals, outfits, workouts…); the daemon sets them. */
export interface ExtraAction {
  type: string;
  example: string;
  when: string;
  parse: (raw: unknown) => { ok: true; value: unknown } | { ok: false };
  run: (args: unknown) => Promise<unknown>;
}
let extraActions: ExtraAction[] = [];
export function setExtraActions(list: ExtraAction[]): void {
  extraActions = list;
}

export async function chat(store: Store, models: Models, text: string): Promise<ChatResult> {
  await store.say("user", text);
  const u = await store.user();
  const today = await store.today();
  const ctx = await store.context(7);
  const view = await store.todayView(today);
  const history = await store.messages({ limit: 30 });
  const crisis = crisisSigns(text);
  const rhythm = await rhythmState(store, today).catch(() => null);
  const pinned = rhythm?.pinned ?? null;
  const why = await whyNow(store, {
    crisis,
    ...(rhythm?.burnout.overload ? { overload: true } : {}),
  }).catch(() => ({ ok: false as const, why: "unknown", deviation: null }));
  const versesList = (
    await Promise.all(
      Object.keys(VERSE_THEMES).map(async (id) => {
        const v = await store.verse(id);
        return v ? `${id} [${VERSE_THEMES[id]?.join(", ")}]` : null;
      }),
    )
  ).filter(Boolean);
  const system = [
    prompt("sarathi", { addressAs: u.addressAs }),
    `NOW: ${today} ${ctx.now} (${u.timezone})`,
    `TODAY (karma): ${JSON.stringify(view.karma.map((k) => ({ id: k.id, title: k.title, at: k.at, status: k.status, area: k.area })))}`,
    `LEVEL: adhyāya ${view.level.adhyaya} (${view.level.name}), puṇya ${view.punyaTotal}, tapas ${view.tapas} days`,
    `MONEY TODAY: ${view.money ? `${JSON.stringify(view.money)} (paise)` : "no budget set yet"}`,
    `WHAT YOU KNOW: ${JSON.stringify(ctx.facts)}`,
    `VISIONS: ${JSON.stringify(ctx.visions)}`,
    `GOALS: ${JSON.stringify(ctx.goals)}`,
    `DEVIATIONS (unanswered; record an answer only when they give one): ${JSON.stringify(ctx.deviations)}`,
    why.ok && why.deviation
      ? `WHY? You may ask ONE gentle, skippable question today about this deviation, only if the moment is calm, and then put its id in "asked_why": ${JSON.stringify(why.deviation)}`
      : `WHY? Don't ask about misses now (${why.why}).`,
    pinned
      ? `VOICE: the user pinned the ${MODES[pinned]} mode: always answer in "${pinned}".`
      : rhythm?.load.voice === "sakha"
        ? "VOICE: they're overloaded (sleep and mood falling, late screens): be the friend (sakha), light and kind; no pushing."
        : "",
    `GAPS (ask about these, one at a time, when it fits): ${JSON.stringify(await gaps(store))}`,
    `VERSES you may point to: ${versesList.join("; ") || "none imported yet: use null"}`,
    extraActions.length
      ? `MORE ACTIONS you may use:\n${extraActions.map((a) => `- ${a.when}: ${a.example}`).join("\n")}`
      : "",
    await extraContext(today).catch(() => ""),
    crisis
      ? `CRISIS: what they just wrote may be a sign of crisis (self-harm or hopelessness). Stop coaching. Drop the theme, the karma and every plan. Answer plainly, with care and warmth, in a few short sentences; say you are not a therapist; ask if they are safe right now; give the help line: ${HELPLINE.name} ${HELPLINE.phone} (or ${HELPLINE.alt}), free, any time; in danger call ${HELPLINE.emergency}. No verse, no actions, mode "sakha".`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const msgs = [
    { role: "system" as const, content: system },
    ...history.slice(0, -1).map((m) => ({
      role: m.role === "user" ? ("user" as const) : ("assistant" as const),
      content: m.role === "user" ? m.content : JSON.stringify({ reply: m.content, mode: m.mode }),
    })),
    { role: "user" as const, content: text },
  ];
  const { value } = await models.json("chat", { messages: msgs, temperature: 0.7 });
  const r = Reply.parse(value);
  if (crisis) {
    // care first: no coaching, no verse, nothing written for them
    r.mode = "sakha";
    r.verse = null;
    r.actions = [];
    if (!r.reply.includes(HELPLINE.phone))
      r.reply += `\n\nYou don't have to carry this alone. ${HELPLINE.name} is free and open all day: call ${HELPLINE.phone} (or ${HELPLINE.alt}). If you're in danger right now, call ${HELPLINE.emergency}.`;
  } else if (pinned) r.mode = pinned;
  if (!crisis && why.ok && why.deviation && r.asked_why === why.deviation.id)
    await store.markAsked([why.deviation.id]);
  // A verse is shown only if it is really in the library.
  const verse = r.verse && (await store.verse(r.verse)) ? r.verse : null;
  if (r.learnt.length)
    await store.learn(r.learnt.map((f) => ({ ...f, source: "samvada" as const, confidence: 0.8 })));
  const results: ChatResult["actions"] = [];
  for (const raw of r.actions) {
    const p = Action.safeParse(raw);
    const type = String((raw as { type?: unknown })?.type ?? "?");
    const extra = p.success ? undefined : extraActions.find((x) => x.type === type);
    if (extra) {
      const q = extra.parse(raw);
      if (!q.ok) results.push({ type, ok: false, error: "not understood" });
      else
        try {
          const out = await extra.run(q.value);
          results.push({ type, ok: true, detail: (out ?? {}) as Record<string, unknown> });
        } catch (e) {
          results.push({ type, ok: false, error: e instanceof Error ? e.message : String(e) });
        }
      continue;
    }
    if (!p.success) {
      results.push({
        type: String((raw as { type?: unknown })?.type ?? "?"),
        ok: false,
        error: "not understood",
      });
      continue;
    }
    const a = p.data;
    try {
      if (a.type === "add_expense")
        await store.addExpense({
          amount: a.amount,
          category: a.category,
          source: "voice",
          ...(a.note ? { note: a.note } : {}),
          ...(a.day ? { day: a.day } : {}),
        });
      else if (a.type === "complete_karma")
        await store.complete(a.id, {
          ...(a.effort ? { effort: a.effort } : {}),
          ...(a.mood ? { mood: a.mood } : {}),
          ...(a.note ? { note: a.note } : {}),
        });
      else if (a.type === "skip_karma") await store.skip(a.id, a.reason);
      else if (a.type === "add_karma")
        await store.addKarma(a.day, {
          area: a.area,
          title: a.title,
          ...(a.at ? { at: a.at } : {}),
          ...(a.minutes ? { minutes: a.minutes } : {}),
        });
      else if (a.type === "answer_deviation") await store.answerDeviation(a.id, a.answer);
      else if (a.type === "pin_mode") await store.updateUser({ settings: { persona: a.mode } });
      else if (a.type === "review")
        await store.review(
          {
            day: a.day,
            ...(a.mood ? { mood: a.mood } : {}),
            ...(a.energy ? { energy: a.energy } : {}),
            ...(a.win ? { win: a.win } : {}),
            ...(a.struggle ? { struggle: a.struggle } : {}),
          },
          false,
        );
      const { type: _t, ...detail } = a;
      results.push({ type: a.type, ok: true, detail });
    } catch (e) {
      results.push({ type: a.type, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  await store.say(
    "sarathi",
    r.reply,
    {
      ...(verse ? { verse } : {}),
      learnt: r.learnt.length,
      actions: results,
      ...(crisis ? { helpline: HELPLINE } : {}),
    },
    r.mode,
  );
  return { reply: r.reply, mode: r.mode, verse, learnt: r.learnt.length, actions: results };
}

const PlanOut = z.object({
  summary: z.string().min(1),
  reason: z.string().min(1),
  message: z.string().optional(),
  karma: z.array(z.unknown()).min(1).max(15),
});

/** What runs after a day is planned (the calendar writes it, rhythm predicts it). Features register here. */
type Planned = (store: Store, models: Models, day: string) => Promise<void>;
const planned: { name: string; fn: Planned }[] = [];
export function onPlanned(name: string, fn: Planned): void {
  const i = planned.findIndex((p) => p.name === name);
  if (i >= 0) planned[i] = { name, fn };
  else planned.push({ name, fn });
}
/** Runs every after-plan step for a day; one failing doesn't stop the rest. */
export async function afterPlan(
  store: Store,
  models: Models,
  day: string,
  log: (m: string) => void = () => {},
): Promise<void> {
  for (const p of planned)
    try {
      await p.fn(store, models, day);
    } catch (e) {
      log(`after planning ${day}, ${p.name} failed: ${String(e)}`);
    }
}

/** Builds a day's karma (tomorrow by default) and records it as a new plan version. */
export async function planDay(
  store: Store,
  models: Models,
  day?: string,
  opts: { note?: string; log?: (m: string) => void } = {},
) {
  const target = day ?? addDays(await store.today(), 1);
  const ctx = await store.context(14);
  const rhythm = await rhythmState(store, target).catch(() => null);
  const load = rhythm
    ? `LOAD for ${target}: ${rhythm.load.load}, at most ${rhythm.load.maxKarma} karma.${rhythm.load.reasons.length ? ` Why: ${rhythm.load.reasons.join("; ")}.` : ""}`
    : "";
  const { value, result } = await models.json("plan", {
    messages: [
      { role: "system", content: prompt("planner") },
      {
        role: "user",
        content: `Plan ${target}.${opts.note ? `\n\nNOTE: ${opts.note}` : ""}\n\n${load}\n\nCONTEXT:\n${JSON.stringify(ctx)}\n\n${await extraContext(target).catch(() => "")}`,
      },
    ],
    temperature: 0.4,
  });
  const out = PlanOut.parse(value);
  const problems: string[] = [];
  let karma = out.karma.flatMap((k) => {
    // Models write null or "" for "none"; the schema wants the key left out.
    const clean = Object.fromEntries(
      Object.entries(k as Record<string, unknown>).filter(([, v]) => v !== null && v !== ""),
    );
    const p = KarmaInput.safeParse(clean);
    if (!p.success)
      problems.push(
        `${JSON.stringify(k).slice(0, 120)}: ${p.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
      );
    return p.success ? [p.data] : [];
  });
  if (!karma.length) throw new Error(`the planner gave no usable karma:\n${problems.join("\n")}`);
  // a lighter plan is a rule, not a wish: never more than the load allows
  if (rhythm && karma.length > rhythm.load.maxKarma) karma = karma.slice(0, rhythm.load.maxKarma);
  const plan = await store.commitPlan({
    summary: out.summary,
    reason: out.reason,
    body: { day: target, karma, ...(rhythm ? { load: rhythm.load.load } : {}) },
    author: `${result.provider}${result.model && result.model !== "default" ? `:${result.model}` : ""}`,
  });
  await store.setDay(target, karma, plan.id);
  if (out.message)
    await store.say("sarathi", out.message, { plan: plan.version, day: target }, "guru");
  await afterPlan(store, models, target, opts.log);
  return { plan, day: target, karma: await store.day(target), message: out.message ?? null };
}

/** Re-plans the rest of a day (a clashing meeting, a change of plans); done karma stay. */
export function replanRest(store: Store, models: Models, day: string, note: string) {
  return planDay(store, models, day, { note });
}
