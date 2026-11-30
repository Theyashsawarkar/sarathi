/**
 * The gym's reads and writes: the library, places and equipment, programmes,
 * today's session, sets and rest, finishing (which completes the gym karma),
 * history, charts and the rest analysis. Every query is scoped to the user.
 */
import {
  adjustNext,
  buildSession,
  clock,
  e1rm,
  type GymGoal,
  isDeload,
  type LoggedSet,
  learnedRest,
  learnedRestNote,
  matches,
  type PlannedSet,
  type Readiness,
  readinessOf,
  restEffect,
  restFor,
  restsLonger,
  type SessionExercise,
  sessionFatigue,
  sortBy,
  tempoSeconds,
  type WeightRange,
  weeklyVolume,
} from "@sarathi/core";
import {
  dayReviews,
  equipment,
  exercises,
  goals,
  karma,
  metrics,
  places,
  programmes,
  sets,
  workouts,
} from "@sarathi/db";
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { dayIn } from "../../store.js";
import type { Ctx } from "../types.js";
import { saveDataUrl } from "../util.js";
import { ALWAYS, EQUIPMENT, EQUIPMENT_BY_SLUG } from "./catalog.js";
import { EXERCISES } from "./exercises.js";
import { BuildInput, buildProgramme, type ProgrammeBody, Proposal } from "./programme.js";

const SEED = new Map(EXERCISES.map((e) => [e.slug, e]));

/** A karma is the gym's when its title or detail says so. */
export const GYM_WORDS = /\b(gym|workout|work out|vy[aā]y[aā]ma|lift(ing)?|strength|training)\b/i;

// ---------- inputs ----------

export const EquipmentInput = z.object({
  slug: z.string().min(1).max(40),
  minKg: z.number().min(0).max(500).nullable().optional(),
  maxKg: z.number().min(0).max(500).nullable().optional(),
  stepKg: z.number().min(0).max(50).nullable().optional(),
  note: z.string().max(200).nullable().optional(),
});
export const PlaceInput = z.object({
  name: z.string().min(1).max(80),
  kind: z.enum(["gym", "home", "travel"]).default("gym"),
  isDefault: z.boolean().optional(),
  equipment: z.array(EquipmentInput).max(80).optional(),
});
export const SetInput = z.object({
  workoutId: z.number().int().optional(),
  /** a slug, or a name the library can match ("bench press") */
  exercise: z.string().min(1).max(80),
  idx: z.number().int().min(0).max(50).optional(),
  plannedReps: z.number().int().min(0).max(200).nullable().optional(),
  reps: z.number().int().min(0).max(200).nullable().optional(),
  plannedKg: z.number().min(0).max(500).nullable().optional(),
  kg: z.number().min(0).max(500).nullable().optional(),
  seconds: z.number().int().min(0).max(3600).nullable().optional(),
  rpe: z.number().min(1).max(10).nullable().optional(),
  plannedRestS: z.number().int().min(0).max(900).nullable().optional(),
  /** the rest actually taken before this set (the timer knows it); else from the clock */
  restBeforeS: z.number().int().min(0).max(3600).nullable().optional(),
});
export type SetInput = z.input<typeof SetInput>;
export const RestInput = z.object({ kind: z.enum(["+15", "-15", "skip"]) });
export const FinishInput = z.object({
  workoutId: z.number().int().optional(),
  /** how it felt, 1–5 */
  feel: z.number().int().min(1).max(5).optional(),
  note: z.string().max(2000).optional(),
});

// ---------- shapes ----------

export interface ExerciseView {
  slug: string;
  name: string;
  pattern: string;
  animation: string | null;
  muscles: string[];
  equipment: string[];
  compound: boolean;
  timed: boolean;
  aka: string[];
  setup: string;
  procedure: string[];
  breathing: string;
  mistakes: string[];
  easier: string | null;
  harder: string | null;
  cues: string[];
  tempo: string | null;
  /** whether the chosen place has what it needs (null without a place) */
  fits: boolean | null;
}

export interface PlannedEx extends SessionExercise {
  name: string;
  timed: boolean;
  compound: boolean;
  cues: string[];
  animation: string | null;
  muscles: string[];
  day: string;
}

type ExRow = typeof exercises.$inferSelect;
type SetRow = typeof sets.$inferSelect;
type WorkoutRow = typeof workouts.$inferSelect;

const toEx = (r: ExRow, fits: boolean | null = null): ExerciseView => {
  const s = SEED.get(r.slug);
  return {
    slug: r.slug,
    name: r.name,
    pattern: r.pattern,
    animation: r.animation,
    muscles: r.muscles,
    equipment: r.equipment,
    compound: r.compound,
    timed: s?.timed ?? false,
    aka: s?.aka ?? [],
    setup: r.setup,
    procedure: r.procedure,
    breathing: r.breathing,
    mistakes: r.mistakes,
    easier: r.easier,
    harder: r.harder,
    cues: r.cues,
    tempo: r.tempo,
    fits,
  };
};

