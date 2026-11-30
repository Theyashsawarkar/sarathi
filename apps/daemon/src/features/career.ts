/**
 * Career: the skill map from real work, freshness, refresh quizzes, learning
 * paths.
 *
 * - Nightly digest (22:45, setting `careerDigestAt`): the day's agent chats
 *   (events source "agent") → what was built, learnt, where it got stuck,
 *   hours per project (measured, not guessed) and skill evidence. Saved as
 *   ONE event a day, source "career" kind "digest" (data: the digest), so it
 *   sits on the same timeline as what it summarises, the planner and Sākṣī
 *   read it with the events they already read, and a re-run replaces it.
 * - Skills: level from the evidence (core/career), last used, freshness
 *   (fresh / fading after ~3 months / outdated with a note). "Still
 *   current?" is asked of the model at most weekly per skill (evidence
 *   kind "check" caches the answer).
 * - Fading skills get spaced refresh questions in Saṃvāda (context →
 *   quiz_answer); learning paths' next steps go to the planner and become
 *   karma (sarathi_learning_step_karma).
 */
import {
  addDays,
  checkDue,
  type Evidence,
  freshnessOf,
  hoursPerProject,
  levelFromEvidence,
  matches,
  nextQuiz,
  projectName,
  quizDue,
  sortBy,
} from "@sarathi/core";
import { events, karma, learningPaths, skills } from "@sarathi/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { dayRange } from "./career/days.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

type SkillRow = typeof skills.$inferSelect;
type PathRow = typeof learningPaths.$inferSelect;

export interface Step {
  title: string;
  kind: "read" | "build" | "practise";
  done: boolean;
  karmaId?: number;
  day?: string;
}

export interface Digest {
  day: string;
  summary: string;
  projects: {
    project: string;
    name: string;
    hours: number;
    messages: number;
    built: string[];
    learnt: string[];
    stuck: string[];
  }[];
  skills: { name: string; area: string; text: string; hours: number }[];
  /** how they wrote: calm, stressed, frustrated… (a word or two) */
  mood: string | null;
}

const ev = (s: SkillRow) => (s.evidence ?? []) as Evidence[];

// ---------- skills ----------

/** Finds a skill by name (case-insensitive), or null. */
export async function findSkill(ctx: Ctx, name: string): Promise<SkillRow | null> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(skills)
    .where(and(eq(skills.userId, u.id), sql`lower(${skills.name}) = lower(${name.trim()})`))
    .limit(1);
  return r ?? null;
}

/** Adds evidence to a skill (made if new) and recomputes its level, last use and freshness. */
export async function addEvidence(
  ctx: Ctx,
  name: string,
  e: Evidence,
  opts: { area?: string; confirmLevel?: number } = {},
): Promise<SkillRow> {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const clean = name.trim().slice(0, 60);
  if (!clean) throw new Error("a skill needs a name");
  let s = await findSkill(ctx, clean);
  if (!s) {
    const [made] = await ctx.store.db
      .insert(skills)
      .values({ userId: u.id, name: clean, area: opts.area ?? "career", level: 0 })
      .onConflictDoNothing()
      .returning();
    s = made ?? (await findSkill(ctx, clean))!;
  }
  // Keep evidence bounded: the newest 200.
  const list = [...ev(s), e].slice(-200);
  const used = list
    .filter((x) => ["agent", "git", "work", "chat", "book", "course"].includes(x.kind))
    .map((x) => x.at)
    .sort()
    .at(-1);
  const lastUsed = used && (!s.lastUsed || used > s.lastUsed) ? used : s.lastUsed;
  const outdated = s.freshness === "outdated";
  const [r] = await ctx.store.db
    .update(skills)
    .set({
      evidence: list,
      level: levelFromEvidence(list),
      lastUsed,
      freshness: freshnessOf(lastUsed, today, outdated),
      ...(opts.confirmLevel != null ? { confirmed: true } : {}),
      updatedAt: ctx.store.now(),
    })
    .where(eq(skills.id, s.id))
    .returning();
  return r!;
}

