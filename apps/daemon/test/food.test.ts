/** Anna (food) against the sarathi_test_style database with a fake model. Made-up person and meals. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { food } from "../src/features/food.js";
import { harness, PNG, systemOf, testUrl } from "./helpers-style.js";

const url = testUrl();
const d = describe.skipIf(!url);

const h = harness((job, req) => {
  if (systemOf(req).includes("food log"))
    return job === "vision"
      ? {
          text: "veg thali: 2 roti, dal, rice, sabzi",
          kcal: 640,
          proteinG: 19.4,
          confidence: "medium",
        }
      : { text: "quinoa bowl", kcal: 420, proteinG: 15 };
  return {};
});

d("food", () => {
  beforeAll(() => h.setup(url!), 180_000);
  afterAll(() => h.close());
  beforeEach(() => h.reset());

  it("works out targets only once the body's numbers are known, and says it isn't medical advice", async () => {
    const t0 = (await h.req("GET", "/api/food/targets")).json;
    expect(t0.target).toBeNull();
    expect(t0.missing).toEqual(["sex", "age", "heightCm", "weightKg"]);
    const t = (
      await h.req("POST", "/api/food/body", {
        sex: "male",
        age: 28,
        heightCm: 175,
        weightKg: 80,
        activity: "light",
        goal: "lose",
        diet: "veg",
      })
    ).json;
    expect(t.target).toMatchObject({ proteinG: 130, bmr: 1759 });
    expect(t.note).toMatch(/not medical advice/);
    // the weight is a metric now, so a newer one wins
    expect((await h.req("POST", "/api/food/body", { weightKg: 78 })).json.body.weightKg).toBe(78);
  });

  it("logs meals by words (estimated), by photo (to confirm) and corrects them", async () => {
    await h.req("POST", "/api/food/body", {
      sex: "female",
      age: 30,
      heightCm: 160,
      weightKg: 58,
      diet: "egg",
    });
    const a = (
      await h.req("POST", "/api/food/meals", { text: "3 roti, dal and curd", slot: "lunch" })
    ).json;
    expect(a).toMatchObject({ kcal: 550, proteinG: 23, confirmed: false, source: "typed" });
    const b = (await h.req("POST", "/api/food/meals", { text: "quinoa bowl" })).json;
    expect(b).toMatchObject({ kcal: 420, proteinG: 15, slot: "breakfast" }); // 09:00 → breakfast, model estimate
    const c = (await h.req("POST", "/api/food/meals", { dataUrl: PNG, slot: "dinner" })).json;
    expect(c).toMatchObject({
      text: "veg thali: 2 roti, dal, rice, sabzi",
      kcal: 640,
      proteinG: 19.4,
      source: "photo",
      confirmed: false,
    });
    expect(c.photoUrl).toMatch(/\/api\/style\/photos\/\d+\/file/);
    const fixed = (await h.req("PATCH", `/api/food/meals/${c.id}`, { kcal: 700 })).json;
    expect(fixed).toMatchObject({ kcal: 700, confirmed: true });
    const exact = (
      await h.req("POST", "/api/food/meals", { text: "protein shake", kcal: 120, proteinG: 24 })
    ).json;
    expect(exact.confirmed).toBe(true);

    const day = (await h.req("GET", "/api/food/day")).json;
    expect(day.totals).toEqual({ kcal: 550 + 420 + 700 + 120, proteinG: 81.4, count: 4 });
    expect(day.left.proteinG).toBe(Math.round((day.target.proteinG - 81.4) * 10) / 10);
    expect(day.suggestions.every((s: { diet: string }) => s.diet !== "nonveg")).toBe(true);

    // search (words in any order) and sort
    expect((await h.req("GET", "/api/food/meals?q=CURD%20roti")).json).toHaveLength(1);
    expect((await h.req("GET", "/api/food/meals?q=pizza")).json).toHaveLength(0);
    expect((await h.req("GET", "/api/food/meals?sort=protein")).json[0].text).toBe("protein shake");
    expect((await h.req("GET", "/api/food/meals?sort=name")).json[0].text).toBe(
      "3 roti, dal and curd",
    );
    expect((await h.req("GET", "/api/food/meals?sort=name-desc")).json[0].text).toMatch(
      /^veg thali/,
    );
    expect((await h.req("GET", "/api/food/history?days=7")).json).toEqual([
      { day: "2026-11-30", kcal: 1790, proteinG: 81.4, count: 4 },
    ]);
  });

  it("logs a meal from Saṃvāda and tells the planner the day so far", async () => {
    const act = food.actions!.find((a) => a.type === "log_meal")!;
    const parsed = act.schema.safeParse({
      type: "log_meal",
      text: "2 eggs and a banana",
      slot: "breakfast",
    });
    expect(parsed.success).toBe(true);
    expect(await act.run(h.ctx(), parsed.data)).toEqual({
      text: "2 eggs and a banana",
      kcal: 250,
      proteinG: 13,
    });
    const ctx = await food.context!(h.ctx(), "2026-11-30");
    expect(ctx).toMatch(/Food target unknown: ask for sex, age/);
    expect(ctx).toMatch(/2 eggs and a banana = 250 kcal, 13 g protein/);
    expect(ctx).toMatch(/mess\/tiffin friendly/);
  });
});
