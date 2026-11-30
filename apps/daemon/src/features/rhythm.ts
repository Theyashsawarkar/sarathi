/**
 * The rhythm beyond the day: predictions and deviations, patterns, the
 * weekly review and the monthly letter, the burnout guard, observe-first,
 * life calendar modes, assessments, and the System layer (stats, quests,
 * tapas with rest days, titles, rewards). The night's order lives in the
 * scheduler: calendar sync → `nightBeforePlan` (score today) → plan →
 * after-plan (predict tomorrow, a recovery quest after a bad day).
 */
import { addDays, badDay, LIFE_MODES, MODES, recoveryQuest } from "@sarathi/core";
import { z } from "zod";
import { onPlanned } from "../brain.js";
import {
  extractPatterns,
  letterList,
  monthlyLetter,
  patternList,
  reportCard,
  weeklyReview,
} from "./rhythm/letters.js";
import { predictDay, predictionList, scoreDue, trend } from "./rhythm/predict.js";
import { rhythmState } from "./rhythm/state.js";
import {
  AssessmentInput,
  addAssessment,
  addReward,
  assessmentList,
  checkRewards,
  expireLifeMode,
  LifeModeInput,
  RewardInput,
  rathi,
  removeReward,
  rewards,
  setLifeMode,
  snapshotStats,
  stats,
} from "./rhythm/system.js";
import { type Ctx, type Feature, silentCtx } from "./types.js";
import { wrap } from "./util.js";

const ModeName = z.enum(Object.keys(MODES) as [keyof typeof MODES, ...(keyof typeof MODES)[]]);
const DayStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const MonthStr = z.string().regex(/^\d{4}-\d{2}$/);

/** At night, before tomorrow is planned: score what can be scored, rewards, an ended life mode, a stats snapshot. */
export async function nightBeforePlan(ctx: Ctx) {
  const scored = await scoreDue(ctx, { final: true });
  if (scored.scored)
    ctx.log(`rhythm: scored ${scored.scored} prediction(s), ${scored.misses.length} miss(es)`);
  await checkRewards(ctx);
  await expireLifeMode(ctx);
  await snapshotStats(ctx).catch((e) => ctx.log(`stats snapshot failed: ${String(e)}`));
  return scored;
}

/** After a day is planned: predict it, and add one kind recovery quest after a bad day. */
export async function afterPlanned(ctx: Ctx, day: string) {
  const prev = addDays(day, -1);
  const t = (await ctx.store.tallies(prev, prev))[0] ?? null;
  const mood = (await ctx.store.reviewOf(prev))?.mood ?? null;
  const list = await ctx.store.day(day);
  if (badDay(t, mood) && !list.some((k) => (k.detail ?? "").startsWith("Recovery quest"))) {
    const prevList = await ctx.store.day(prev);
    const worst = prevList.find((k) => k.status !== "done")?.area;
    const q = recoveryQuest(day, worst);
    await ctx.store.addKarma(day, {
      area: q.area as "body",
      title: q.title,
      minutes: q.minutes,
      detail: "Recovery quest: small and kind, after a hard day. Nothing to prove.",
      kind: "karma",
      punya: 10,
    });
  }
  return predictDay(ctx, day);
}

onPlanned("rhythm", async (store, models, day) => {
  await afterPlanned(silentCtx(store, models), day);
});

