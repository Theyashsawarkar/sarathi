import { describe, expect, it } from "vitest";
import {
  adjustNext,
  buildSession,
  clock,
  deloadSets,
  e1rm,
  isDeload,
  type LoggedSet,
  learnedRest,
  learnedRestNote,
  nextLoad,
  readinessOf,
  repRange,
  restEffect,
  restFor,
  restsLonger,
  sessionFatigue,
  snapKg,
  stepUp,
  tempoSeconds,
  weeklyVolume,
  weekOf,
} from "../src/index.js";

describe("rest", () => {
  it("comes from the goal: strength 2–3 min, muscle 60–90 s, endurance 30–45 s", () => {
    expect(restFor({ goal: "strength", compound: true })).toBe(180);
    expect(restFor({ goal: "strength", compound: false })).toBe(120);
    expect(restFor({ goal: "muscle", compound: true })).toBe(90);
    expect(restFor({ goal: "muscle", compound: false })).toBe(60);
    expect(restFor({ goal: "endurance", compound: true })).toBe(45);
    expect(restFor({ goal: "endurance", compound: false })).toBe(30);
  });
  it("grows after a hard set and on a tired day, shrinks after an easy one", () => {
    expect(restFor({ goal: "muscle", compound: true, rpe: 9.5 })).toBe(120);
    expect(restFor({ goal: "muscle", compound: false, rpe: 6 })).toBe(45);
    expect(restFor({ goal: "muscle", compound: true, readiness: "low" })).toBe(105);
    expect(restFor({ goal: "muscle", compound: true, betweenExercises: true })).toBe(120);
  });
  it("uses the learnt rest as the base", () => {
    expect(restFor({ goal: "strength", compound: true, learnedS: 150 })).toBe(150);
  });
  it("reads readiness from sleep and energy", () => {
    expect(readinessOf({ sleepH: 5 })).toBe("low");
    expect(readinessOf({ energy: 2, sleepH: 8 })).toBe("low");
    expect(readinessOf({ sleepH: 8, energy: 4 })).toBe("good");
    expect(readinessOf({ sleepH: 7 })).toBe("normal");
    expect(readinessOf({})).toBe("normal");
  });
});

describe("progression", () => {
  const dumbbells = { minKg: 2.5, maxKg: 30, stepKg: 2.5 };
  it("adds the smallest step when every set hits the top at RPE ≤ 8", () => {
    const p = nextLoad({
      range: [8, 12],
      last: [
        { reps: 12, kg: 20, rpe: 7 },
        { reps: 12, kg: 20, rpe: 7.5 },
        { reps: 12, kg: 20, rpe: 8 },
      ],
      weights: dumbbells,
    });
    expect(p).toMatchObject({ kg: 22.5, reps: 8, change: "up" });
  });
  it("holds the weight when the last set was too hard", () => {
    const p = nextLoad({
      range: [8, 12],
      last: [
        { reps: 12, kg: 20, rpe: 8 },
        { reps: 12, kg: 20, rpe: 9 },
      ],
      weights: dumbbells,
    });
    expect(p.change).toBe("same");
    expect(p.kg).toBe(20);
  });
  it("aims one rep higher inside the range", () => {
    const p = nextLoad({
      range: [8, 12],
      last: [
        { reps: 10, kg: 20, rpe: 8 },
        { reps: 9, kg: 20, rpe: 9 },
      ],
    });
    expect(p).toMatchObject({ kg: 20, reps: 10, change: "same" });
  });
  it("drops a step after two grinding sets short of the range", () => {
    const p = nextLoad({
      range: [8, 12],
      last: [
        { reps: 6, kg: 60, rpe: 10 },
        { reps: 5, kg: 60, rpe: 10 },
      ],
      weights: { minKg: 20, maxKg: 120, stepKg: 2.5 },
    });
    expect(p).toMatchObject({ kg: 57.5, change: "down" });
  });
  it("stays at the top of what the place has", () => {
    const p = nextLoad({
      range: [8, 12],
      last: [{ reps: 12, kg: 30, rpe: 7 }],
      weights: dumbbells,
    });
    expect(p).toMatchObject({ kg: 30, change: "same" });
  });
  it("snaps weights to the place's range and step", () => {
    expect(snapKg(21, dumbbells)).toBe(20);
    expect(snapKg(40, dumbbells)).toBe(30);
    expect(snapKg(1, dumbbells)).toBe(2.5);
    expect(stepUp(20, { minKg: 5, maxKg: 100, stepKg: 5 })).toBe(25);
  });
  it("adjusts the next set inside a session", () => {
    const next = { reps: 10, kg: 40, rpe: 8, restS: 90 };
    const w = { minKg: 5, maxKg: 100, stepKg: 5 };
    expect(adjustNext(next, { plannedReps: 10, actualReps: 7, rpe: 9.5 }, w).set.kg).toBe(35);
    expect(adjustNext(next, { plannedReps: 10, actualReps: 10, rpe: 6 }, w).set.kg).toBe(45);
    expect(adjustNext(next, { plannedReps: 10, actualReps: 9, rpe: 8 }, w).why).toBeNull();
  });
});

describe("deload", () => {
  it("comes every N weeks", () => {
    expect(isDeload(4, 4)).toBe(true);
    expect(isDeload(3, 4)).toBe(false);
    expect(isDeload(8, 4)).toBe(true);
    expect(isDeload(4, null)).toBe(false);
  });
  it("cuts sets and weight, caps RPE", () => {
    const d = deloadSets(
      Array.from({ length: 4 }, () => ({ reps: 5, kg: 100, rpe: 8.5, restS: 180 })),
      { minKg: 20, maxKg: 200, stepKg: 2.5 },
    );
    expect(d.length).toBe(3);
    expect(d[0]).toMatchObject({ kg: 90, rpe: 7 });
  });
});