const setView = (s: SetRow) => ({
  id: s.id,
  workoutId: s.workoutId,
  slug: s.slug,
  idx: s.idx,
  plannedReps: s.plannedReps,
  reps: s.actualReps,
  plannedKg: s.plannedKg,
  kg: s.actualKg,
  seconds: s.seconds,
  rpe: s.rpe,
  plannedRestS: s.plannedRestS,
  actualRestS: s.actualRestS,
  adjustments: s.adjustments as { kind: string; at: string }[],
  doneAt: s.doneAt.toISOString(),
});
export type SetView = ReturnType<typeof setView>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export class Gym {
  constructor(readonly ctx: Ctx) {}
  private get db() {
    return this.ctx.store.db;
  }
  private now() {
    return this.ctx.store.now();
  }
  private async uid() {
    return (await this.ctx.store.user()).id;
  }

  // ---------- the library ----------

  /** Writes the library into `exercises` (upsert by slug). */
  async seed() {
    const rows = EXERCISES.map((e) => ({
      slug: e.slug,
      name: e.name,
      pattern: e.pattern,
      muscles: e.muscles,
      equipment: e.equipment,
      compound: e.compound,
      setup: e.setup,
      procedure: e.procedure,
      breathing: e.breathing,
      mistakes: e.mistakes,
      easier: e.easier,
      harder: e.harder,
      cues: e.cues,
      tempo: e.tempo,
      animation: e.animation,
    }));
    if (!rows.length) return 0;
    const ex = (c: string) => sql.raw(`excluded.${c}`);
    await this.db
      .insert(exercises)
      .values(rows)
      .onConflictDoUpdate({
        target: exercises.slug,
        set: {
          name: ex("name"),
          pattern: ex("pattern"),
          muscles: ex("muscles"),
          equipment: ex("equipment"),
          compound: ex("compound"),
          setup: ex("setup"),
          procedure: ex("procedure"),
          breathing: ex("breathing"),
          mistakes: ex("mistakes"),
          easier: ex("easier"),
          harder: ex("harder"),
          cues: ex("cues"),
          tempo: ex("tempo"),
          animation: ex("animation"),
        },
      });
    return rows.length;
  }

  private async allExercises(): Promise<ExRow[]> {
    const rows = await this.db.select().from(exercises);
    if (rows.length) return rows;
    await this.seed();
    return this.db.select().from(exercises);
  }

  async exercises(
    o: {
      q?: string;
      sort?: string;
      muscle?: string;
      equipment?: string;
      pattern?: string;
      placeId?: number;
      fits?: boolean;
    } = {},
  ): Promise<ExerciseView[]> {
    const avail = o.placeId ? await this.available(o.placeId) : null;
    const rows = (await this.allExercises())
      .map((r) => toEx(r, avail ? this.canDo(r.equipment, avail) : null))
      .filter(
        (e) =>
          (!o.muscle || e.muscles.includes(o.muscle)) &&
          (!o.equipment || e.equipment.includes(o.equipment)) &&
          (!o.pattern || e.pattern === o.pattern || e.animation === o.pattern) &&
          (!o.fits || e.fits !== false) &&
          matches(
            [
              e.name,
              e.slug,
              e.pattern,
              ...e.aka,
              ...e.muscles,
              ...e.equipment.map((s) => EQUIPMENT_BY_SLUG.get(s)?.name ?? s),
            ],
            o.q,
          ),
      )
      .map((e) => ({ ...e, id: e.slug }));
    const keys: Record<string, [(e: ExerciseView) => string | number | null, "asc" | "desc"]> = {
      name: [(e) => e.name, "asc"],
      "name-desc": [(e) => e.name, "desc"],
      pattern: [(e) => `${e.pattern}\u0000${e.name}`, "asc"],
      muscle: [(e) => `${e.muscles[0] ?? "~"}\u0000${e.name}`, "asc"],
      equipment: [(e) => `${e.equipment[0] ?? "~"}\u0000${e.name}`, "asc"],
      compound: [(e) => `${e.compound ? 0 : 1}\u0000${e.name}`, "asc"],
      fits: [(e) => `${e.fits === false ? 1 : 0}\u0000${e.name}`, "asc"],
    };
    const [key, dir] = keys[o.sort ?? "name"] ?? keys.name!;
    return sortBy(rows, key, dir).map(({ id: _id, ...e }) => e);
  }

  async exercise(slug: string): Promise<ExerciseView | null> {
    const [r] = await this.db.select().from(exercises).where(eq(exercises.slug, slug));
    if (r) return toEx(r);
    if (SEED.has(slug)) {
      await this.seed();
      return this.exercise(slug);
    }
    return null;
  }

  /** A slug or a name ("bench press", "squats") to an exercise. */
  async resolve(what: string): Promise<ExerciseView> {
    const t = what.trim().toLowerCase().replace(/\s+/g, " ");
    const all = await this.exercises();
    const forms = [...new Set([t, t.replace(/s\b/g, ""), t.replace(/es\b/g, "")])];
    for (const f of forms) {
      const dashed = f.replace(/ /g, "-");
      const exact =
        all.find((e) => e.slug === dashed) ??
        all.find((e) => e.name.toLowerCase() === f) ??
        all.find((e) => e.aka.some((a) => a.toLowerCase() === f));
      if (exact) return exact;
    }
    // the shortest name that has every word (so "push-ups" is the push-up, not the Hindu one)
    const byLength = [...all].sort((a, b) => a.name.length - b.name.length);
    let hit: ExerciseView | undefined;
    for (const f of forms) {
      hit = byLength.find((e) => matches([e.name, e.slug, ...e.aka], f));
      if (hit) break;
    }
    if (!hit) throw new Error(`no exercise called “${what}” in the library`);
    return hit;
  }

  // ---------- places ----------

  async places(o: { q?: string; sort?: string } = {}) {
    const uid = await this.uid();
    const ps = await this.db.select().from(places).where(eq(places.userId, uid));
    const eqs = ps.length
      ? await this.db
          .select()
          .from(equipment)
          .where(
            inArray(
              equipment.placeId,
              ps.map((p) => p.id),
            ),
          )
      : [];
    const list = ps
      .map((p) => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        isDefault: p.isDefault,
        createdAt: p.createdAt.toISOString(),
        equipment: eqs
          .filter((e) => e.placeId === p.id)
          .sort((a, b) => a.id - b.id)
          .map((e) => ({
            id: e.id,
            slug: e.slug,
            name: EQUIPMENT_BY_SLUG.get(e.slug)?.name ?? e.slug,
            minKg: e.minKg,
            maxKg: e.maxKg,
            stepKg: e.stepKg,
            note: e.note,
          })),
      }))
      .filter((p) =>
        matches([p.name, p.kind, ...p.equipment.map((e) => `${e.name} ${e.note ?? ""}`)], o.q),
      );
    const keys: Record<string, [(p: (typeof list)[number]) => string | number, "asc" | "desc"]> = {
      default: [(p) => `${p.isDefault ? 0 : 1}\u0000${p.name}`, "asc"],
      newest: [(p) => p.createdAt, "desc"],
      oldest: [(p) => p.createdAt, "asc"],
      name: [(p) => p.name, "asc"],
      "name-desc": [(p) => p.name, "desc"],
      equipment: [(p) => p.equipment.length, "desc"],
    };
    const [key, dir] = keys[o.sort ?? "default"] ?? keys.default!;
    return sortBy(list, key, dir);
  }

  async place(id: number) {
    const p = (await this.places()).find((x) => x.id === id);
    if (!p) throw new NotFoundError(`no place ${id}`);
    return p;
  }

  async defaultPlace() {
    const ps = await this.places();
    return ps.find((p) => p.isDefault) ?? ps[0] ?? null;
  }

  private cleanEquipment(list: z.output<typeof EquipmentInput>[]) {
    const seen = new Set<string>();
    return list
      .filter((e) => {
        if (!EQUIPMENT_BY_SLUG.has(e.slug) || seen.has(e.slug)) return false;
        seen.add(e.slug);
        return true;
      })
      .map((e) => {
        const k = EQUIPMENT_BY_SLUG.get(e.slug)!;
        const weighted = k.stepKg != null;
        return {
          slug: e.slug,
          minKg: weighted ? (e.minKg ?? k.minKg ?? null) : null,
          maxKg: weighted ? (e.maxKg ?? k.maxKg ?? null) : null,
          stepKg: weighted ? (e.stepKg ?? k.stepKg ?? null) : null,
          note: e.note ?? null,
        };
      });
  }

  async addPlace(input: z.input<typeof PlaceInput>) {
    const p = PlaceInput.parse(input);
    const uid = await this.uid();
    const first = !(await this.db.select().from(places).where(eq(places.userId, uid))).length;
    const isDefault = p.isDefault ?? first;
    const id = await this.db.transaction(async (tx) => {
      if (isDefault)
        await tx.update(places).set({ isDefault: false }).where(eq(places.userId, uid));
      const [r] = await tx
        .insert(places)
        .values({ userId: uid, name: p.name, kind: p.kind, isDefault })
        .returning();
      const eqs = this.cleanEquipment(p.equipment ?? []);
      if (eqs.length) await tx.insert(equipment).values(eqs.map((e) => ({ ...e, placeId: r!.id })));
      return r!.id;
    });
    return this.place(id);
  }

  /** Changes a place; `equipment`, when given, replaces its whole list. */
  async updatePlace(id: number, input: Partial<z.input<typeof PlaceInput>>) {
    const p = PlaceInput.partial().parse(input);
    const uid = await this.uid();
    await this.place(id);
    await this.db.transaction(async (tx) => {
      if (p.isDefault)
        await tx.update(places).set({ isDefault: false }).where(eq(places.userId, uid));
      const patch: Partial<typeof places.$inferInsert> = {};
      if (p.name) patch.name = p.name;
      if (p.kind) patch.kind = p.kind;
      if (p.isDefault !== undefined) patch.isDefault = p.isDefault;
      if (Object.keys(patch).length)
        await tx
          .update(places)
          .set(patch)
          .where(and(eq(places.id, id), eq(places.userId, uid)));
      if (p.equipment) {
        await tx.delete(equipment).where(eq(equipment.placeId, id));
        const eqs = this.cleanEquipment(p.equipment);
        if (eqs.length) await tx.insert(equipment).values(eqs.map((e) => ({ ...e, placeId: id })));
      }
    });
    return this.place(id);
  }

  async deletePlace(id: number) {
    const uid = await this.uid();
    await this.place(id);
    await this.db.transaction(async (tx) => {
      await tx.delete(equipment).where(eq(equipment.placeId, id));
      await tx.delete(places).where(and(eq(places.id, id), eq(places.userId, uid)));
    });
    const rest = await this.places();
    if (rest.length && !rest.some((p) => p.isDefault))
      await this.db.update(places).set({ isDefault: true }).where(eq(places.id, rest[0]!.id));
    return { deleted: id };
  }

  /** A photo of the gym → the equipment a vision model sees (the user confirms). */
  async propose(photo: string) {
    const path = saveDataUrl("gym", photo);
    const url = photo.startsWith("data:") ? photo : `data:image/jpeg;base64,${photo}`;
    const catalog = EQUIPMENT.filter((e) => !ALWAYS.has(e.slug))
      .map((e) => `${e.slug} (${e.name})`)
      .join(", ");
    const { value } = await this.ctx.models.json("vision", {
      messages: [
        {
          role: "system",
          content: `You list gym equipment visible in a photo. Use only these slugs: ${catalog}. For dumbbells or plates you can read, give the lightest and heaviest kg you see. Answer with JSON: {"equipment":[{"slug":"dumbbells","minKg":2.5,"maxKg":25,"note":"rack of pairs"}]}. Only what you can see; nothing else.`,
        },
        {
          role: "user",
          content: [
            { type: "text", text: "What equipment is in this photo?" },
            { type: "image", url },
          ],
        },
      ],
      maxTokens: 800,
    });
    const p = Proposal.parse(value);
    const seen = new Set<string>();
    const proposed = p.equipment
      .filter((e) => {
        if (!EQUIPMENT_BY_SLUG.has(e.slug) || ALWAYS.has(e.slug) || seen.has(e.slug)) return false;
        seen.add(e.slug);
        return true;
      })
      .map((e) => {
        const k = EQUIPMENT_BY_SLUG.get(e.slug)!;
        return {
          slug: e.slug,
          name: k.name,
          minKg: k.stepKg != null ? (e.minKg ?? k.minKg ?? null) : null,
          maxKg: k.stepKg != null ? (e.maxKg ?? k.maxKg ?? null) : null,
          stepKg: k.stepKg ?? null,
          note: e.note ?? null,
        };
      });
    return { photo: path, proposed };
  }

  /** What a place has, slug → weight range (bodyweight and the mat always). */
  async available(placeId: number | null | undefined): Promise<Map<string, WeightRange | null>> {
    const m = new Map<string, WeightRange | null>([...ALWAYS].map((s) => [s, null]));
    if (placeId == null) return m;
    const rows = await this.db.select().from(equipment).where(eq(equipment.placeId, placeId));
    for (const r of rows)
      m.set(r.slug, r.stepKg != null ? { minKg: r.minKg, maxKg: r.maxKg, stepKg: r.stepKg } : null);
    return m;
  }

  canDo(needs: string[], avail: Map<string, WeightRange | null>): boolean {
    return needs.every((s) => avail.has(s));
  }

  /** The weight range that loads an exercise at a place (its first weighted equipment). */
  weightsFor(needs: string[], avail: Map<string, WeightRange | null>): WeightRange | null {
    for (const s of needs) {
      const r = avail.get(s);
      if (r) return r;
    }
    return null;
  }

  // ---------- programmes ----------

  async activeProgramme() {
    const uid = await this.uid();
    const [p] = await this.db
      .select()
      .from(programmes)
      .where(and(eq(programmes.userId, uid), eq(programmes.active, true)))
      .orderBy(desc(programmes.id))
      .limit(1);
    return p ?? null;
  }

  async programmes(o: { q?: string; sort?: string } = {}) {
    const uid = await this.uid();
    const rows = await this.db.select().from(programmes).where(eq(programmes.userId, uid));
    const list = rows
      .map((p) => ({
        id: p.id,
        goal: p.goal,
        name: (p.body as unknown as ProgrammeBody).name ?? p.goal,
        active: p.active,
        days: ((p.body as unknown as ProgrammeBody).days ?? []).map((d) => d.name),
        createdAt: p.createdAt.toISOString(),
      }))
      .filter((p) => matches([p.name, p.goal, ...p.days], o.q));
    const keys: Record<string, [(p: (typeof list)[number]) => string | number, "asc" | "desc"]> = {
      newest: [(p) => p.createdAt, "desc"],
      oldest: [(p) => p.createdAt, "asc"],
      name: [(p) => p.name, "asc"],
      "name-desc": [(p) => p.name, "desc"],
      goal: [(p) => `${p.goal}\u0000${p.name}`, "asc"],
    };
    const [key, dir] = keys[o.sort ?? "newest"] ?? keys.newest!;
    return sortBy(list, key, dir);
  }

  /** Known injuries and pain, from what Sārathi has learnt. */
  async injuries(): Promise<string[]> {
    const facts = await this.ctx.store.facts();
    return facts
      .filter((f) =>
        /injur|pain|hurt|ache|surgery|sprain|tear|strain|disc|knee|shoulder|back problem/i.test(
          `${f.key} ${f.value}`,
        ),
      )
      .map((f) => `${f.key}: ${f.value}`);
  }

  async build(input: BuildInput) {
    const b = BuildInput.parse(input);
    const uid = await this.uid();
    const place = b.placeId != null ? await this.place(b.placeId) : await this.defaultPlace();
    const avail = await this.available(place?.id);
    const options = (await this.allExercises())
      .filter((e) => this.canDo(e.equipment, avail))
      .map((e) => ({
        slug: e.slug,
        name: e.name,
        pattern: e.pattern,
        muscles: e.muscles,
        equipment: e.equipment,
        compound: e.compound,
        timed: SEED.get(e.slug)?.timed ?? false,
      }));
    const facts = (await this.ctx.store.facts()).map((f) => ({
      area: f.area,
      key: f.key,
      value: f.value,
    }));
    const gs = await this.db
      .select({ title: goals.title, why: goals.why })
      .from(goals)
      .where(and(eq(goals.userId, uid), eq(goals.status, "active")));
    const body = await buildProgramme(
      this.ctx.models,
      { ...b, placeId: place?.id },
      {
        facts,
        goals: gs,
        injuries: await this.injuries(),
        equipment: [...avail.entries()].map(([s, r]) =>
          r ? `${s} (${r.minKg ?? "?"}–${r.maxKg ?? "?"} kg, step ${r.stepKg})` : s,
        ),
        options,
      },
    );
    const row = await this.db.transaction(async (tx) => {
      await tx.update(programmes).set({ active: false }).where(eq(programmes.userId, uid));
      const [r] = await tx
        .insert(programmes)
        .values({
          userId: uid,
          goal: b.goal,
          body: body as unknown as Record<string, unknown>,
          week: 1,
          active: true,
          createdAt: this.now(),
        })
        .returning();
      return r!;
    });
    await this.ctx.store
      .addEvents([
        {
          source: "gym",
          kind: "programme",
          at: this.now(),
          data: { id: row.id, name: body.name, goal: b.goal },
        },
      ] as never)
      .catch(() => {});
    return this.programmeView(row);
  }

  async activate(id: number) {
    const uid = await this.uid();
    const [p] = await this.db
      .select()
      .from(programmes)
      .where(and(eq(programmes.id, id), eq(programmes.userId, uid)));
    if (!p) throw new NotFoundError(`no programme ${id}`);
    await this.db.transaction(async (tx) => {
      await tx.update(programmes).set({ active: false }).where(eq(programmes.userId, uid));
      await tx.update(programmes).set({ active: true }).where(eq(programmes.id, id));
    });
    return this.programmeView({ ...p, active: true });
  }

  /** The programme with its week, whether it is a deload week, and the next day in rotation. */
  async programmeView(p: typeof programmes.$inferSelect) {
    const body = p.body as unknown as ProgrammeBody;
    const today = await this.ctx.store.today();
    const startDay = dayIn((await this.ctx.store.user()).timezone, p.createdAt);
    const week = Math.floor((Date.parse(today) - Date.parse(startDay)) / (7 * 86_400_000)) + 1;
    const finished = await this.db
      .select({ id: workouts.id, day: workouts.day })
      .from(workouts)
      .where(
        and(
          eq(workouts.programmeId, p.id),
          sql`${workouts.endedAt} is not null`,
          lt(workouts.day, today),
        ),
      );
    const nextDay = body.days.length ? finished.length % body.days.length : 0;
    return {
      id: p.id,
      goal: p.goal as GymGoal,
      active: p.active,
      createdAt: p.createdAt.toISOString(),
      week: Math.max(1, week),
      deload: isDeload(Math.max(1, week), body.deloadEvery),
      nextDay,
      body,
    };
  }

  // ---------- readiness ----------

  async readiness(
    day: string,
  ): Promise<{ level: Readiness; sleepH: number | null; energy: number | null }> {
    const uid = await this.uid();
    const since = new Date(this.now().getTime() - 30 * 3_600_000);
    const [sl] = await this.db
      .select()
      .from(metrics)
      .where(and(eq(metrics.userId, uid), eq(metrics.kind, "sleep"), gte(metrics.at, since)))
      .orderBy(desc(metrics.at))
      .limit(1);
    const sleepH = sl ? (sl.value > 24 ? sl.value / 60 : sl.value) : null;
    const [rv] = await this.db
      .select()
      .from(dayReviews)
      .where(and(eq(dayReviews.userId, uid), lt(dayReviews.day, day)))
      .orderBy(desc(dayReviews.day))
      .limit(1);
    const yest = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const energy = rv && rv.day === yest ? rv.energy : null;
    return {
      level: readinessOf({ sleepH, energy }),
      sleepH: sleepH != null ? Math.round(sleepH * 10) / 10 : null,
      energy,
    };
  }

  // ---------- sessions ----------

  /** The day's gym karma, if the plan has one. */
  async gymKarma(day: string) {
    const list = await this.ctx.store.day(day);
    return (
      list.find((k) => k.status !== "moved" && GYM_WORDS.test(`${k.title} ${k.detail ?? ""}`)) ??
      null
    );
  }

  private async recentSets(slugs: string[], before: string, limit = 400) {
    const uid = await this.uid();
    if (!slugs.length) return [];
    return this.db
      .select({ s: sets, day: workouts.day })
      .from(sets)
      .innerJoin(workouts, eq(sets.workoutId, workouts.id))
      .where(and(eq(workouts.userId, uid), inArray(sets.slug, slugs), lt(workouts.day, before)))
      .orderBy(desc(workouts.day), desc(sets.id))
      .limit(limit);
  }

  /** Today's planned session from the active programme (not saved). */
  async plan(
    day: string,
    placeId?: number | null,
  ): Promise<{
    programme: Awaited<ReturnType<Gym["programmeView"]>> | null;
    dayName: string | null;
    readiness: Awaited<ReturnType<Gym["readiness"]>>;
    placeId: number | null;
    session: PlannedEx[];
  }> {
    const p = await this.activeProgramme();
    const readiness = await this.readiness(day);
    if (!p)
      return { programme: null, dayName: null, readiness, placeId: placeId ?? null, session: [] };
    const view = await this.programmeView(p);
    const pd = view.body.days[view.nextDay];
    const place = placeId ?? view.body.placeId ?? (await this.defaultPlace())?.id ?? null;
    const avail = await this.available(place);
    const all = new Map((await this.allExercises()).map((e) => [e.slug, e]));
    const exs = (pd?.exercises ?? []).filter((e) => {
      const ex = all.get(e.slug);
      return ex && this.canDo(ex.equipment, avail);
    });
    const slugs = exs.map((e) => e.slug);
    const hist = await this.recentSets(slugs, day);
    const goal = view.goal;
    const session = buildSession({
      goal,
      exercises: exs,
      deload: view.deload,
      readiness: readiness.level,
      info: (slug) => {
        const ex = all.get(slug)!;
        const mine = hist.filter((h) => h.s.slug === slug);
        const lastDay = mine[0]?.day;
        const last = mine
          .filter((h) => h.day === lastDay)
          .reverse()
          .map((h) => ({ reps: h.s.actualReps ?? 0, kg: h.s.actualKg, rpe: h.s.rpe }));
        const base = restFor({ goal, compound: ex.compound });
        const l = learnedRest(
          mine
            .slice(0, 30)
            .map((h) => ({ plannedRestS: h.s.plannedRestS, actualRestS: h.s.actualRestS })),
          base,
        );
        return {
          compound: ex.compound,
          weights: this.weightsFor(ex.equipment, avail),
          last,
          learnedS: l?.restS ?? null,
          timed: SEED.get(slug)?.timed ?? false,
        };
      },
    });
    return {
      programme: view,
      dayName: pd?.name ?? null,
      readiness,
      placeId: place,
      session: session.map((s) => {
        const ex = all.get(s.slug)!;
        return {
          ...s,
          name: ex.name,
          timed: SEED.get(s.slug)?.timed ?? false,
          compound: ex.compound,
          cues: ex.cues,
          animation: ex.animation,
          muscles: ex.muscles,
          day: pd?.name ?? "",
        };
      }),
    };
  }

  private async workoutsOn(day: string) {
    const uid = await this.uid();
    return this.db
      .select()
      .from(workouts)
      .where(and(eq(workouts.userId, uid), eq(workouts.day, day)))
      .orderBy(asc(workouts.id));
  }

  /** The open workout today (started, not finished), or the last one today. */
  async current(day: string): Promise<WorkoutRow | null> {
    const ws = await this.workoutsOn(day);
    return ws.filter((w) => !w.endedAt).at(-1) ?? ws.at(-1) ?? null;
  }

  async workoutView(w: WorkoutRow) {
    const ss = await this.db
      .select()
      .from(sets)
      .where(eq(sets.workoutId, w.id))
      .orderBy(asc(sets.doneAt), asc(sets.id));
    const planned = w.planned as PlannedEx[];
    const done = ss.map(setView);
    return {
      id: w.id,
      day: w.day,
      karmaId: w.karmaId,
      programmeId: w.programmeId,
      placeId: w.placeId,
      planned,
      startedAt: iso(w.startedAt),
      endedAt: iso(w.endedAt),
      feel: w.feel,
      note: w.note,
      sets: done,
      next: nextOf(planned, done),
      rest: restOf(done.at(-1), w.endedAt == null),
    };
  }

  /** What /api/gym/today shows: the gym karma, the workout (if begun) or the plan, readiness. */
  async today(day?: string) {
    const d = day ?? (await this.ctx.store.today());
    const k = await this.gymKarma(d);
    const w = await this.current(d);
    const p = await this.plan(d, w?.placeId);
    const place = p.placeId != null ? await this.place(p.placeId).catch(() => null) : null;
    return {
      day: d,
      karma: k,
      scheduled: !!k,
      programme: p.programme
        ? {
            id: p.programme.id,
            name: p.programme.body.name,
            goal: p.programme.goal,
            week: p.programme.week,
            deload: p.programme.deload,
            askInjuries: p.programme.body.askInjuries,
          }
        : null,
      dayName: w ? ((w.planned as PlannedEx[])[0]?.day ?? p.dayName) : p.dayName,
      place: place ? { id: place.id, name: place.name } : null,
      readiness: p.readiness,
      session: w ? (w.planned as PlannedEx[]) : p.session,
      workout: w ? await this.workoutView(w) : null,
    };
  }

  /** Starts today's workout (or returns the open one), linked to the gym karma. */
  async start(o: { day?: string; karmaId?: number; placeId?: number } = {}) {
    const d = o.day ?? (await this.ctx.store.today());
    const open = (await this.workoutsOn(d)).filter((w) => !w.endedAt).at(-1);
    if (open) {
      if (!open.startedAt)
        await this.db
          .update(workouts)
          .set({ startedAt: this.now() })
          .where(eq(workouts.id, open.id));
      return this.workoutView({ ...open, startedAt: open.startedAt ?? this.now() });
    }
    const k = o.karmaId ?? (await this.gymKarma(d))?.id ?? null;
    const p = await this.plan(d, o.placeId);
    const [w] = await this.db
      .insert(workouts)
      .values({
        userId: await this.uid(),
        day: d,
        karmaId: k,
        programmeId: p.programme?.id ?? null,
        placeId: p.placeId,
        planned: p.session,
        startedAt: this.now(),
        createdAt: this.now(),
      })
      .returning();
    return this.workoutView(w!);
  }

  private async ownWorkout(id: number) {
    const [w] = await this.db
      .select()
      .from(workouts)
      .where(and(eq(workouts.id, id), eq(workouts.userId, await this.uid())));
    if (!w) throw new NotFoundError(`no workout ${id}`);
    return w;
  }

  /**
   * Logs a set: planned vs actual; the rest before it is saved on the set
   * before (from the timer, or the clock less the set's own time); the rest
   * after it is decided (goal, lift, this set's RPE, readiness, learnt rest)
   * and sent to the phone with the next set.
   */
  async logSet(input: SetInput) {
    const i = SetInput.parse(input);
    const ex = await this.resolve(i.exercise);
    let w: WorkoutRow;
    if (i.workoutId != null) {
      w = await this.ownWorkout(i.workoutId);
    } else {
      const v = await this.start();
      w = await this.ownWorkout(v.id);
    }
    if (w.endedAt) throw new Error("that workout is finished");
    const before = await this.db
      .select()
      .from(sets)
      .where(eq(sets.workoutId, w.id))
      .orderBy(asc(sets.doneAt), asc(sets.id));
    const planned = w.planned as PlannedEx[];
    const pe = planned.find((p) => p.slug === ex.slug);
    const idx = i.idx ?? before.filter((s) => s.slug === ex.slug).length;
    const ps: PlannedSet | undefined = pe?.sets[idx];
    const now = this.now();
    const prev = before.at(-1);
    if (prev) {
      let rest = i.restBeforeS ?? null;
      if (rest == null) {
        const setTime =
          i.seconds ?? (i.reps ?? ps?.reps ?? 8) * (tempoSeconds(pe?.tempo ?? ex.tempo) ?? 3);
        const gap = Math.round((now.getTime() - prev.doneAt.getTime()) / 1000 - setTime);
        rest = gap > 0 && gap < 900 ? gap : null;
      }
      if (rest != null)
        await this.db.update(sets).set({ actualRestS: rest }).where(eq(sets.id, prev.id));
    }
    const view = await this.programmeForWorkout(w);
    const goal: GymGoal = view?.goal ?? "general";
    const readiness = await this.readiness(w.day);
    const reps = i.reps ?? null;
    const rpe = i.rpe ?? null;
    // the rest after this set
    const doneAfter = [
      ...before.map((s) => ({ slug: s.slug, idx: s.idx })),
      { slug: ex.slug, idx },
    ];
    const nxt = nextOf(planned, doneAfter);
    const sameGroup = pe?.group != null && nxt != null && nxt.group === pe.group;
    const inGroupNotLast = sameGroup && nxt!.slug !== ex.slug && nxt!.idx === idx;
    const learnt = await this.learnt(ex.slug, goal, ex.compound);
    let restS = inGroupNotLast
      ? 15
      : restFor({
          goal,
          compound: ex.compound,
          rpe,
          readiness: readiness.level,
          learnedS: learnt?.restS ?? null,
          betweenExercises: nxt != null && nxt.slug !== ex.slug && !sameGroup,
        });
    if (nxt == null) restS = 0;
    const [row] = await this.db
      .insert(sets)
      .values({
        workoutId: w.id,
        slug: ex.slug,
        idx,
        plannedReps: i.plannedReps ?? ps?.reps ?? null,
        actualReps: reps,
        plannedKg: i.plannedKg ?? ps?.kg ?? null,
        actualKg: i.kg ?? null,
        seconds: i.seconds ?? null,
        rpe,
        plannedRestS: i.plannedRestS ?? restS,
        doneAt: now,
      })
      .returning();
    let next = nxt;
    let why: string | null = null;
    if (next && next.slug === ex.slug && reps != null) {
      const a = adjustNext(
        next.set,
        { plannedReps: row!.plannedReps, actualReps: reps, rpe },
        this.weightsFor(ex.equipment, await this.available(w.placeId)),
      );
      next = { ...next, set: a.set };
      why = a.why;
    }
    const set = setView(row!);
    const rest = restOf(set, true);
    if (rest)
      this.ctx.toPhone("rest", { ...rest, next, why, workoutId: w.id }, Math.max(60, restS + 60));
    return { set, rest, next, why, learnt: learnt ? learnedRestNote(ex.name, learnt) : null };
  }

  private async programmeForWorkout(w: WorkoutRow) {
    if (w.programmeId == null) return null;
    const [p] = await this.db.select().from(programmes).where(eq(programmes.id, w.programmeId));
    return p ? this.programmeView(p) : null;
  }

  /** Rest learnt for an exercise from its last 30 sets, or null. */
  async learnt(slug: string, goal: GymGoal, compound: boolean) {
    const uid = await this.uid();
    const rows = await this.db
      .select({ plannedRestS: sets.plannedRestS, actualRestS: sets.actualRestS })
      .from(sets)
      .innerJoin(workouts, eq(sets.workoutId, workouts.id))
      .where(and(eq(workouts.userId, uid), eq(sets.slug, slug)))
      .orderBy(desc(sets.id))
      .limit(30);
    return learnedRest(rows, restFor({ goal, compound }));
  }

  /** +15, −15 or skip on the rest after a set (each kept with its time). */
  async adjustRest(setId: number, kind: "+15" | "-15" | "skip") {
    const uid = await this.uid();
    const [r] = await this.db
      .select({ s: sets, w: workouts })
      .from(sets)
      .innerJoin(workouts, eq(sets.workoutId, workouts.id))
      .where(and(eq(sets.id, setId), eq(workouts.userId, uid)));
    if (!r) throw new NotFoundError(`no set ${setId}`);
    const adj = [...(r.s.adjustments as unknown[]), { kind, at: this.now().toISOString() }];
    const [row] = await this.db
      .update(sets)
      .set({ adjustments: adj })
      .where(eq(sets.id, setId))
      .returning();
    const set = setView(row!);
    const rest = restOf(set, true);
    const wv = await this.workoutView(r.w);
    this.ctx.toPhone(
      "rest",
      {
        ...(rest ?? { endsAt: this.now().toISOString(), restS: 0 }),
        next: wv.next,
        workoutId: r.w.id,
        setId,
      },
      600,
    );
    return { set, rest, next: wv.next };
  }

  /** Ends the workout and completes the gym karma with the feedback. */
  async finish(input: z.input<typeof FinishInput> = {}) {
    const f = FinishInput.parse(input);
    const w =
      f.workoutId != null
        ? await this.ownWorkout(f.workoutId)
        : await this.current(await this.ctx.store.today());
    if (!w) throw new Error("no workout today to finish");
    const [row] = await this.db
      .update(workouts)
      .set({
        endedAt: w.endedAt ?? this.now(),
        startedAt: w.startedAt ?? this.now(),
        feel: f.feel ?? w.feel,
        note: f.note ?? w.note,
      })
      .where(eq(workouts.id, w.id))
      .returning();
    const view = await this.workoutView(row!);
    const karmaId = row!.karmaId ?? (await this.gymKarma(row!.day))?.id ?? null;
    let completed = false;
    if (karmaId != null) {
      const rpes = view.sets.map((s) => s.rpe).filter((x): x is number => x != null);
      const avg = rpes.length ? rpes.reduce((a, b) => a + b, 0) / rpes.length : null;
      const effort = avg == null ? undefined : Math.max(1, Math.min(5, Math.round(avg - 4)));
      const summary = `${view.sets.length} sets, ${Math.round(volumeOf(view.sets))} kg moved`;
      try {
        await this.ctx.store.complete(karmaId, {
          ...(effort ? { effort } : {}),
          ...(f.feel ? { mood: f.feel } : {}),
          note: [summary, f.note].filter(Boolean).join(". ").slice(0, 4000),
        });
        if (row!.karmaId == null)
          await this.db.update(workouts).set({ karmaId }).where(eq(workouts.id, w.id));
        completed = true;
      } catch (e) {
        this.ctx.log(`gym: couldn't complete karma ${karmaId}: ${String(e)}`);
      }
    }
    this.ctx.toPhone("rest", { endsAt: null, done: true, workoutId: w.id }, 60);
    return { workout: { ...view, karmaId }, completed };
  }

  // ---------- history and analysis ----------

  async workout(id: number) {
    return this.workoutView(await this.ownWorkout(id));
  }

  async history(o: { q?: string; sort?: string; limit?: number } = {}) {
    const uid = await this.uid();
    const ws = await this.db
      .select()
      .from(workouts)
      .where(eq(workouts.userId, uid))
      .orderBy(desc(workouts.day), desc(workouts.id))
      .limit(500);
    const ss = ws.length
      ? await this.db
          .select()
          .from(sets)
          .where(
            inArray(
              sets.workoutId,
              ws.map((w) => w.id),
            ),
          )
      : [];
    const names = new Map((await this.allExercises()).map((e) => [e.slug, e.name]));
    const list = ws.map((w) => {
      const mine = ss.filter((s) => s.workoutId === w.id).map(setView);
      const slugs = [...new Set(mine.map((s) => s.slug))];
      const top = mine
        .filter((s) => s.kg && s.reps)
        .sort((a, b) => e1rm(b.kg!, b.reps!) - e1rm(a.kg!, a.reps!))[0];
      return {
        id: w.id,
        day: w.day,
        name: (w.planned as PlannedEx[])[0]?.day || "Workout",
        exercises: slugs.map((s) => names.get(s) ?? s),
        sets: mine.length,
        volumeKg: Math.round(volumeOf(mine)),
        top: top ? { name: names.get(top.slug) ?? top.slug, kg: top.kg, reps: top.reps } : null,
        minutes:
          w.startedAt && w.endedAt
            ? Math.round((w.endedAt.getTime() - w.startedAt.getTime()) / 60000)
            : null,
        feel: w.feel,
        note: w.note,
        finished: !!w.endedAt,
        createdAt: w.createdAt.toISOString(),
      };
    });
    const hit = list.filter((w) => matches([w.name, w.note, w.day, ...w.exercises], o.q));
    const keys: Record<
      string,
      [(w: (typeof list)[number]) => string | number | null, "asc" | "desc"]
    > = {
      newest: [(w) => `${w.day}\u0000${String(w.id).padStart(9, "0")}`, "desc"],
      oldest: [(w) => `${w.day}\u0000${String(w.id).padStart(9, "0")}`, "asc"],
      name: [(w) => w.name, "asc"],
      "name-desc": [(w) => w.name, "desc"],
      volume: [(w) => w.volumeKg, "desc"],
      feel: [(w) => w.feel, "desc"],
    };
    const [key, dir] = keys[o.sort ?? "newest"] ?? keys.newest!;
    return sortBy(hit, key, dir).slice(0, o.limit ?? 200);
  }

  private async allSets(sinceDay?: string) {
    const uid = await this.uid();
    const conds = [eq(workouts.userId, uid)];
    if (sinceDay) conds.push(gte(workouts.day, sinceDay));
    return this.db
      .select({ s: sets, day: workouts.day, wid: workouts.id })
      .from(sets)
      .innerJoin(workouts, eq(sets.workoutId, workouts.id))
      .where(and(...conds))
      .orderBy(asc(workouts.day), asc(sets.doneAt), asc(sets.id));
  }

  /** Charts: volume per week, and top sets (e1RM) per exercise over time. */
  async stats(weeks = 12) {
    const today = await this.ctx.store.today();
    const since = new Date(Date.parse(today) - weeks * 7 * 86_400_000).toISOString().slice(0, 10);
    const rows = await this.allSets(since);
    const names = new Map((await this.allExercises()).map((e) => [e.slug, e.name]));
    const volume = weeklyVolume(
      rows.map((r) => ({ day: r.day, kg: r.s.actualKg, reps: r.s.actualReps })),
    );
    const top = new Map<string, Map<string, { kg: number; reps: number; e1rm: number }>>();
    for (const r of rows) {
      if (!r.s.actualKg || !r.s.actualReps) continue;
      const m = top.get(r.s.slug) ?? new Map();
      const v = e1rm(r.s.actualKg, r.s.actualReps);
      const cur = m.get(r.day);
      if (!cur || v > cur.e1rm) m.set(r.day, { kg: r.s.actualKg, reps: r.s.actualReps, e1rm: v });
      top.set(r.s.slug, m);
    }
    const tops = [...top.entries()]
      .map(([slug, m]) => ({
        slug,
        name: names.get(slug) ?? slug,
        points: [...m.entries()].map(([day, v]) => ({ day, ...v })),
      }))
      .sort(
        (a, b) =>
          b.points.length - a.points.length ||
          Math.max(...b.points.map((p) => p.e1rm)) - Math.max(...a.points.map((p) => p.e1rm)) ||
          a.name.localeCompare(b.name),
      );
    return { weeks, volume, tops };
  }

  /** How rest affects the next set, exercises always rested longer, fatigue, rest learnt, bad-sleep days. */
  async analysis() {
    const rows = await this.allSets();
    const names = new Map((await this.allExercises()).map((e) => [e.slug, e]));
    const logged = (r: (typeof rows)[number]): LoggedSet => ({
      slug: r.s.slug,
      idx: r.s.idx,
      plannedReps: r.s.plannedReps,
      actualReps: r.s.actualReps,
      kg: r.s.actualKg,
      rpe: r.s.rpe,
      plannedRestS: r.s.plannedRestS,
      actualRestS: r.s.actualRestS,
    });
    const byWorkout = new Map<number, LoggedSet[]>();
    for (const r of rows) byWorkout.set(r.wid, [...(byWorkout.get(r.wid) ?? []), logged(r)]);
    const effects = [...byWorkout.values()].map(restEffect);
    const sum = (k: "short" | "normal") => {
      const n = effects.reduce((s, e) => s + e[k].n, 0);
      const lost = effects.reduce((s, e) => s + e[k].repsLost * e[k].n, 0);
      return { n, repsLost: n ? Math.round((lost / n) * 10) / 10 : 0 };
    };
    const fat = [...byWorkout.values()].map(sessionFatigue).filter((x) => x != null);
    const avgDrop = fat.length
      ? Math.round((fat.reduce((s, f) => s + f.drop, 0) / fat.length) * 100) / 100
      : null;
    const longer = restsLonger(rows.map(logged)).map((x) => ({
      ...x,
      name: names.get(x.slug)?.name ?? x.slug,
    }));
    const p = await this.activeProgramme();
    const goal = (p?.goal ?? "general") as GymGoal;
    const learnt: { slug: string; name: string; restS: number; note: string }[] = [];
    for (const slug of new Set(rows.map((r) => r.s.slug))) {
      const ex = names.get(slug);
      if (!ex) continue;
      const l = await this.learnt(slug, goal, ex.compound);
      if (l)
        learnt.push({ slug, name: ex.name, restS: l.restS, note: learnedRestNote(ex.name, l) });
    }
    // rest on bad-sleep days: workouts on days with under 6 h of sleep
    const uid = await this.uid();
    const sleeps = await this.db
      .select({ at: metrics.at, value: metrics.value })
      .from(metrics)
      .where(and(eq(metrics.userId, uid), eq(metrics.kind, "sleep")));
    const tz = (await this.ctx.store.user()).timezone;
    const sleepByDay = new Map<string, number>();
    for (const s of sleeps)
      sleepByDay.set(
        new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(s.at),
        s.value > 24 ? s.value / 60 : s.value,
      );
    const dayOf = new Map(rows.map((r) => [r.wid, r.day]));
    const restDiff = (ls: LoggedSet[]) => {
      const d = ls
        .filter((s) => s.plannedRestS != null && s.actualRestS != null)
        .map((s) => s.actualRestS! - s.plannedRestS!);
      return d;
    };
    const bad: number[] = [];
    const good: number[] = [];
    for (const [wid, ls] of byWorkout) {
      const sl = sleepByDay.get(dayOf.get(wid)!);
      if (sl == null) continue;
      (sl < 6 ? bad : good).push(...restDiff(ls));
    }
    const mean = (xs: number[]) =>
      xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
    return {
      sets: rows.length,
      workouts: byWorkout.size,
      restEffect: { short: sum("short"), normal: sum("normal") },
      restsLonger: longer,
      fatigue: { sessions: fat.length, avgDrop },
      learnt,
      badSleep: { extraRestS: mean(bad), otherExtraRestS: mean(good), sets: bad.length },
    };
  }

  /** A few lines for the planner and Saṃvāda. */
  async context(day: string): Promise<string | null> {
    const p = await this.activeProgramme();
    const k = await this.gymKarma(day);
    const uid = await this.uid();
    const [last] = await this.db
      .select({ day: workouts.day })
      .from(workouts)
      .where(and(eq(workouts.userId, uid), sql`${workouts.endedAt} is not null`))
      .orderBy(desc(workouts.day))
      .limit(1);
    const injuries = await this.injuries();
    const lines: string[] = [];
    if (!p) {
      lines.push(
        "No training programme yet (the user can build one on the Vyāyāma page or ask you).",
      );
    } else {
      const plan = await this.plan(day);
      const v = plan.programme!;
      lines.push(
        `Programme “${v.body.name}” (${v.goal}), ${v.body.daysPerWeek} days a week, about ${v.body.minutes} min; week ${v.week}${v.deload ? " (deload: lighter)" : ""}.`,
      );
      lines.push(
        `Next session: ${plan.dayName}: ${plan.session.map((s) => `${s.name} ${s.sets.length}×${s.sets[0]?.reps ?? `${s.sets[0]?.seconds}s`}${s.sets[0]?.kg ? ` @${s.sets[0].kg}kg` : ""}`).join(", ")}.`,
      );
      lines.push(
        `To schedule it, add a karma in area "body" titled "Gym: ${plan.dayName}" (${v.body.minutes} min); the workout links to it and completes it when finished.`,
      );
      if (plan.readiness.level === "low")
        lines.push("Readiness is low today (sleep or energy): keep it lighter or move it.");
    }
    lines.push(k ? `Today has a gym karma: “${k.title}” (${k.status}).` : "No gym karma today.");
    if (last) lines.push(`Last workout: ${last.day}.`);
    if (injuries.length) lines.push(`Known injuries/pain: ${injuries.join("; ")}.`);
    lines.push("Workout advice stays general and conservative; ask about injuries before pushing.");
    return lines.join("\n");
  }
}