async function contextLines(ctx: Ctx, day: string): Promise<string | null> {
  const st = await rhythmState(ctx.store, day);
  const lines: string[] = [];
  if (st.observe.on)
    lines.push(
      `OBSERVE-FIRST: day ${st.observe.day} of 14 since they started (${st.started}). Plan light (mostly nitya and one easy win); learn their real rhythm (sleep, work, gym, screens) with light questions, one at a time.`,
    );
  if (st.lifeMode.mode !== "normal")
    lines.push(
      `LIFE MODE: ${LIFE_MODES[st.lifeMode.mode]}${st.lifeMode.until ? ` Until ${st.lifeMode.until}.` : ""}${st.lifeMode.note ? ` (${st.lifeMode.note})` : ""}`,
    );
  if (st.load.load !== "full" || st.load.reasons.length)
    lines.push(
      `LOAD: ${st.load.load}, at most ${st.load.maxKarma} karma: ${st.load.reasons.join("; ")}.`,
    );
  if (st.burnout.overload)
    lines.push(`BURNOUT GUARD: ${st.burnout.signs.join(", ")}. Lighter plan; speak as the friend.`);
  else if (st.burnout.strained) lines.push(`STRAIN: ${st.burnout.signs.join(", ")}. Watch it.`);
  if (st.weekCompletion != null)
    lines.push(`LAST 7 DAYS: ${Math.round(st.weekCompletion * 100)}% of karma done.`);
  const pats = await patternList(ctx, { limit: 6 });
  if (pats.length)
    lines.push(
      `PATTERNS (learnt from their answers): ${pats.map((p) => `${p.text} (${Math.round(p.confidence * 100)}%)`).join("; ")}`,
    );
  const preds = (await predictionList(ctx, { from: day, to: day, kind: "karma" })).filter(
    (p) => !p.scoredAt,
  );
  const risky = preds.filter((p) => Number(p.expected.p) < 0.45);
  if (risky.length)
    lines.push(
      `AT RISK TODAY: ${risky.map((p) => `“${p.expected.title}” ${Math.round(Number(p.expected.p) * 100)}%`).join(", ")}; make these easier to start, gently.`,
    );
  return lines.length ? lines.join("\n") : null;
}