const set = (o: Partial<LoggedSet>): LoggedSet => ({
  slug: "back-squat",
  idx: 0,
  plannedReps: 5,
  actualReps: 5,
  kg: 100,
  rpe: 8,
  plannedRestS: 120,
  actualRestS: 120,
  ...o,
});

describe("learnt rest and analysis", () => {
  it("learns that squat rest should be 2:30", () => {
    const log = [150, 150, 155, 150, 120].map((a) => ({ plannedRestS: 120, actualRestS: a }));
    const l = learnedRest(log, 120)!;
    expect(l).toMatchObject({ restS: 150, diffS: 30, share: 0.8, n: 5 });
    expect(learnedRestNote("Back squat", l)).toBe(
      "You add 30 s on 80% of Back squat sets, so its rest is now 2:30.",
    );
  });
  it("learns nothing from too little or mixed rest", () => {
    expect(learnedRest([{ plannedRestS: 90, actualRestS: 150 }], 90)).toBeNull();
    const mixed = [150, 90, 90, 150, 90].map((a) => ({ plannedRestS: 90, actualRestS: a }));
    expect(learnedRest(mixed, 90)).toBeNull();
  });
  it("counts reps lost after a short rest", () => {
    const r = restEffect([
      set({ idx: 0, actualReps: 8, plannedRestS: 90, actualRestS: 45 }),
      set({ idx: 1, actualReps: 5, plannedRestS: 90, actualRestS: 95 }),
      set({ idx: 2, actualReps: 5, plannedRestS: 90, actualRestS: 90 }),
      set({ idx: 3, actualReps: 4 }),
    ]);
    expect(r.short).toEqual({ n: 1, repsLost: 3 });
    expect(r.normal).toEqual({ n: 2, repsLost: 0.5 });
  });
  it("finds exercises always rested longer", () => {
    const sets = [
      ...[160, 170, 150, 120].map((a) => set({ actualRestS: a })),
      ...[60, 60, 65, 60].map((a) => set({ slug: "curl", plannedRestS: 60, actualRestS: a })),
    ];
    const r = restsLonger(sets);
    expect(r.map((x) => x.slug)).toEqual(["back-squat"]);
    expect(r[0]!.share).toBe(0.75);
  });
  it("measures fatigue across a session", () => {
    const f = sessionFatigue([
      set({ plannedReps: 10, actualReps: 10 }),
      set({ plannedReps: 10, actualReps: 10 }),
      set({ plannedReps: 10, actualReps: 9 }),
      set({ plannedReps: 10, actualReps: 8 }),
      set({ plannedReps: 10, actualReps: 8 }),
      set({ plannedReps: 10, actualReps: 7 }),
    ])!;
    expect(f).toEqual({ early: 1, late: 0.75, drop: 0.25 });
    expect(sessionFatigue([])).toBeNull();
  });
});

describe("helpers", () => {
  it("formats, parses and sums", () => {
    expect(clock(150)).toBe("2:30");
    expect(repRange("8-12")).toEqual([8, 12]);
    expect(repRange(5)).toEqual([5, 5]);
    expect(repRange("12–8")).toEqual([8, 12]);
    expect(repRange("lots")).toBeNull();
    expect(tempoSeconds("3-1-1-0")).toBe(5);
    expect(e1rm(100, 5)).toBe(113.3);
    expect(weekOf("2026-11-29")).toBe("2026-11-23");
    expect(
      weeklyVolume([
        { day: "2026-11-24", kg: 50, reps: 10 },
        { day: "2026-11-25", kg: 50, reps: 10 },
        { day: "2026-11-30", kg: null, reps: 10 },
      ]),
    ).toEqual([
      { week: "2026-11-23", kg: 1000, sets: 2 },
      { week: "2026-11-30", kg: 0, sets: 1 },
    ]);
  });
});

describe("buildSession", () => {
  const info = (slug: string) => ({
    compound: slug === "back-squat",
    weights:
      slug === "back-squat"
        ? { minKg: 20, maxKg: 120, stepKg: 2.5 }
        : { minKg: 2.5, maxKg: 30, stepKg: 2.5 },
    last:
      slug === "back-squat"
        ? [
            { reps: 8, kg: 60, rpe: 7 },
            { reps: 8, kg: 60, rpe: 8 },
          ]
        : [],
    learnedS: null,
    timed: slug === "plank",
  });
  it("progresses, rests by goal, and supersets", () => {
    const s = buildSession({
      goal: "muscle",
      deload: false,
      readiness: "normal",
      info,
      exercises: [
        { slug: "back-squat", sets: 3, reps: "6-8", kg: 40 },
        { slug: "curl", sets: 3, reps: "10-12", kg: 9, group: "A" },
        { slug: "pushdown", sets: 3, reps: "10-12", kg: 11, group: "A" },
        { slug: "plank", sets: 2, seconds: 40 },
      ],
    });
    expect(s[0]!.sets[0]).toMatchObject({ reps: 6, kg: 62.5, restS: 90 });
    expect(s[0]!.why).toContain("62.5 kg");
    expect(s[1]!.sets[0]).toMatchObject({ kg: 10, restS: 15 });
    expect(s[2]!.sets[0]!.restS).toBe(75);
    expect(s[1]!.group).toBe("A");
    expect(s[3]!.sets[0]).toMatchObject({ reps: null, seconds: 40 });
  });
  it("lightens a deload week", () => {
    const s = buildSession({
      goal: "strength",
      deload: true,
      readiness: "normal",
      info,
      exercises: [{ slug: "back-squat", sets: 5, reps: 5, kg: 100 }],
    });
    expect(s[0]!.sets.length).toBe(3);
    expect(s[0]!.why).toContain("Deload");
  });
});