export async function listSkills(
  ctx: Ctx,
  opts: { q?: string; sort?: string; freshness?: string } = {},
) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db.select().from(skills).where(eq(skills.userId, u.id));
  const hit = rows.filter(
    (s) =>
      (!opts.freshness || s.freshness === opts.freshness) &&
      matches([s.name, s.area, s.freshness, s.note], opts.q),
  );
  const fresh = { fresh: 0, fading: 1, outdated: 2 } as Record<string, number>;
  const keys: Record<string, [(s: SkillRow) => string | number | null, "asc" | "desc"]> = {
    level: [(s) => s.level, "desc"],
    "level-asc": [(s) => s.level, "asc"],
    name: [(s) => s.name, "asc"],
    "name-desc": [(s) => s.name, "desc"],
    used: [(s) => s.lastUsed, "desc"],
    "used-asc": [(s) => s.lastUsed, "asc"],
    freshness: [(s) => fresh[s.freshness] ?? 3, "asc"],
    newest: [(s) => s.id, "desc"],
    oldest: [(s) => s.id, "asc"],
  };
  const [key, dir] = keys[opts.sort ?? "level"] ?? keys.level!;
  return sortBy(hit, key, dir).map((s) => ({
    ...s,
    quizzes: ev(s).filter((e) => e.kind === "quiz").length,
    evidence: ev(s).slice(-12),
  }));
}

/** Recomputes freshness from last use (outdated stays until a check says otherwise); sets quiz dates for newly fading skills. */
export async function refreshFreshness(ctx: Ctx): Promise<number> {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const rows = await ctx.store.db.select().from(skills).where(eq(skills.userId, u.id));
  let n = 0;
  for (const s of rows) {
    const f = freshnessOf(s.lastUsed, today, s.freshness === "outdated");
    const quizzes = ev(s).filter((e) => e.kind === "quiz");
    const nextQuizAt = f === "fresh" ? null : (s.nextQuizAt ?? nextQuiz(quizzes, today));
    if (f !== s.freshness || nextQuizAt !== s.nextQuizAt) {
      await ctx.store.db
        .update(skills)
        .set({ freshness: f, nextQuizAt, updatedAt: ctx.store.now() })
        .where(eq(skills.id, s.id));
      n++;
    }
  }
  return n;
}

const QuizAnswer = z.object({
  type: z.literal("quiz_answer"),
  skill: z.string().min(1),
  correct: z.boolean(),
  note: z.string().optional(),
});
const ConfirmSkill = z.object({
  type: z.literal("confirm_skill"),
  skill: z.string().min(1),
  level: z.number().min(0).max(5),
  note: z.string().optional(),
});

export async function quizAnswer(ctx: Ctx, a: { skill: string; correct: boolean; note?: string }) {
  const today = await ctx.store.today();
  const s = await addEvidence(ctx, a.skill, {
    kind: "quiz",
    at: today,
    correct: a.correct,
    ...(a.note ? { note: a.note } : {}),
  });
  const next = nextQuiz(
    ev(s).filter((e) => e.kind === "quiz"),
    today,
  );
  await ctx.store.db.update(skills).set({ nextQuizAt: next }).where(eq(skills.id, s.id));
  return { skill: s.name, nextQuizAt: next };
}

export async function confirmSkill(ctx: Ctx, a: { skill: string; level: number; note?: string }) {
  const s = await addEvidence(
    ctx,
    a.skill,
    {
      kind: "chat",
      at: await ctx.store.today(),
      level: a.level,
      ...(a.note ? { text: a.note } : {}),
    },
    { confirmLevel: a.level },
  );
  return { skill: s.name, level: s.level };
}

// ---------- the "still current?" check ----------

const CheckOut = z.object({
  skills: z
    .array(
      z.object({
        name: z.string(),
        outdated: z.boolean(),
        note: z.string().nullish(),
      }),
    )
    .catch([]),
});

