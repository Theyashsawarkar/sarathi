/** Gym: places and equipment, the exercise library, programmes, workouts, sets and rest. */
import { clock } from "@sarathi/core";
import { Day } from "@sarathi/protocol";
import type { Context } from "hono";
import { z } from "zod";
import { EQUIPMENT, MOTIONS, MUSCLES, PATTERNS } from "./gym/catalog.js";
import { BuildInput, GOALS } from "./gym/programme.js";
import { FinishInput, Gym, NotFoundError, PlaceInput, RestInput, SetInput } from "./gym/service.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

const gymOf = (ctx: Ctx) => new Gym(ctx);

/** Runs a handler, turning bad input into 400 and missing rows into 404. */
const handle =
  (fn: (c: Context) => Promise<unknown>) =>
  async (c: Context): Promise<Response> => {
    try {
      return c.json((await fn(c)) as object);
    } catch (e) {
      if (e instanceof z.ZodError) return c.json({ error: "bad input", issues: e.issues }, 400);
      if (e instanceof NotFoundError) return c.json({ error: e.message }, 404);
      const msg = e instanceof Error ? e.message : String(e);
      if (/^no exercise called|finished|no workout today/.test(msg))
        return c.json({ error: msg }, 400);
      return c.json({ error: msg }, 500);
    }
  };

const body = async (c: Context) => c.req.json().catch(() => ({}));
const num = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : undefined);

const LogSetAction = z.object({
  exercise: z.string().min(1),
  reps: z.number().int().min(0).max(200).optional(),
  kg: z.number().min(0).max(500).optional(),
  seconds: z.number().int().min(0).max(3600).optional(),
  rpe: z.number().min(1).max(10).optional(),
});
const FinishAction = z.object({
  feel: z.number().int().min(1).max(5).optional(),
  note: z.string().max(2000).optional(),
});

