import { describe, expect, it } from "vitest";
import {
  bestHours,
  HOUSES,
  houseScores,
  mergeHouses,
  northChart,
  rate,
  scoreFrom,
  sleepScore,
  trendOf,
} from "../src/index.js";

describe("kuṇḍalī scores", () => {
  it("has twelve houses in order", () => {
    expect(HOUSES.map((h) => h.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });
  it("rates and weighs parts, leaving unknown out", () => {
    expect(rate({ done: 3, planned: 4 })).toBe(0.75);
    expect(rate({ done: 0, planned: 0 })).toBeNull();
    expect(scoreFrom([null])).toBeNull();
    expect(
      scoreFrom([{ label: "a", value: 1, weight: 1 }, { label: "b", value: 0, weight: 3 }, null]),
    ).toBe(25);
  });
  it("scores sleep with 7–9 h as best", () => {
    expect(sleepScore(8)).toBe(1);
    expect(sleepScore(5.5)).toBeCloseTo(0.5);
    expect(sleepScore(null)).toBeNull();
  });
  it("measures the houses the data covers and leaves the rest null", () => {
    const s = houseScores({
      areas: { career: { done: 8, planned: 10 }, body: { done: 2, planned: 4 } },
      mood: 4,
      sleepHours: 8,
      lateScreenMinutes: 0,
      tapas: 21,
    });
    expect(s[10]).toBe(80);
    expect(s[12]).toBe(100);
    expect(s[7]).toBeNull();
    expect(s[9]).toBeNull();
    expect(s[1]).toBeGreaterThan(50);
  });
  it("merges data with the model and trends against the last version", () => {
    const h = mergeHouses(
      { areas: { career: { done: 10, planned: 10 } } },
      [
        {
          house: 10,
          score: 60,
          facts: ["shipped two tools"],
          placements: [{ text: "discipline", kind: "strong" }],
        },
        { house: 7, score: 140, placements: [{ text: "x", kind: "odd" as never }] },
      ],
      [
        { house: 10, score: 70 },
        { house: 7, score: 100 },
      ],
    );
    const ten = h.find((x) => x.house === 10)!;
    expect(ten).toMatchObject({ score: 90, scoredBy: "both", trend: "up", delta: 20 });
    expect(ten.placements).toEqual([{ text: "discipline", kind: "strong" }]);
    const seven = h.find((x) => x.house === 7)!;
    expect(seven).toMatchObject({ score: 100, scoredBy: "model", trend: "flat" });
    expect(seven.placements[0]!.kind).toBe("pattern");
    expect(h.find((x) => x.house === 9)).toMatchObject({ score: 50, trend: "new" });
  });
  it("trends with a dead zone", () => {
    expect(trendOf(52, 50)).toBe("flat");
    expect(trendOf(40, 50)).toBe("down");
    expect(trendOf(40, null)).toBe("new");
  });
  it("finds the best hours", () => {
    const rows = [
      ...Array.from({ length: 4 }, () => ({ at: "07:00", status: "done" })),
      { at: "21:00", status: "done" },
      { at: "21:30", status: "skipped" },
      { at: "21:45", status: "skipped" },
      { at: "10:00", status: "pending" },
      { at: null, status: "done" },
    ];
    expect(bestHours(rows).map((b) => [b.hour, b.rate])).toEqual([
      [7, 1],
      [21, 1 / 3],
    ]);
  });
});

describe("the North Indian chart", () => {
  const c = northChart(400);
  it("puts house 1 at the top centre and runs counter-clockwise", () => {
    expect(c[0]!.centre).toEqual([200, 100]);
    expect(c[0]!.kite).toBe(true);
    expect(c[3]!.centre).toEqual([100, 200]); // house 4: left
    expect(c[6]!.centre).toEqual([200, 300]); // house 7: bottom
    expect(c[9]!.centre).toEqual([300, 200]); // house 10: right
    expect(c[1]!.centre[0]).toBeLessThan(200); // house 2: top-left
    expect(c[11]!.centre[0]).toBeGreaterThan(200); // house 12: top-right
  });
  it("tiles the square (areas add up)", () => {
    const area = (p: [number, number][]) =>
      Math.abs(
        p.reduce(
          (s, [x, y], i) => s + x * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * y,
          0,
        ),
      ) / 2;
    expect(c.reduce((s, x) => s + area(x.points), 0)).toBeCloseTo(400 * 400);
  });
});