/**
 * For the main skills (level ≥ 2) not checked this week: is what the user
 * knows still how it's done? The answer is cached as evidence ("check").
 */
export async function checkCurrent(ctx: Ctx, max = 6) {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const rows = await ctx.store.db
    .select()
    .from(skills)
    .where(and(eq(skills.userId, u.id), sql`${skills.level} >= 2`))
    .orderBy(desc(skills.level));
  const due = rows
    .filter((s) =>
      checkDue(
        ev(s)
          .filter((e) => e.kind === "check")
          .at(-1)?.at,
        today,
      ),
    )
    .slice(0, max);
  if (!due.length) return [];
  const { value } = await ctx.models.json("career", {
    messages: [
      {
        role: "system",
        content:
          "You check whether a developer's skills are still current. For each skill you get what they did with it and when. " +
          "Say outdated=true only when the tool or practice they know has meaningfully changed since (a new major version, a replaced API, a new standard way), " +
          'and put in note, in one sentence, what changed (e.g. "React 19 added actions and the use() hook; forms changed"). ' +
          'Answer {"skills":[{"name","outdated","note"}]}. Today is ' +
          today,
      },
      {
        role: "user",
        content: JSON.stringify(
          due.map((s) => ({
            name: s.name,
            lastUsed: s.lastUsed,
            evidence: ev(s)
              .filter((e) => e.text)
              .slice(-5)
              .map((e) => `${e.at}: ${e.text}`),
          })),
        ),
      },
    ],
    temperature: 0.2,
  });
  const out = CheckOut.parse(value).skills;
  const done = [];
  for (const s of due) {
    const r = out.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
    const outdated = r?.outdated ?? false;
    const note = r?.note ?? null;
    const list = [
      ...ev(s),
      { kind: "check", at: today, outdated, ...(note ? { note } : {}) },
    ].slice(-200);
    await ctx.store.db
      .update(skills)
      .set({
        evidence: list,
        freshness: freshnessOf(s.lastUsed, today, outdated),
        note: outdated ? note : null,
        nextQuizAt: outdated ? (s.nextQuizAt ?? addDays(today, 1)) : s.nextQuizAt,
        updatedAt: ctx.store.now(),
      })
      .where(eq(skills.id, s.id));
    done.push({ name: s.name, outdated, note });
  }
  return done;
}

// ---------- the nightly digest ----------

const DigestOut = z.object({
  summary: z.string().catch(""),
  projects: z
    .array(
      z.object({
        name: z.string(),
        built: z.array(z.string()).catch([]),
        learnt: z.array(z.string()).catch([]),
        stuck: z.array(z.string()).catch([]),
      }),
    )
    .catch([]),
  skills: z
    .array(
      z.object({
        name: z.string(),
        area: z.string().optional(),
        text: z.string().catch(""),
        project: z.string().optional(),
      }),
    )
    .catch([]),
  mood: z.string().nullish(),
});

/** The digest saved for a day, or null. */
export async function digestOf(ctx: Ctx, day: string): Promise<Digest | null> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "career"),
        eq(events.kind, "digest"),
        sql`${events.data}->>'day' = ${day}`,
      ),
    )
    .limit(1);
  return (r?.data as Digest | undefined) ?? null;
}

export async function digests(ctx: Ctx, days = 14): Promise<Digest[]> {
  const u = await ctx.store.user();
  const from = addDays(await ctx.store.today(), -days);
  const rows = await ctx.store.db
    .select()
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "career"),
        eq(events.kind, "digest"),
        sql`${events.data}->>'day' >= ${from}`,
      ),
    )
    .orderBy(desc(events.at));
  return rows.map((r) => r.data as unknown as Digest);
}

/**
 * Builds the day's digest from its agent chats. Hours are measured from
 * message times; the model says what was built, learnt and stuck, and
 * which skills were used. Replaces an earlier digest of the same day.
 */