export const gym: Feature = {
  name: "gym",

  async start(ctx) {
    const n = await gymOf(ctx).seed();
    ctx.log(`gym: ${n} exercises in the library`);
  },

  context: (ctx, day) => gymOf(ctx).context(day),

  routes(app, ctx) {
    const g = gymOf(ctx);
    app.get("/api/gym/catalog", (c) =>
      c.json({ equipment: EQUIPMENT, muscles: MUSCLES, patterns: PATTERNS, motions: MOTIONS }),
    );
    app.get(
      "/api/gym/exercises",
      handle(async (c) =>
        g.exercises({
          q: c.req.query("q"),
          sort: c.req.query("sort"),
          muscle: c.req.query("muscle"),
          equipment: c.req.query("equipment"),
          pattern: c.req.query("pattern"),
          placeId: num(c.req.query("place")),
          fits: c.req.query("fits") === "1",
        }),
      ),
    );
    app.get(
      "/api/gym/exercises/:slug",
      handle(async (c) => {
        const e = await g.exercise(c.req.param("slug") ?? "");
        if (!e) throw new NotFoundError("no such exercise");
        return e;
      }),
    );

    app.get(
      "/api/gym/places",
      handle(async (c) => g.places({ q: c.req.query("q"), sort: c.req.query("sort") })),
    );
    app.post(
      "/api/gym/places",
      handle(async (c) => g.addPlace(PlaceInput.parse(await body(c)))),
    );
    app.patch(
      "/api/gym/places/:id",
      handle(async (c) =>
        g.updatePlace(Number(c.req.param("id") ?? ""), PlaceInput.partial().parse(await body(c))),
      ),
    );
    app.delete(
      "/api/gym/places/:id",
      handle(async (c) => g.deletePlace(Number(c.req.param("id") ?? ""))),
    );
    app.post(
      "/api/gym/places/propose",
      handle(async (c) => {
        const b = z.object({ photo: z.string().min(20) }).parse(await body(c));
        return g.propose(b.photo);
      }),
    );

    app.get(
      "/api/gym/programme",
      handle(async () => {
        const p = await g.activeProgramme();
        return { programme: p ? await g.programmeView(p) : null };
      }),
    );
    app.get(
      "/api/gym/programmes",
      handle(async (c) => g.programmes({ q: c.req.query("q"), sort: c.req.query("sort") })),
    );
    app.post(
      "/api/gym/programme",
      handle(async (c) => g.build(BuildInput.parse(await body(c)))),
    );
    app.post(
      "/api/gym/programmes/:id/activate",
      handle(async (c) => g.activate(Number(c.req.param("id") ?? ""))),
    );

    app.get(
      "/api/gym/today",
      handle(async (c) => {
        const d = c.req.query("day");
        return g.today(d ? Day.parse(d) : undefined);
      }),
    );
    app.post(
      "/api/gym/start",
      handle(async (c) =>
        g.start(
          z
            .object({ karmaId: z.number().int().optional(), placeId: z.number().int().optional() })
            .parse(await body(c)),
        ),
      ),
    );
    app.post(
      "/api/gym/sets",
      handle(async (c) => g.logSet(SetInput.parse(await body(c)))),
    );
    app.post(
      "/api/gym/sets/:id/rest",
      handle(async (c) =>
        g.adjustRest(Number(c.req.param("id") ?? ""), RestInput.parse(await body(c)).kind),
      ),
    );
    app.post(
      "/api/gym/finish",
      handle(async (c) => g.finish(FinishInput.parse(await body(c)))),
    );
    app.get(
      "/api/gym/workouts/:id",
      handle(async (c) => g.workout(Number(c.req.param("id") ?? ""))),
    );
    app.get(
      "/api/gym/history",
      handle(async (c) =>
        g.history({
          q: c.req.query("q"),
          sort: c.req.query("sort"),
          limit: num(c.req.query("limit")),
        }),
      ),
    );
    app.get(
      "/api/gym/stats",
      handle(async (c) => g.stats(num(c.req.query("weeks")) ?? 12)),
    );
    app.get(
      "/api/gym/analysis",
      handle(async () => g.analysis()),
    );
  },

  tools(s, ctx) {
    const g = gymOf(ctx);
    s.registerTool(
      "sarathi_gym_today",
      {
        description:
          "Today's gym session: the gym karma (if planned), the programme day, the planned sets (reps, kg, RPE, rest), readiness, and the workout so far.",
      },
      wrap(async () => g.today()),
    );
    s.registerTool(
      "sarathi_gym_log_set",
      {
        description:
          "Log a set in today's workout (starts it if needed): exercise (slug or name), reps or seconds, kg, RPE. Returns the rest decided and the next set.",
        inputSchema: {
          exercise: z.string(),
          reps: z.number().int().optional(),
          kg: z.number().optional(),
          seconds: z.number().int().optional(),
          rpe: z.number().optional(),
        },
      },
      wrap(async (a: z.infer<typeof LogSetAction>) => g.logSet(a)),
    );
    s.registerTool(
      "sarathi_gym_finish",
      {
        description:
          "Finish today's workout (feel 1–5, a note); completes the gym karma with that feedback.",
        inputSchema: {
          feel: z.number().int().min(1).max(5).optional(),
          note: z.string().optional(),
        },
      },
      wrap(async (a: z.infer<typeof FinishAction>) => g.finish(a)),
    );
    s.registerTool(
      "sarathi_gym_exercises",
      {
        description:
          "Search the exercise library (setup, procedure with tempo, breathing, mistakes, variations, cues). Filters: muscle, equipment, pattern.",
        inputSchema: {
          q: z.string().optional(),
          muscle: z.string().optional(),
          equipment: z.string().optional(),
          pattern: z.string().optional(),
        },
      },
      wrap(async (a: { q?: string; muscle?: string; equipment?: string; pattern?: string }) =>
        g.exercises(a),
      ),
    );
    s.registerTool(
      "sarathi_gym_places",
      {
        description:
          "The user's places (gym, home, travel) with their equipment and weight ranges.",
      },
      wrap(async () => g.places()),
    );
    s.registerTool(
      "sarathi_gym_build_programme",
      {
        description:
          "Build a new training programme with the model (replaces the active one): goal, days a week, minutes, place. Ask about injuries first.",
        inputSchema: {
          goal: z.enum(GOALS),
          daysPerWeek: z.number().int().min(1).max(6).optional(),
          minutes: z.number().int().min(15).max(150).optional(),
          placeId: z.number().int().optional(),
          notes: z.string().optional(),
        },
      },
      wrap(async (a: BuildInput) => g.build(a)),
    );
    s.registerTool(
      "sarathi_gym_analysis",
      {
        description:
          "Rest analysis: reps lost after short rest, exercises always rested longer, fatigue across sessions, rest learnt per exercise, bad-sleep days.",
      },
      wrap(async () => g.analysis()),
    );
  },

  actions: [
    {
      type: "log_set",
      example: '{"type":"log_set","exercise":"bench press","reps":8,"kg":60,"rpe":8}',
      when: "the user did a set at the gym",
      schema: LogSetAction,
      run: (ctx, a) => gymOf(ctx).logSet(a as z.infer<typeof LogSetAction>),
    },
    {
      type: "finish_workout",
      example: '{"type":"finish_workout","feel":4,"note":"strong day"}',
      when: "the user finished their workout",
      schema: FinishAction,
      run: (ctx, a) => gymOf(ctx).finish(a as z.infer<typeof FinishAction>),
    },
  ],

  cli(program, withCtx) {
    const cmd = program.command("gym").description("Vyāyāma: today's workout, and logging sets");
    cmd
      .command("today")
      .description("Today's session: the plan, what's done, and what's next")
      .action(
        withCtx(async (ctx) => {
          const t = await gymOf(ctx).today();
          if (!t.programme) {
            console.log("No programme yet. Build one on the Vyāyāma page, or ask Sārathi.");
            return;
          }
          console.log(
            `${t.dayName ?? "Workout"} · week ${t.programme.week}${t.programme.deload ? " (deload)" : ""} · readiness ${t.readiness.level}${t.karma ? ` · karma “${t.karma.title}” ${t.karma.status}` : " · not scheduled today"}`,
          );
          const done = t.workout?.sets ?? [];
          for (const e of t.session) {
            const did = done.filter((s) => s.slug === e.slug);
            const s0 = e.sets[0];
            const what = s0?.seconds ? `${s0.seconds} s` : `${s0?.reps ?? "?"} reps`;
            console.log(
              `${did.length >= e.sets.length ? "✓" : "○"} ${e.group ? `[${e.group}] ` : ""}${e.name}: ${e.sets.length} × ${what}${s0?.kg ? ` @ ${s0.kg} kg` : ""}${s0?.rpe ? ` RPE ${s0.rpe}` : ""}, rest ${clock(s0?.restS ?? 0)}  (${did.length}/${e.sets.length})`,
            );
          }
          const n = t.workout?.next;
          if (n)
            console.log(
              `Next: ${n.name} set ${n.idx + 1}/${n.of}: ${n.set.seconds ? `${n.set.seconds} s` : `${n.set.reps} reps`}${n.set.kg ? ` @ ${n.set.kg} kg` : ""}`,
            );
        }),
      );
    cmd
      .command("log <exercise> [reps] [kg]")
      .description('Log a set: sarathi gym log "bench press" 8 60 --rpe 8')
      .option("--rpe <n>", "how hard, 1–10")
      .option("--seconds <n>", "for a timed exercise (plank)")
      .action(
        withCtx(
          async (
            ctx,
            exercise: string,
            reps: string | undefined,
            kg: string | undefined,
            o: { rpe?: string; seconds?: string },
          ) => {
            const r = await gymOf(ctx).logSet({
              exercise,
              ...(reps ? { reps: Number(reps) } : {}),
              ...(kg ? { kg: Number(kg) } : {}),
              ...(o.rpe ? { rpe: Number(o.rpe) } : {}),
              ...(o.seconds ? { seconds: Number(o.seconds) } : {}),
            });
            console.log(
              `Logged ${r.set.slug} set ${r.set.idx + 1}: ${r.set.reps ?? r.set.seconds ?? "–"}${r.set.kg ? ` @ ${r.set.kg} kg` : ""}.` +
                (r.rest ? ` Rest ${clock(r.rest.restS)}.` : " That was the last set."),
            );
            if (r.why) console.log(r.why);
            if (r.next)
              console.log(
                `Next: ${r.next.name} ${r.next.set.seconds ? `${r.next.set.seconds} s` : `${r.next.set.reps} reps`}${r.next.set.kg ? ` @ ${r.next.set.kg} kg` : ""}`,
              );
            if (r.learnt) console.log(r.learnt);
          },
        ),
      );
    cmd
      .command("finish")
      .description("Finish today's workout (completes the gym karma)")
      .option("--feel <n>", "how it felt, 1–5")
      .option("--note <text>", "a note")
      .action(
        withCtx(async (ctx, o: { feel?: string; note?: string }) => {
          const r = await gymOf(ctx).finish({
            ...(o.feel ? { feel: Number(o.feel) } : {}),
            ...(o.note ? { note: o.note } : {}),
          });
          console.log(
            `Finished: ${r.workout.sets.length} sets.${r.completed ? " The gym karma is done." : ""}`,
          );
        }),
      );
  },
};
