import { describe, expect, it } from "vitest";
import {
  bmr,
  dayTotals,
  estimateFromText,
  futureBody,
  NOT_MEDICAL,
  slotAt,
  suggestMeals,
  targets,
} from "../src/index.js";

const body = { sex: "male" as const, age: 28, heightCm: 175, weightKg: 80 };

describe("targets", () => {
  it("uses Mifflin–St Jeor", () => {
    expect(bmr(body)).toBeCloseTo(10 * 80 + 6.25 * 175 - 5 * 28 + 5);
    expect(bmr({ ...body, sex: "female" })).toBeCloseTo(10 * 80 + 6.25 * 175 - 5 * 28 - 161);
  });
  it("loses at a modest deficit with enough protein", () => {
    const t = targets({ ...body, activity: "light", goal: "lose" });
    expect(t.maintenance).toBe(Math.round(1758.75 * 1.375));
    expect(t.kcal).toBe(
      Math.round((t.maintenance - Math.min(500, t.maintenance * 0.15)) / 10) * 10,
    );
    expect(t.proteinG).toBe(130);
    expect(t.note).toBe(NOT_MEDICAL);
  });
  it("never goes below resting energy or the floor", () => {
    const t = targets({
      sex: "female",
      age: 60,
      heightCm: 150,
      weightKg: 45,
      activity: "sedentary",
      goal: "lose",
    });
    expect(t.kcal).toBeGreaterThanOrEqual(1200);
    expect(t.kcal).toBeGreaterThanOrEqual(t.bmr - 10);
  });
  it("bases protein on a healthy weight when BMI is high", () => {
    const t = targets({ ...body, weightKg: 120, goal: "lose" });
    expect(t.proteinG).toBe(Math.round((25 * 1.75 * 1.75 * 1.6) / 5) * 5);
  });
  it("gains slowly", () => {
    const keep = targets({ ...body, goal: "keep" });
    const gain = targets({ ...body, goal: "gain" });
    expect(gain.kcal - keep.kcal).toBeLessThanOrEqual(300);
    expect(keep.proteinG).toBe(95);
  });
});

describe("meals", () => {
  it("estimates from words", () => {
    expect(estimateFromText("3 roti, dal and rice")).toEqual({
      kcal: 650,
      proteinG: 21,
      items: ["3 roti", "rice", "dal"],
    });
    expect(estimateFromText("4 eggs")).toMatchObject({ kcal: 300, proteinG: 24 });
    expect(estimateFromText("something unknown")).toBeNull();
  });
  it("adds up a day", () => {
    expect(
      dayTotals([
        { kcal: 300, proteinG: 12.5 },
        { kcal: null, proteinG: 8 },
      ]),
    ).toEqual({ kcal: 300, proteinG: 20.5, count: 2 });
  });
  it("suggests protein-dense meals in the diet", () => {
    const veg = suggestMeals({ proteinLeftG: 40, kcalLeft: 600, diet: "veg" });
    expect(veg.every((d) => d.diet === "veg")).toBe(true);
    expect(veg.length).toBe(4);
    const nonveg = suggestMeals({
      proteinLeftG: 40,
      kcalLeft: 600,
      diet: "nonveg",
      slot: "dinner",
    });
    expect(nonveg[0]!.name).toMatch(/Fish|Chicken/);
  });
  it("knows the slot", () => {
    expect(slotAt("08:10")).toBe("breakfast");
    expect(slotAt("13:00")).toBe("lunch");
    expect(slotAt("21:00")).toBe("dinner");
  });
});

describe("future body", () => {
  it("loses at a safe pace, never past the goal", () => {
    expect(futureBody({ weightKg: 80, goalKg: 72, weeks: 8 })).toMatchObject({
      weightKg: 76,
      changeKg: -4,
      perWeekKg: 0.5,
    });
    expect(futureBody({ weightKg: 80, goalKg: 72, weeks: 52 }).weightKg).toBe(72);
    expect(futureBody({ weightKg: 50, goalKg: 45, weeks: 4 }).perWeekKg).toBe(0.38);
  });
  it("gains slowly and keeps when there's no goal", () => {
    expect(futureBody({ weightKg: 60, goalKg: 66, weeks: 16 }).changeKg).toBe(4);
    expect(futureBody({ weightKg: 70, weeks: 16 }).changeKg).toBe(0);
  });
});