export async function runDigest(ctx: Ctx, day?: string): Promise<Digest | null> {
  const u = await ctx.store.user();
  const d = day ?? (await ctx.store.today());
  const { start, end } = dayRange(u.timezone, d);
  const rows = await ctx.store.events({
    source: "agent",
    from: start,
    to: end,
    limit: 5000,
    sort: "oldest",
  });
  if (!rows.length) return null;
  const msgs = rows.map((r) => ({
    at: r.at,
    kind: r.kind,
    project: (r.data.project as string | null) ?? null,
    text: String(r.data.text ?? ""),
  }));
  const hours = hoursPerProject(msgs.filter((m) => m.kind === "user"));
  // A condensed transcript per project: the user's words (most of the signal) and short replies.
  const byProject = new Map<string, string[]>();
  for (const m of msgs) {
    const name = projectName(m.project);
    const l = byProject.get(name) ?? [];
    const cut = m.kind === "user" ? 400 : 160;
    if (l.length < 120)
      l.push(`${m.kind === "user" ? "U" : "A"}: ${m.text.replace(/\s+/g, " ").slice(0, cut)}`);
    byProject.set(name, l);
  }
  const transcript = [...byProject.entries()]
    .map(([p, l]) => `## ${p}\n${l.join("\n")}`)
    .join("\n\n")
    .slice(0, 60_000);
  const { value } = await ctx.models.json("digest", {
    messages: [
      {
        role: "system",
        content:
          "You read a day of a developer's chats with coding agents (U = the developer, A = the agent) and write a digest. " +
          "Per project: what was built (concrete), what they learnt, where they got stuck. Then the skills they really used " +
          '(languages, frameworks, tools, concepts; short canonical names like "Rust", "PostgreSQL", "React", "systemd"), each with one line of evidence. ' +
          "Also a word or two for how they wrote (calm, focused, stressed, frustrated), or null. Never invent; leave lists empty when unsure. " +
          'Answer {"summary","projects":[{"name","built":[],"learnt":[],"stuck":[]}],"skills":[{"name","area","text","project"}],"mood"}.',
      },
      { role: "user", content: `Day ${d}.\n\n${transcript}` },
    ],
    temperature: 0.2,
  });
  const out = DigestOut.parse(value);
  const digest: Digest = {
    day: d,
    summary: out.summary,
    mood: out.mood ?? null,
    projects: hours.map((h) => {
      const name = projectName(h.project === "unknown" ? null : h.project);
      const m = out.projects.find((p) => p.name.toLowerCase() === name.toLowerCase());
      return {
        project: h.project,
        name,
        hours: h.hours,
        messages: h.messages,
        built: m?.built ?? [],
        learnt: m?.learnt ?? [],
        stuck: m?.stuck ?? [],
      };
    }),
    skills: [],
  };
  // Projects the model named that had no user messages of their own are kept too.
  for (const p of out.projects)
    if (!digest.projects.some((x) => x.name.toLowerCase() === p.name.toLowerCase()))
      digest.projects.push({ ...p, project: p.name, hours: 0, messages: 0 });
  // A skill's hours: its project's hours spread over the skills used there.
  for (const s of out.skills) {
    const proj = digest.projects.find(
      (p) => p.name.toLowerCase() === (s.project ?? "").toLowerCase(),
    );
    const sharing = out.skills.filter((x) => (x.project ?? "") === (s.project ?? "")).length || 1;
    const h = proj ? Math.round((proj.hours / sharing) * 100) / 100 : 0.5;
    digest.skills.push({ name: s.name, area: s.area ?? "career", text: s.text, hours: h });
  }
  await ctx.store.db
    .delete(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "career"),
        eq(events.kind, "digest"),
        sql`${events.data}->>'day' = ${d}`,
      ),
    );
  await ctx.store.addEvents([
    {
      source: "career",
      kind: "digest",
      at: start,
      endAt: end,
      data: digest as unknown as Record<string, unknown>,
    },
  ]);
  // Evidence from a re-run of the same day replaces that day's agent evidence.
  for (const s of digest.skills) {
    const old = await findSkill(ctx, s.name);
    if (old) {
      const kept = ev(old).filter((e) => !(e.kind === "agent" && e.at === d));
      await ctx.store.db.update(skills).set({ evidence: kept }).where(eq(skills.id, old.id));
    }
    await addEvidence(
      ctx,
      s.name,
      { kind: "agent", at: d, text: s.text.slice(0, 200), hours: s.hours },
      { area: s.area },
    );
  }
  return digest;
}