export class NotFoundError extends Error {}

/** kg × reps over sets. */
function volumeOf(ss: { kg: number | null; reps: number | null }[]) {
  return ss.reduce((s, x) => s + (x.kg ?? 0) * (x.reps ?? 0), 0);
}

export interface NextSet {
  slug: string;
  name: string;
  idx: number;
  of: number;
  group: string | null;
  set: PlannedSet;
}

/**
 * The planned sets in the order they are done: straight exercises set after
 * set; a superset or circuit round by round (A1, A2, A1, A2…).
 */
export function order(planned: PlannedEx[]): NextSet[] {
  const out: NextSet[] = [];
  let i = 0;
  while (i < planned.length) {
    const e = planned[i]!;
    if (e.group) {
      const grp: PlannedEx[] = [];
      while (i < planned.length && planned[i]!.group === e.group) grp.push(planned[i++]!);
      const rounds = Math.max(...grp.map((g) => g.sets.length));
      for (let r = 0; r < rounds; r++)
        for (const g of grp)
          if (g.sets[r])
            out.push({
              slug: g.slug,
              name: g.name,
              idx: r,
              of: g.sets.length,
              group: g.group,
              set: g.sets[r]!,
            });
    } else {
      for (const [r, s] of e.sets.entries())
        out.push({ slug: e.slug, name: e.name, idx: r, of: e.sets.length, group: null, set: s });
      i++;
    }
  }
  return out;
}

/** The first planned set not yet done. */
export function nextOf(
  planned: PlannedEx[],
  done: { slug: string; idx: number }[],
): NextSet | null {
  const have = new Set(done.map((d) => `${d.slug}#${d.idx}`));
  return order(planned).find((o) => !have.has(`${o.slug}#${o.idx}`)) ?? null;
}

/** The rest running after a set: when it ends, with +15/−15 applied; skip ends it then. */
export function restOf(
  s: SetView | undefined,
  live: boolean,
): { setId: number; restS: number; startedAt: string; endsAt: string } | null {
  if (!s || !live || s.plannedRestS == null || s.plannedRestS <= 0) return null;
  let restS = s.plannedRestS;
  let endsAt = Date.parse(s.doneAt) + restS * 1000;
  for (const a of s.adjustments) {
    if (a.kind === "+15") endsAt += 15_000;
    else if (a.kind === "-15") endsAt -= 15_000;
    else if (a.kind === "skip") endsAt = Math.min(endsAt, Date.parse(a.at));
  }
  restS = Math.round((endsAt - Date.parse(s.doneAt)) / 1000);
  return { setId: s.id, restS, startedAt: s.doneAt, endsAt: new Date(endsAt).toISOString() };
}