export const rhythm: Feature = {
  name: "rhythm",

  context: (ctx, day) => contextLines(ctx, day),

  jobs: [
    {
      name: "weekly",
      cron: "30 20 * * 0", // Sunday 20:30: Saptāha, before Sandhyā
      run: async (ctx) => {
        await extractPatterns(ctx).catch((e) => ctx.log(`patterns failed: ${String(e)}`));
        await weeklyReview(ctx);
      },
    },
    {
      name: "monthly",
      cron: "0 9 1 * *", // the 1st, 09:00: Parva for last month
      run: async (ctx) => {
        await monthlyLetter(ctx);
        await reportCard(ctx);
        const month = (await ctx.store.today()).slice(0, 7);
        const done = (await assessmentList(ctx)).some((a) => a.day.startsWith(month));
        if (!done)
          await ctx.store.say(
            "sarathi",
            "A new month. When you have ten minutes: the monthly check (rate each area 1–10, push-ups, a plank, a timed 1 km, weight and waist). It's how we'll see how far you've come.",
            { assessment: "monthly" },
            "guru",
          );
      },
    },
  ],

  actions: [
    {
      type: "set_life_mode",
      example:
        '{"type":"set_life_mode","mode":"travel","until":"YYYY-MM-DD","note":"Pune for work"}',
      when: "they're travelling, sick, in a festival or a work crunch (or it's over: mode normal)",
      schema: z.object({
        type: z.literal("set_life_mode"),
        mode: z.enum(
          Object.keys(LIFE_MODES) as [keyof typeof LIFE_MODES, ...(keyof typeof LIFE_MODES)[]],
        ),
        until: DayStr.nullable().optional(),
        note: z.string().nullable().optional(),
      }),
      run: async (ctx, a) => {
        const { type: _t, ...rest } = a as z.infer<typeof LifeModeInput> & { type: string };
        return setLifeMode(ctx, rest);
      },
    },
    {
      type: "add_reward",
      example: '{"type":"add_reward","adhyaya":3,"text":"New running shoes"}',
      when: "they name a real reward for reaching a level (adhyāya)",
      schema: z.object({
        type: z.literal("add_reward"),
        adhyaya: z.number().int().min(1).max(18),
        text: z.string().min(1),
      }),
      run: async (ctx, a) => {
        const r = a as { adhyaya: number; text: string };
        return { rewards: (await addReward(ctx, r)).length };
      },
    },
  ],

  routes: (app, ctx) => {
    app.get("/api/rhythm", async (c) => {
      const st = await rhythmState(ctx.store);
      return c.json({
        ...st,
        lifeModes: Object.keys(LIFE_MODES),
        modes: MODES,
        trend: await trend(ctx),
      });
    });
    app.get("/api/rhythm/rathi", async (c) => c.json(await rathi(ctx)));
    app.get("/api/rhythm/stats", async (c) => c.json(await stats(ctx)));
    app.get("/api/rhythm/trend", async (c) =>
      c.json(await trend(ctx, Number(c.req.query("weeks") ?? 12))),
    );
    app.get("/api/rhythm/predictions", async (c) =>
      c.json(
        await predictionList(ctx, {
          ...(c.req.query("from") ? { from: DayStr.parse(c.req.query("from")) } : {}),
          ...(c.req.query("to") ? { to: DayStr.parse(c.req.query("to")) } : {}),
          ...(c.req.query("kind") ? { kind: c.req.query("kind")! } : {}),
        }),
      ),
    );
    app.post("/api/rhythm/predict", async (c) => {
      const b = z.object({ day: DayStr.optional() }).parse(await c.req.json().catch(() => ({})));
      return c.json(await predictDay(ctx, b.day ?? addDays(await ctx.store.today(), 1)));
    });
    app.post("/api/rhythm/score", async (c) => c.json(await scoreDue(ctx)));
    app.patch("/api/rhythm/mode", async (c) => c.json(await setLifeMode(ctx, await c.req.json())));
    app.patch("/api/rhythm/persona", async (c) => {
      const b = z.object({ mode: ModeName.nullable() }).parse(await c.req.json());
      await ctx.store.updateUser({ settings: { persona: b.mode } });
      return c.json({ pinned: b.mode });
    });

    app.get("/api/letters", async (c) =>
      c.json(
        await letterList(ctx, {
          ...(c.req.query("kind") ? { kind: c.req.query("kind")! } : {}),
          ...(c.req.query("q") ? { q: c.req.query("q")! } : {}),
          ...(c.req.query("sort") ? { sort: c.req.query("sort")! } : {}),
        }),
      ),
    );
    app.post("/api/letters/weekly", async (c) => {
      const b = z.object({ day: DayStr.optional() }).parse(await c.req.json().catch(() => ({})));
      return c.json(await weeklyReview(ctx, b.day));
    });
    app.post("/api/letters/monthly", async (c) => {
      const b = z
        .object({ month: MonthStr.optional() })
        .parse(await c.req.json().catch(() => ({})));
      return c.json(await monthlyLetter(ctx, b.month));
    });
    app.post("/api/letters/report", async (c) => {
      const b = z
        .object({ month: MonthStr.optional() })
        .parse(await c.req.json().catch(() => ({})));
      return c.json(await reportCard(ctx, b.month));
    });

    app.get("/api/patterns", async (c) =>
      c.json(
        await patternList(ctx, {
          ...(c.req.query("q") ? { q: c.req.query("q")! } : {}),
          ...(c.req.query("sort") ? { sort: c.req.query("sort")! } : {}),
          all: c.req.query("all") === "1",
        }),
      ),
    );
    app.post("/api/patterns/extract", async (c) => c.json(await extractPatterns(ctx)));

    app.get("/api/assessments", async (c) =>
      c.json(await assessmentList(ctx, c.req.query("kind") ? { kind: c.req.query("kind")! } : {})),
    );
    app.post("/api/assessments", async (c) =>
      c.json(await addAssessment(ctx, await c.req.json()), 201),
    );

    app.get("/api/rewards", async (c) => c.json(await rewards(ctx)));
    app.post("/api/rewards", async (c) => c.json(await addReward(ctx, await c.req.json()), 201));
    app.delete("/api/rewards/:id", async (c) => c.json(await removeReward(ctx, c.req.param("id"))));
  },

  tools: (s, ctx) => {
    s.registerTool(
      "sarathi_rhythm",
      {
        description:
          "The rhythm: observe-first, the life mode, the burnout guard, how heavy tomorrow may be, the pinned voice, and the predictability trend per week.",
      },
      wrap(async () => ({ ...(await rhythmState(ctx.store)), trend: await trend(ctx) })),
    );
    s.registerTool(
      "sarathi_rathi",
      {
        description:
          "The status window (Rathī): level, puṇya, tapas with rest days, the five stats (from real data), titles, quests (daily, main, side, recovery, milestones) and rewards.",
      },
      wrap(async () => rathi(ctx)),
    );
    s.registerTool(
      "sarathi_predictions",
      {
        description:
          "Predictions (karma chances, mood, energy, bedtime, screen) and how they scored, for a range of days.",
        inputSchema: {
          from: DayStr.optional(),
          to: DayStr.optional(),
          kind: z.string().optional(),
        },
      },
      wrap(async (a) => predictionList(ctx, a as { from?: string; to?: string; kind?: string })),
    );
    s.registerTool(
      "sarathi_predict",
      {
        description:
          "Predict a day (default tomorrow) from history, mood, energy, bedtime and screen time. Replaces unscored predictions.",
        inputSchema: { day: DayStr.optional() },
      },
      wrap(async ({ day }) => predictDay(ctx, day ?? addDays(await ctx.store.today(), 1))),
    );
    s.registerTool(
      "sarathi_patterns",
      {
        description:
          "Patterns learnt from answered deviations. Search (q) and sort (confidence, newest, oldest, name, name-desc).",
        inputSchema: { q: z.string().optional(), sort: z.string().optional() },
      },
      wrap(async (a) => patternList(ctx, a as { q?: string; sort?: string })),
    );
    s.registerTool(
      "sarathi_patterns_extract",
      {
        description:
          "Find patterns in the answered deviations now (the model writes them; each must stand on deviation ids).",
      },
      wrap(async () => extractPatterns(ctx)),
    );
    s.registerTool(
      "sarathi_letters",
      {
        description:
          "Weekly reviews, monthly letters and Sārathi's report cards. kind: weekly|monthly|report; q searches; sort newest|oldest|name|name-desc|period.",
        inputSchema: {
          kind: z.string().optional(),
          q: z.string().optional(),
          sort: z.string().optional(),
        },
      },
      wrap(async (a) => letterList(ctx, a as { kind?: string; q?: string; sort?: string })),
    );
    s.registerTool(
      "sarathi_review_week",
      {
        description:
          "Write the weekly review (Saptāha) now for the week holding `day` (default this week), post it to Saṃvāda.",
        inputSchema: { day: DayStr.optional() },
      },
      wrap(async ({ day }) => weeklyReview(ctx, day)),
    );
    s.registerTool(
      "sarathi_letter_month",
      {
        description:
          "Write the monthly letter from the ācārya (Parva) for a month (YYYY-MM, default last month) and Sārathi's report card.",
        inputSchema: { month: MonthStr.optional() },
      },
      wrap(async ({ month }) => ({
        letter: await monthlyLetter(ctx, month),
        report: await reportCard(ctx, month),
      })),
    );
    s.registerTool(
      "sarathi_assessment_add",
      {
        description:
          "Save the day-0 or monthly assessment: the wheel of life (each area 1–10), the fitness test (push-ups, plank seconds, 1 km seconds), measurements (weight, waist, chest, hips, body fat) and a money snapshot. Numbers also go to metrics. A day-0 one sets when the user started (observe-first counts from it).",
        inputSchema: AssessmentInput.shape,
      },
      wrap(async (a) => addAssessment(ctx, a as z.input<typeof AssessmentInput>)),
    );
    s.registerTool(
      "sarathi_assessments",
      {
        description: "Every assessment, newest first.",
        inputSchema: { kind: z.string().optional() },
      },
      wrap(async (a) => assessmentList(ctx, a as { kind?: string })),
    );
    s.registerTool(
      "sarathi_life_mode",
      {
        description: `Set the life calendar mode, which changes how the planner plans until its last day: ${Object.entries(
          LIFE_MODES,
        )
          .map(([k, v]) => `${k} (${v})`)
          .join("; ")}`,
        inputSchema: LifeModeInput.shape,
      },
      wrap(async (a) => setLifeMode(ctx, a as z.input<typeof LifeModeInput>)),
    );
    s.registerTool(
      "sarathi_rewards",
      {
        description:
          "The user's real rewards tied to levels (adhyāyas). add: {adhyaya, text}; remove: {id}; neither: list. Unlocking is announced in Saṃvāda.",
        inputSchema: { add: RewardInput.optional(), remove: z.string().optional() },
      },
      wrap(async (a) => {
        if (a.add) return addReward(ctx, a.add);
        if (a.remove) return removeReward(ctx, a.remove);
        return rewards(ctx);
      }),
    );
    s.registerTool(
      "sarathi_persona",
      {
        description:
          "Pin how Sārathi speaks (sakha friend, guru elder, acharya teacher, yoddha warrior), or null to let it choose.",
        inputSchema: { mode: ModeName.nullable() },
      },
      wrap(async ({ mode }) => {
        await ctx.store.updateUser({ settings: { persona: mode } });
        return { pinned: mode };
      }),
    );
  },

  cli: (program, withCtx) => {
    const r = program
      .command("rhythm")
      .description("Predictions, reviews, patterns, the life mode and the System layer");
    r.command("status")
      .description("Observe-first, life mode, burnout guard, load, stats and titles")
      .action(
        withCtx(async (ctx) => {
          const st = await rhythmState(ctx.store);
          const rt = await rathi(ctx);
          console.log(
            `${st.observe.on ? `observe-first day ${st.observe.day}/14 · ` : ""}mode ${st.lifeMode.mode}${st.lifeMode.until ? ` until ${st.lifeMode.until}` : ""} · load ${st.load.load} (≤${st.load.maxKarma})${st.pinned ? ` · voice pinned: ${st.pinned}` : ""}`,
          );
          if (st.load.reasons.length) console.log(`  ${st.load.reasons.join("\n  ")}`);
          console.log(
            `adhyāya ${rt.level.adhyaya} ${rt.level.name} · tapas ${rt.tapas}${rt.restDays.length ? ` (rest: ${rt.restDays.join(", ")})` : ""} · ${rt.titles.join(", ")}`,
          );
          for (const s of rt.stats)
            console.log(
              `  ${s.name.padEnd(22)} ${String(s.value).padStart(3)}  ${s.basis.join(", ")}`,
            );
          for (const t of await trend(ctx, 6))
            console.log(
              `  ${t.week}  predicted ${t.predictability ?? "–"}%  followed ${t.followed ?? "–"}%`,
            );
        }),
      );
    r.command("predict [day]")
      .description("Predict a day (default tomorrow)")
      .action(
        withCtx(async (ctx, day?: string) => {
          const d = day ?? addDays(await ctx.store.today(), 1);
          console.log(await predictDay(ctx, d));
          for (const p of await predictionList(ctx, { from: d, to: d }))
            console.log(
              `  ${p.kind.padEnd(7)} ${p.kind === "karma" ? `${Math.round(Number(p.expected.p) * 100)}% ${p.expected.title}` : JSON.stringify(p.expected)}`,
            );
        }),
      );
    r.command("score")
      .description("Score the predictions whose day is known (today's too with --final)")
      .option("--final", "score today as finished")
      .action(withCtx(async (ctx, o: { final?: boolean }) => console.log(await scoreDue(ctx, o))));
    r.command("weekly [day]")
      .description("Write the weekly review now")
      .action(
        withCtx(async (ctx, day?: string) => console.log((await weeklyReview(ctx, day)).body)),
      );
    r.command("monthly [month]")
      .description("Write the monthly letter and report card (YYYY-MM, default last month)")
      .action(
        withCtx(async (ctx, month?: string) => {
          console.log((await monthlyLetter(ctx, month)).body);
          console.log(`\n${(await reportCard(ctx, month)).body}`);
        }),
      );
    r.command("patterns")
      .description("List patterns (--extract finds new ones first)")
      .option("--extract")
      .action(
        withCtx(async (ctx, o: { extract?: boolean }) => {
          if (o.extract) console.log(await extractPatterns(ctx));
          for (const p of await patternList(ctx, {}))
            console.log(`${Math.round(p.confidence * 100)}%  ${p.text}`);
        }),
      );
    r.command("mode <mode>")
      .description(`Set the life mode: ${Object.keys(LIFE_MODES).join(", ")}`)
      .option("--until <day>", "the last day (YYYY-MM-DD)")
      .option("--note <text>")
      .action(
        withCtx(async (ctx, mode: string, o: { until?: string; note?: string }) =>
          console.log(
            await setLifeMode(ctx, {
              mode: mode as "normal",
              until: o.until ?? null,
              note: o.note ?? null,
            }),
          ),
        ),
      );
    r.command("persona <mode>")
      .description("Pin the voice: sakha, guru, acharya, yoddha, or none")
      .action(
        withCtx(async (ctx, mode: string) => {
          const m = mode === "none" ? null : ModeName.parse(mode);
          await ctx.store.updateUser({ settings: { persona: m } });
          console.log(m ? `Sārathi will speak as ${MODES[m]}` : "Sārathi chooses its voice again");
        }),
      );
    r.command("reward <adhyaya> <text...>")
      .description("A real reward for reaching an adhyāya")
      .action(
        withCtx(async (ctx, adhyaya: string, text: string[]) => {
          const list = await addReward(ctx, { adhyaya: Number(adhyaya), text: text.join(" ") });
          for (const x of list)
            console.log(`${x.unlockedAt ? "✓" : "○"} adhyāya ${x.adhyaya}: ${x.text}`);
        }),
      );
  },
};