// ---------- learning paths ----------

const StepIn = z.object({
  title: z.string().min(1),
  kind: z.enum(["read", "build", "practise"]).default("practise"),
});
export const PathIn = z.object({
  title: z.string().min(1),
  why: z.string().optional(),
  goalId: z.number().int().optional(),
  steps: z.array(StepIn).min(1).max(30),
});

export async function addPath(ctx: Ctx, input: z.input<typeof PathIn>) {
  const p = PathIn.parse(input);
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .insert(learningPaths)
    .values({
      userId: u.id,
      title: p.title,
      why: p.why ?? null,
      goalId: p.goalId ?? null,
      steps: p.steps.map((s) => ({ ...s, done: false })),
    })
    .returning();
  return r!;
}

export async function paths(ctx: Ctx, opts: { q?: string; status?: string } = {}) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db
    .select()
    .from(learningPaths)
    .where(eq(learningPaths.userId, u.id))
    .orderBy(desc(learningPaths.createdAt), asc(learningPaths.id));
  return rows.filter(
    (p) =>
      (!opts.status || p.status === opts.status) &&
      matches([p.title, p.why, ...(p.steps as Step[]).map((s) => s.title)], opts.q),
  );
}

/** Makes a path's step into karma on a day (the first undone step by default). */
export async function stepToKarma(
  ctx: Ctx,
  a: { pathId: number; step?: number; day: string; at?: string; minutes?: number },
) {
  const u = await ctx.store.user();
  const [p] = await ctx.store.db
    .select()
    .from(learningPaths)
    .where(and(eq(learningPaths.id, a.pathId), eq(learningPaths.userId, u.id)));
  if (!p) throw new Error(`no learning path ${a.pathId}`);
  const steps = p.steps as Step[];
  const i = a.step ?? steps.findIndex((s) => !s.done && !s.karmaId);
  const s = steps[i];
  if (!s) throw new Error("that path has no step left to plan");
  const k = await ctx.store.addKarma(a.day, {
    area: "career",
    title: s.title,
    detail: `Learning path: ${p.title} (step ${i + 1} of ${steps.length}, ${s.kind})`,
    minutes: a.minutes ?? 45,
    ...(a.at ? { at: a.at } : {}),
  });
  steps[i] = { ...s, karmaId: k.id, day: a.day };
  await ctx.store.db.update(learningPaths).set({ steps }).where(eq(learningPaths.id, p.id));
  return { karma: k, step: steps[i] };
}

/** Marks steps done when their karma was done; frees steps whose karma was skipped; closes finished paths. */
export async function syncSteps(ctx: Ctx): Promise<number> {
  const u = await ctx.store.user();
  const active = await ctx.store.db
    .select()
    .from(learningPaths)
    .where(and(eq(learningPaths.userId, u.id), eq(learningPaths.status, "active")));
  const ids = active.flatMap((p) =>
    (p.steps as Step[]).map((s) => s.karmaId).filter((x): x is number => !!x),
  );
  if (!ids.length) return 0;
  const ks = await ctx.store.db
    .select({ id: karma.id, status: karma.status })
    .from(karma)
    .where(inArray(karma.id, ids));
  const st = new Map(ks.map((k) => [k.id, k.status]));
  let n = 0;
  for (const p of active) {
    let changed = false;
    const steps = (p.steps as Step[]).map((s) => {
      if (!s.karmaId || s.done) return s;
      const status = st.get(s.karmaId);
      if (status === "done") {
        changed = true;
        n++;
        return { ...s, done: true };
      }
      if (status === "skipped" || status === undefined) {
        changed = true;
        const { karmaId: _k, day: _d, ...rest } = s;
        return rest;
      }
      return s;
    });
    if (changed)
      await ctx.store.db
        .update(learningPaths)
        .set({ steps, status: steps.every((s) => s.done) ? "done" : p.status })
        .where(eq(learningPaths.id, p.id));
  }
  return n;
}

