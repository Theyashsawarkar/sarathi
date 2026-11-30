import { describe, expect, it } from "vitest";
import { tapas, tapasDetail } from "../src/punya.js";
import {
  activeLifeMode,
  badDay,
  bedMinutes,
  bedTime,
  burnout,
  chanceDone,
  crisisSigns,
  isoWeek,
  missOf,
  newlyUnlocked,
  observing,
  planLoad,
  predictabilityTrend,
  questsOf,
  recoveryQuest,
  scorePrediction,
  statScores,
  titles,
  weekStart,
  whyAllowed,
} from "../src/rhythm.js";

describe("weeks", () => {
  it("names ISO weeks", () => {
    expect(isoWeek("2026-11-30")).toBe("2026-W49");
    expect(isoWeek("2026-01-01")).toBe("2026-W01");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(weekStart("2026-12-06")).toBe("2026-11-30");
  });
});

describe("predictions", () => {
  const hist = (title: string, area: string, statuses: string[], from = 1) =>
    statuses.map((status, i) => ({
      day: `2026-11-${String(from + i).padStart(2, "0")}`,
      title,
      area,
      at: "07:00",
      status,
    }));
  const gym = { title: "Gym 45 min", area: "body", at: "07:00", minutes: 45, day: "2026-11-30" };

  it("learns from the same karma's history", () => {
    const good = chanceDone(
      gym,
      hist("Gym 45 min", "body", ["done", "done", "done", "done", "done"]),
    );
    const bad = chanceDone(
      gym,
      hist("Gym 45 min", "body", ["skipped", "pending", "skipped", "done", "skipped"]),
    );
    expect(good.p).toBeGreaterThan(0.75);
    expect(bad.p).toBeLessThan(0.45);
    expect(good.why[0]).toContain("done 5 of last 5");
  });

  it("lowers the odds of an early karma after a late night", () => {
    const h = hist("Gym 45 min", "body", ["done", "done", "skipped", "done"]);
    const normal = chanceDone(gym, h, { bedtimeBefore: bedMinutes("23:00") });
    const late = chanceDone(gym, h, { bedtimeBefore: bedMinutes("01:30"), energy: 2 });
    expect(late.p).toBeLessThan(normal.p);
    expect(late.why).toContain("early, after a late night");
  });

  it("knows nothing yet and guesses kindly", () => {
    expect(chanceDone(gym, []).p).toBeCloseTo(0.67, 1);
  });

  it("scores predictions and finds the big misses", () => {
    expect(scorePrediction("karma", { p: 0.8 }, { done: true })).toBe(0.96);
    expect(scorePrediction("karma", { p: 0.8 }, { done: false })).toBe(0.36);
    expect(scorePrediction("mood", { value: 4 }, { value: 2 })).toBe(0.5);
    expect(scorePrediction("bedtime", { value: 300 }, { value: 390 })).toBe(0.5);
    expect(scorePrediction("screen", { value: 120 }, {})).toBeNull();
    expect(missOf("karma", { p: 0.7 }, { done: false, status: "pending" }, "Read")).toContain(
      "Read",
    );
    expect(missOf("karma", { p: 0.7 }, { done: false, status: "skipped" }, "Read")).toBeNull();
    expect(missOf("bedtime", { value: 300 }, { value: 420 })).toContain("Bed at 01:00");
    expect(missOf("mood", { value: 4 }, { value: 3 })).toBeNull();
  });

  it("turns bedtimes into minutes and back", () => {
    expect(bedMinutes("23:30")).toBe(330);
    expect(bedMinutes("01:15")).toBe(435);
    expect(bedTime(435)).toBe("01:15");
  });

  it("averages scores per week", () => {
    expect(
      predictabilityTrend([
        { day: "2026-11-30", score: 0.5 },
        { day: "2026-12-01", score: 1 },
        { day: "2026-11-23", score: 0.4 },
        { day: "2026-11-24", score: null },
      ]),
    ).toEqual([
      { week: "2026-W48", score: 40, n: 1 },
      { week: "2026-W49", score: 75, n: 2 },
    ]);
  });
});

describe("load", () => {
  it("guards against burnout only when all three fall together", () => {
    const d = (sleep: number, mood: number, lateScreen: number) => ({
      day: "",
      sleep,
      mood,
      lateScreen,
    });
    const fine = [
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(7.4, 4, 10),
      d(7.2, 4, 0),
      d(7.5, 4, 0),
    ];
    expect(burnout(fine).overload).toBe(false);
    const bad = [
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(7.5, 4, 0),
      d(5.5, 2, 90),
      d(5, 3, 60),
      d(5.5, 2, 20),
    ];
    const r = burnout(bad);
    expect(r.overload).toBe(true);
    expect(r.signs.length).toBe(3);
    expect(burnout(bad.map((x) => ({ ...x, lateScreen: 0 }))).strained).toBe(true);
  });

  it("observes for the first 14 days", () => {
    expect(observing("2026-11-30", "2026-11-30")).toEqual({ on: true, day: 1, left: 14 });
    expect(observing("2026-11-30", "2026-12-13").on).toBe(true);
    expect(observing("2026-11-30", "2026-12-14").on).toBe(false);
  });

  it("ends a life mode after its last day", () => {
    expect(activeLifeMode({ mode: "travel", until: "2026-12-03" }, "2026-12-03").mode).toBe(
      "travel",
    );
    expect(activeLifeMode({ mode: "travel", until: "2026-12-03" }, "2026-12-04").mode).toBe(
      "normal",
    );
    expect(activeLifeMode(null, "2026-12-04").mode).toBe("normal");
  });

  it("makes the plan lighter, never harder", () => {
    const base = {
      observe: false,
      mode: "normal" as const,
      weekCompletion: 0.8,
      overload: false,
      badDay: false,
    };
    expect(planLoad(base)).toMatchObject({ load: "full", maxKarma: 9, voice: null });
    expect(planLoad({ ...base, weekCompletion: 0.5 })).toMatchObject({
      load: "light",
      maxKarma: 5,
    });
    expect(planLoad({ ...base, overload: true })).toMatchObject({ maxKarma: 4, voice: "sakha" });
    expect(planLoad({ ...base, mode: "sick" })).toMatchObject({ load: "minimal", maxKarma: 3 });
    expect(planLoad({ ...base, badDay: true }).reasons[0]).toContain("recovery");
  });

  it("knows a bad day and offers one kind recovery quest", () => {
    expect(badDay({ planned: 5, done: 1 })).toBe(true);
    expect(badDay({ planned: 5, done: 4 }, 2)).toBe(true);
    expect(badDay({ planned: 5, done: 4 }, 4)).toBe(false);
    expect(recoveryQuest("2026-11-30", "body").area).not.toBe("body");
  });
});

