/**
 * The MCP server: how Claude Code (or Codex, Gemini CLI, any MCP agent)
 * reads and writes Sārathi. The intake runs here, and an agent can plan,
 * log and talk on the user's behalf. Reached through pranali's socket
 * (the daemon) or over stdio (`sarathi mcp`).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Models } from "@sarathi/models";
import { AREAS, Day, HHMM } from "@sarathi/protocol";
import { z } from "zod";
import { gaps, planDay, prompt } from "./brain.js";
import { FEATURES } from "./features/index.js";
import { type Ctx, silentCtx } from "./features/types.js";
import type { Store } from "./store.js";

const ok = (v: unknown) => ({
  content: [
    { type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 1) },
  ],
});
const fail = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
});
const wrap =
  <A>(fn: (a: A) => Promise<unknown>) =>
  async (a: A) => {
    try {
      return ok(await fn(a));
    } catch (e) {
      return fail(e);
    }
  };

const KarmaShape = z.object({
  area: z.enum(AREAS),
  title: z.string(),
  detail: z.string().optional(),
  at: HHMM.optional(),
  minutes: z.number().int().optional(),
  punya: z.number().int().optional(),
  kind: z.enum(["karma", "nitya"]).optional(),
  goalId: z.number().int().optional(),
});

export function mcpServer(
  store: Store,
  models: Models,
  agent = "agent",
  hooks: { onSettings?: () => void; ctx?: Partial<Ctx> } = {},
): McpServer {
  const ctx: Ctx = { ...silentCtx(store, models), ...hooks.ctx, agent };
  const s = new McpServer(
    { name: "sarathi", version: "0.2.0" },
    {
      instructions:
        "Sārathi is the user's life system (their charioteer, as Kṛṣṇa was Arjuna's). Start with sarathi_context. " +
        "For the first conversation follow the intake prompt (sarathi_intake_guide). Never write or paraphrase scripture: " +
        "point to verses only by id via sarathi_verse_search. Everything you learn about the user goes into sarathi_learn.",
    },
  );

  s.registerTool(
    "sarathi_context",
    {
      description:
        "Everything known: the user, facts, visions, goals, the current plan, the last 14 days (karma, feedback, reviews), open deviations, money and level. Call this first.",
    },
    wrap(async () => store.context(14)),
  );
  s.registerTool(
    "sarathi_intake_guide",
    {
      description: "How to run the intake interview: the areas to cover and which tools save what.",
    },
    wrap(
      async () =>
        `${prompt("intake")}\n\nWhat is still unknown:\n${(await gaps(store)).join("\n")}`,
    ),
  );
  s.registerTool(
    "sarathi_learn",
    {
      description:
        "Save facts about the user (one per area+key; a new value supersedes the old). Areas: body, mind, career, money, people, style, habits (or another short word).",
      inputSchema: {
        facts: z.array(
          z.object({
            area: z.string(),
            key: z.string(),
            value: z.string(),
            confidence: z.number().min(0).max(1).optional(),
          }),
        ),
      },
    },
    wrap(
      async ({ facts }) =>
        (await store.learn(facts.map((f) => ({ ...f, source: "intake" as const })))).length +
        " saved",
    ),
  );
  s.registerTool(
    "sarathi_user_update",
    {
      description:
        "Set the user's name, how Sārathi addresses them, timezone or settings (wake, sleep, planHour…).",
      inputSchema: {
        name: z.string().optional(),
        addressAs: z.string().optional(),
        timezone: z.string().optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      },
    },
    wrap(async (a) => {
      const u = await store.updateUser(a);
      hooks.onSettings?.();
      return u;
    }),
  );
  s.registerTool(
    "sarathi_vision_set",
    {
      description: "Who the user wants to become at a horizon (5y, 1y, 90d).",
      inputSchema: { horizon: z.enum(["5y", "1y", "90d"]), text: z.string() },
    },
    wrap(async ({ horizon, text }) => store.setVision(horizon, text)),
  );
  s.registerTool(
    "sarathi_goal_add",
    {
      description: "Add a goal with a metric and a due date when possible.",
      inputSchema: {
        area: z.enum(AREAS),
        title: z.string(),
        why: z.string().optional(),
        metric: z.string().optional(),
        target: z.string().optional(),
        due: Day.optional(),
        parentId: z.number().int().optional(),
      },
    },
    wrap(async (a) => store.addGoal(a)),
  );
  s.registerTool(
    "sarathi_goal_update",
    {
      description:
        "Change a goal's status (active, done, dropped, paused), title, target or due date.",
      inputSchema: {
        id: z.number().int(),
        status: z.enum(["active", "done", "dropped", "paused"]).optional(),
        title: z.string().optional(),
        target: z.string().optional(),
        due: Day.optional(),
      },
    },
    wrap(async ({ id, ...p }) => store.updateGoal(id, p)),
  );
  s.registerTool(
    "sarathi_plan_commit",
    {
      description:
        "Record a new version of the plan (Yātrā) with why it changed, and optionally set a day's karma (replaces that day's pending karma).",
      inputSchema: {
        summary: z.string(),
        reason: z.string(),
        body: z.record(z.string(), z.unknown()).optional(),
        day: Day.optional(),
        karma: z.array(KarmaShape).optional(),
        message: z
          .string()
          .optional()
          .describe("What Sārathi tells the user about it, posted in Saṃvāda"),
      },
    },
    wrap(async (a) => {
      const plan = await store.commitPlan({
        summary: a.summary,
        reason: a.reason,
        body: { ...(a.body ?? {}), ...(a.day ? { day: a.day } : {}) },
        author: agent,
      });
      const list = a.day && a.karma ? await store.setDay(a.day, a.karma, plan.id) : null;
      if (a.message) await store.say("sarathi", a.message, { plan: plan.version }, "guru");
      return { plan: plan.version, karma: list };
    }),
  );
  s.registerTool(
    "sarathi_plan_build",
    {
      description:
        "Have Sārathi's own planner (the configured model) build a day's karma (tomorrow by default).",
      inputSchema: { day: Day.optional() },
    },
    wrap(async ({ day }) => planDay(store, models, day)),
  );
  s.registerTool(
    "sarathi_day",
    {
      description: "A day's karma (today by default) with feedback and the evening review.",
      inputSchema: { day: Day.optional() },
    },
    wrap(async ({ day }) => {
      const d = day ?? (await store.today());
      return {
        day: d,
        karma: await store.day(d),
        feedback: await store.feedbackFor(d),
        review: await store.reviewOf(d),
      };
    }),
  );
  s.registerTool(
    "sarathi_karma_add",
    { description: "Add one karma to a day.", inputSchema: { day: Day, karma: KarmaShape } },
    wrap(async ({ day, karma }) => store.addKarma(day, karma)),
  );
  s.registerTool(
    "sarathi_karma_done",
    {
      description: "Mark karma done, with the feedback card (effort and mood 1–5, a note).",
      inputSchema: {
        id: z.number().int(),
        effort: z.number().int().min(1).max(5).optional(),
        mood: z.number().int().min(1).max(5).optional(),
        note: z.string().optional(),
      },
    },
    wrap(async ({ id, ...fb }) => store.complete(id, fb)),
  );
  s.registerTool(
    "sarathi_karma_skip",
    {
      description: "Skip karma, with the reason (recorded as a deviation).",
      inputSchema: { id: z.number().int(), reason: z.string().optional() },
    },
    wrap(async ({ id, reason }) => store.skip(id, reason)),
  );
  s.registerTool(
    "sarathi_karma_move",
    {
      description: "Move karma to another day (and time).",
      inputSchema: { id: z.number().int(), day: Day, at: HHMM.optional() },
    },
    wrap(async ({ id, day, at }) => store.move(id, day, at)),
  );
  s.registerTool(
    "sarathi_review",
    {
      description:
        "The evening review (Sandhyā) for a day: mood and energy 1–5, the win, the struggle, a note.",
      inputSchema: {
        day: Day,
        mood: z.number().int().min(1).max(5).optional(),
        energy: z.number().int().min(1).max(5).optional(),
        win: z.string().optional(),
        struggle: z.string().optional(),
        note: z.string().optional(),
      },
    },
    wrap(async (a) => store.review(a)),
  );
  s.registerTool(
    "sarathi_expense_add",
    {
      description: "Log money spent (rupees).",
      inputSchema: {
        amount: z.number().positive(),
        category: z.string(),
        note: z.string().optional(),
        day: Day.optional(),
      },
    },
    wrap(async (a) => store.addExpense({ ...a, source: "manual" })),
  );
  s.registerTool(
    "sarathi_budget_set",
    {
      description:
        "Set a month's budget line in rupees: kind income | fixed | flex | saving, with a category (e.g. salary, rent, food).",
      inputSchema: {
        month: z.string().regex(/^\d{4}-\d{2}$/),
        kind: z.enum(["income", "fixed", "flex", "saving"]),
        category: z.string(),
        amount: z.number().min(0),
      },
    },
    wrap(async (a) => store.setBudget(a)),
  );
  s.registerTool(
    "sarathi_money",
    {
      description:
        "The month's money: income, fixed, flex, saving, spending by category, and today's allowance (paise).",
      inputSchema: { day: Day.optional() },
    },
    wrap(async ({ day }) => store.money(day ?? (await store.today()))),
  );
  s.registerTool(
    "sarathi_say",
    {
      description:
        "Post a message from Sārathi into the user's Saṃvāda (the chat on the phone and dashboard).",
      inputSchema: {
        text: z.string(),
        mode: z.enum(["sakha", "guru", "acharya", "yoddha"]).optional(),
        verse: z
          .string()
          .optional()
          .describe("a verse id from sarathi_verse_search, never verse text"),
      },
    },
    wrap(async ({ text, mode, verse }) => {
      if (verse && !(await store.verse(verse)))
        throw new Error(`${verse} isn't in the verse library`);
      return store.say("sarathi", text, verse ? { verse, by: agent } : { by: agent }, mode);
    }),
  );
  s.registerTool(
    "sarathi_messages",
    {
      description: "The latest Saṃvāda messages, or a search through them.",
      inputSchema: { limit: z.number().int().max(500).optional(), q: z.string().optional() },
    },
    wrap(async (a) => store.messages(a)),
  );
  s.registerTool(
    "sarathi_verse_search",
    {
      description:
        "Search the verse library (verified, imported text) by id, theme or words in the translation. Returns the real text and source.",
      inputSchema: { q: z.string(), limit: z.number().int().max(50).optional() },
    },
    wrap(async ({ q, limit }) => store.searchVerses(q, limit ?? 10)),
  );
  s.registerTool(
    "sarathi_sakshi_summary",
    {
      description:
        "Sākṣī, what the watchers saw on a day (default today, in the user's timezone): music minutes, plays and top artists; agent prompts and replies per project; laptop screen minutes per app.",
      inputSchema: { day: Day.optional() },
    },
    wrap(async ({ day }) => store.sakshiSummary(day ?? (await store.today()))),
  );
  s.registerTool(
    "sarathi_events",
    {
      description:
        "Raw watcher events (source music: kind play; agent: user/assistant with the text; screen: focus with app and title). Search q matches the event's data (every word, any order); sort newest (default) or oldest.",
      inputSchema: {
        source: z.enum(["music", "agent", "screen"]).optional(),
        kind: z.string().optional(),
        from: z.string().optional().describe("ISO time or YYYY-MM-DD"),
        to: z.string().optional().describe("ISO time or YYYY-MM-DD (exclusive)"),
        q: z.string().optional(),
        sort: z.enum(["newest", "oldest"]).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      },
    },
    wrap(async (a) => {
      const when = (v?: string) => {
        if (!v) return undefined;
        const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);
        if (Number.isNaN(d.getTime())) throw new Error(`bad time ${v}`);
        return d;
      };
      const from = when(a.from);
      const to = when(a.to);
      return store.events({
        ...(a.source ? { source: a.source } : {}),
        ...(a.kind ? { kind: a.kind } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(a.q ? { q: a.q } : {}),
        ...(a.sort ? { sort: a.sort } : {}),
        limit: a.limit ?? 50,
      });
    }),
  );
  s.registerTool(
    "sarathi_deviation_answer",
    {
      description: "Record the user's answer about a deviation (why the day went off plan).",
      inputSchema: { id: z.number().int(), answer: z.string() },
    },
    wrap(async ({ id, answer }) => store.answerDeviation(id, answer)),
  );

  for (const f of FEATURES) f.tools?.(s, ctx);

  s.registerPrompt(
    "intake",
    { description: "Run Sārathi's intake: get to know the user and write the first plan." },
    async () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `${prompt("intake")}\n\nStart with sarathi_context, then begin the conversation.`,
          },
        },
      ],
    }),
  );
  return s;
}