export async function markStep(ctx: Ctx, pathId: number, step: number, done: boolean) {
  const u = await ctx.store.user();
  const [p] = await ctx.store.db
    .select()
    .from(learningPaths)
    .where(and(eq(learningPaths.id, pathId), eq(learningPaths.userId, u.id)));
  if (!p) throw new Error(`no learning path ${pathId}`);
  const steps = p.steps as Step[];
  if (!steps[step]) throw new Error("no such step");
  steps[step] = { ...steps[step], done };
  const [r] = await ctx.store.db
    .update(learningPaths)
    .set({ steps, status: steps.every((s) => s.done) ? "done" : "active" })
    .where(eq(learningPaths.id, p.id))
    .returning();
  return r!;
}

// ---------- the feature ----------

async function nightly(ctx: Ctx) {
  await syncSteps(ctx);
  try {
    const d = await runDigest(ctx);
    if (d) ctx.log(`career digest: ${d.projects.length} projects, ${d.skills.length} skills`);
  } catch (e) {
    ctx.log(`career digest failed: ${String(e)}`);
  }
  await refreshFreshness(ctx);
}

export const career: Feature = {
  name: "career",
  jobs: [
    { name: "digest", setting: "careerDigestAt", fallback: "22:45", run: nightly },
    { name: "check", cron: "30 20 * * 6", run: async (ctx) => void (await checkCurrent(ctx)) },
  ],
  actions: [
    {
      type: "quiz_answer",
      example: '{"type":"quiz_answer","skill":"Rust","correct":true,"note":"explained Pin well"}',
      when: "the user answered a refresh question about a skill (judge it right or wrong)",
      schema: QuizAnswer,
      run: (ctx, a) => quizAnswer(ctx, a as z.infer<typeof QuizAnswer>),
    },
    {
      type: "confirm_skill",
      example:
        '{"type":"confirm_skill","skill":"PostgreSQL","level":3,"note":"uses it daily at work"}',
      when: "the user told you how well they know a skill (level 0–5)",
      schema: ConfirmSkill,
      run: (ctx, a) => confirmSkill(ctx, a as z.infer<typeof ConfirmSkill>),
    },
  ],
  async context(ctx, day) {
    const all = await listSkills(ctx, { sort: "level" });
    const lines: string[] = [];
    if (all.length)
      lines.push(
        `Skills: ${all
          .slice(0, 10)
          .map((s) => `${s.name} ${s.level}/5 ${s.freshness}${s.confirmed ? "" : " (unconfirmed)"}`)
          .join(", ")}`,
      );
    for (const s of all.filter((s) => s.freshness === "outdated").slice(0, 3))
      lines.push(
        `Outdated: ${s.name}: ${s.note ?? "the world moved on"} (propose a short refresh karma)`,
      );
    const due = quizDue(all, day);
    if (due.length)
      lines.push(
        `GAP (refresh quiz, one at a time, when it fits): ask ONE short question about ${due
          .map((s) => `${s.name} (${s.freshness}, last used ${s.lastUsed ?? "unknown"})`)
          .join(" or ")}; judge the answer and send quiz_answer.`,
      );
    const unconfirmed = all.find((s) => !s.confirmed && s.level >= 2);
    if (unconfirmed)
      lines.push(
        `GAP: ask how confident they feel with ${unconfirmed.name} (evidence says ${unconfirmed.level}/5); save with confirm_skill.`,
      );
    for (const p of (await paths(ctx, { status: "active" })).slice(0, 3)) {
      const steps = p.steps as Step[];
      const i = steps.findIndex((s) => !s.done && !s.karmaId);
      if (i >= 0)
        lines.push(
          `Learning path #${p.id} "${p.title}": next step ${i + 1}/${steps.length} "${steps[i]!.title}" (${steps[i]!.kind}); plan it as career karma (sarathi_learning_step_karma).`,
        );
    }
    const y = await digestOf(ctx, addDays(day, -1));
    if (y?.projects.length)
      lines.push(
        `Yesterday's agent work: ${y.projects
          .filter((p) => p.hours > 0)
          .map((p) => `${p.name} ${p.hours} h`)
          .join(", ")}${
          y.projects.some((p) => p.stuck.length)
            ? `; stuck on: ${y.projects
                .flatMap((p) => p.stuck)
                .slice(0, 3)
                .join("; ")}`
            : ""
        }`,
      );
    return lines.length ? lines.join("\n") : null;
  },
  routes(app, ctx) {
    app.get("/api/skills", async (c) =>
      c.json(
        await listSkills(ctx, {
          q: c.req.query("q") ?? "",
          sort: c.req.query("sort") ?? "level",
          ...(c.req.query("freshness") ? { freshness: c.req.query("freshness")! } : {}),
        }),
      ),
    );
    app.post("/api/skills/confirm", async (c) => {
      const b = ConfirmSkill.omit({ type: true }).safeParse(await c.req.json());
      if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "bad input" }, 400);
      return c.json(await confirmSkill(ctx, b.data));
    });
    app.get("/api/learning-paths", async (c) =>
      c.json(
        await paths(ctx, {
          q: c.req.query("q") ?? "",
          ...(c.req.query("status") ? { status: c.req.query("status")! } : {}),
        }),
      ),
    );
    app.post("/api/learning-paths", async (c) => {
      const b = PathIn.safeParse(await c.req.json());
      if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "bad input" }, 400);
      return c.json(await addPath(ctx, b.data));
    });
    app.post("/api/learning-paths/:id/step", async (c) => {
      const b = z
        .object({ step: z.number().int().min(0), done: z.boolean() })
        .safeParse(await c.req.json());
      if (!b.success) return c.json({ error: "send { step, done }" }, 400);
      try {
        return c.json(await markStep(ctx, Number(c.req.param("id")), b.data.step, b.data.done));
      } catch (e) {
        return c.json({ error: String((e as Error).message) }, 404);
      }
    });
    app.get("/api/career/digests", async (c) =>
      c.json(await digests(ctx, Number(c.req.query("days") ?? 14) || 14)),
    );
    app.post("/api/career/digest", async (c) => {
      const b = z
        .object({
          day: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .optional(),
        })
        .safeParse(await c.req.json());
      if (!b.success) return c.json({ error: "day is YYYY-MM-DD" }, 400);
      return c.json(await runDigest(ctx, b.data.day));
    });
  },
  tools(s, ctx) {
    s.registerTool(
      "sarathi_skills",
      {
        description:
          "The user's skill map: level 0–5 (from evidence, confirmed in the chat), last used, freshness (fresh/fading/outdated with what changed), recent evidence.",
        inputSchema: {
          q: z.string().optional(),
          sort: z.enum(["level", "name", "used", "freshness", "newest"]).optional(),
        },
      },
      wrap(async (a: { q?: string; sort?: string }) => listSkills(ctx, a)),
    );
    s.registerTool(
      "sarathi_skill_evidence",
      {
        description:
          "Add evidence for a skill (made if new): kind work, git, book, course or chat, with a line of what was done. Level and freshness are recomputed.",
        inputSchema: {
          skill: z.string(),
          kind: z.enum(["work", "git", "book", "course", "chat"]),
          text: z.string(),
          hours: z.number().min(0).max(24).optional(),
          area: z.string().optional(),
        },
      },
      wrap(
        async (a: { skill: string; kind: string; text: string; hours?: number; area?: string }) =>
          addEvidence(
            ctx,
            a.skill,
            {
              kind: a.kind,
              at: await ctx.store.today(),
              text: a.text,
              ...(a.hours != null ? { hours: a.hours } : {}),
            },
            a.area ? { area: a.area } : {},
          ),
      ),
    );
    s.registerTool(
      "sarathi_learning_path_add",
      {
        description:
          "Add a learning path (what to learn next, from the career goal and the gaps): a title, why, and steps (read, build, practise). Steps become career karma later.",
        inputSchema: {
          title: z.string(),
          why: z.string().optional(),
          goalId: z.number().int().optional(),
          steps: z.array(
            z.object({ title: z.string(), kind: z.enum(["read", "build", "practise"]) }),
          ),
        },
      },
      wrap(async (a: z.input<typeof PathIn>) => addPath(ctx, a)),
    );
    s.registerTool(
      "sarathi_learning_paths",
      {
        description: "The learning paths with their steps (done, planned as karma, or open).",
        inputSchema: { q: z.string().optional() },
      },
      wrap(async (a: { q?: string }) => paths(ctx, a)),
    );
    s.registerTool(
      "sarathi_learning_step_karma",
      {
        description:
          "Make a learning path's step into karma on a day (the first open step unless `step`, 0-based, is given). When that karma is done, the step is done.",
        inputSchema: {
          pathId: z.number().int(),
          day: z.string(),
          step: z.number().int().min(0).optional(),
          at: z.string().optional(),
          minutes: z.number().int().optional(),
        },
      },
      wrap(
        async (a: { pathId: number; day: string; step?: number; at?: string; minutes?: number }) =>
          stepToKarma(ctx, a),
      ),
    );
    s.registerTool(
      "sarathi_career_digests",
      {
        description:
          "The nightly digests of the user's agent chats: per project the hours (measured), what was built, learnt and where they got stuck; the skills used.",
        inputSchema: { days: z.number().int().min(1).max(90).optional() },
      },
      wrap(async (a: { days?: number }) => digests(ctx, a.days ?? 14)),
    );
  },
  cli(program, withCtx) {
    program
      .command("skills")
      .description("The skill map: level, freshness, last used")
      .argument("[search...]")
      .action(
        withCtx(async (ctx, q: string[]) => {
          const rows = await listSkills(ctx, { q: q.join(" ") });
          if (!rows.length)
            return console.log("No skills yet: the nightly digest of agent chats finds them.");
          for (const s of rows)
            console.log(
              `${s.name.padEnd(22)} ${s.level.toFixed(1)}/5  ${s.freshness.padEnd(8)} ${s.lastUsed ?? "never"}${s.note ? `  ${s.note}` : ""}`,
            );
        }),
      );
    const c = program.command("career").description("Career: digests, version checks");
    c.command("digest")
      .description("Digest a day's agent chats now (today by default)")
      .argument("[day]")
      .action(
        withCtx(async (ctx, day?: string) => {
          const d = await runDigest(ctx, day);
          if (!d) return console.log("No agent chats that day.");
          console.log(d.summary);
          for (const p of d.projects)
            console.log(
              `  ${p.name}: ${p.hours} h${p.built.length ? ` · built ${p.built.join("; ")}` : ""}`,
            );
          console.log(`  skills: ${d.skills.map((s) => s.name).join(", ") || "none"}`);
          await refreshFreshness(ctx);
        }),
      );
    c.command("check")
      .description("Ask whether the main skills are still current (at most weekly each)")
      .action(
        withCtx(async (ctx) => {
          const r = await checkCurrent(ctx);
          if (!r.length) return console.log("Every main skill was checked this week.");
          for (const s of r)
            console.log(`${s.name}: ${s.outdated ? `outdated: ${s.note}` : "current"}`);
        }),
      );
  },
};