describe("why and safety", () => {
  const now = new Date("2026-11-30T15:00:00Z");
  it("asks at most once a day, never right after a bad moment", () => {
    expect(whyAllowed({ now, askedToday: 0, badMoments: [] }).ok).toBe(true);
    expect(whyAllowed({ now, askedToday: 1, badMoments: [] }).ok).toBe(false);
    expect(
      whyAllowed({ now, askedToday: 0, badMoments: [new Date("2026-11-30T13:30:00Z")] }).ok,
    ).toBe(false);
    expect(
      whyAllowed({ now, askedToday: 0, badMoments: [new Date("2026-11-30T10:00:00Z")] }).ok,
    ).toBe(true);
    expect(whyAllowed({ now, askedToday: 0, badMoments: [], overload: true }).ok).toBe(false);
  });
  it("sees signs of crisis, and not ordinary tiredness", () => {
    expect(crisisSigns("honestly I want to die")).toBe(true);
    expect(crisisSigns("I can't go on like this")).toBe(true);
    expect(crisisSigns("thinking about suicide")).toBe(true);
    expect(crisisSigns("tired, skipped the gym, the deadline is killing me")).toBe(false);
    expect(crisisSigns("I'm dying to try that new cafe")).toBe(false);
  });
});

describe("tapas with rest days", () => {
  const d = (day: string, planned: number, done: number) => ({ day, planned, done });
  const days = [
    d("2026-11-24", 4, 4),
    d("2026-11-25", 4, 4),
    d("2026-11-26", 4, 0),
    d("2026-11-27", 4, 4),
    d("2026-11-28", 4, 4),
    d("2026-11-29", 4, 4),
  ];
  it("one miss doesn't break the streak", () => {
    expect(tapas(days, "2026-11-30")).toBe(3);
    expect(tapasDetail(days, "2026-11-30", { restEvery: 7 })).toEqual({
      days: 5,
      rest: ["2026-11-26"],
    });
  });
  it("a missed yesterday is a rest day, not the end", () => {
    const y = [d("2026-11-27", 4, 4), d("2026-11-28", 4, 4), d("2026-11-29", 4, 0)];
    expect(tapas(y, "2026-11-30")).toBe(0);
    expect(tapas(y, "2026-11-30", { restEvery: 7 })).toBe(2);
  });
  it("two misses close together still break it", () => {
    const two = [...days, d("2026-11-23", 4, 4), d("2026-11-22", 4, 0), d("2026-11-21", 4, 4)];
    expect(tapas(two, "2026-11-30", { restEvery: 7 })).toBe(6);
  });
});

describe("the System layer", () => {
  it("scores stats from feedback and data, not ticks alone", () => {
    const karma = Array.from({ length: 10 }, () => ({
      area: "body",
      status: "done",
      effort: 4,
      mood: 4,
    }));
    const ticked = statScores({ karma });
    const lived = statScores({ karma, sleepHours: 7.8, steps: 9000, workouts: 12 });
    const bala = (s: ReturnType<typeof statScores>) => s.find((x) => x.key === "bala")!;
    expect(bala(lived).value).toBeGreaterThan(bala(ticked).value);
    expect(bala(lived).basis).toContain("workouts");
    expect(statScores({ karma: [] }).every((s) => s.value === 0)).toBe(true);
  });

  it("sorts quests", () => {
    const q = (
      id: number,
      punya: number,
      extra: Partial<{ goalId: number | null; kind: string; detail: string | null }> = {},
    ) => ({
      id,
      title: `Q${id}`,
      status: "pending",
      punya,
      minutes: 15,
      goalId: null,
      kind: "karma",
      detail: null,
      ...extra,
    });
    const r = questsOf([
      q(1, 10, { kind: "nitya" }),
      q(2, 40, { goalId: 3 }),
      q(3, 10),
      q(4, 5, { detail: "Recovery quest: be kind" }),
    ]);
    expect(r.main?.id).toBe(2);
    expect(r.side.map((x) => x.id)).toEqual([3]);
    expect(r.recovery.map((x) => x.id)).toEqual([4]);
  });

  it("gives titles and unlocks rewards", () => {
    expect(titles(1, [], 0)).toEqual(["Padāti"]);
    expect(titles(9, [{ key: "bala", value: 75, basis: [] }], 8)).toEqual([
      "Atirathī",
      "Tapasvī",
      "Balavān",
    ]);
    const rewards = [
      { id: "a", adhyaya: 2, text: "New running shoes" },
      { id: "b", adhyaya: 5, text: "A weekend trip" },
      { id: "c", adhyaya: 1, text: "Old", unlockedAt: "2026-11-01" },
    ];
    expect(newlyUnlocked(rewards, 3).map((r) => r.id)).toEqual(["a"]);
  });
});
