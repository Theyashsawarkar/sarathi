import { describe, expect, it } from "vitest";
import {
  addDays,
  allowance,
  daysInMonth,
  levelOf,
  matches,
  needed,
  predictability,
  punyaFor,
  rupees,
  sortBy,
  tapas,
} from "../src/index.js";

describe("puṇya and levels", () => {
  it("scales puṇya with time, capped", () => {
    expect(punyaFor(5)).toBe(10);
    expect(punyaFor(30)).toBe(20);
    expect(punyaFor(600)).toBe(60);
  });
  it("starts at Arjuna-viṣāda and moves on", () => {
    expect(levelOf(0)).toMatchObject({ adhyaya: 1, name: "Arjuna-viṣāda", into: 0, needed: 300 });
    expect(levelOf(300)).toMatchObject({ adhyaya: 2, into: 0 });
    expect(levelOf(350)).toMatchObject({ adhyaya: 2, into: 50, needed: needed(2) });
  });
  it("stops at Mokṣa-sannyāsa", () => {
    expect(levelOf(1e9)).toMatchObject({ adhyaya: 18, name: "Mokṣa-sannyāsa" });
  });
});

describe("tapas", () => {
  const d = (day: string, planned: number, done: number) => ({ day, planned, done });
  it("counts kept days back from yesterday when today isn't kept yet", () => {
    const days = [
      d("2026-11-27", 5, 5),
      d("2026-11-28", 5, 3),
      d("2026-11-29", 4, 4),
      d("2026-11-30", 4, 0),
    ];
    expect(tapas(days, "2026-11-30")).toBe(3);
  });
  it("counts today once it is kept", () => {
    expect(tapas([d("2026-11-29", 2, 2), d("2026-11-30", 2, 2)], "2026-11-30")).toBe(2);
  });
  it("breaks on a missed day", () => {
    expect(tapas([d("2026-11-27", 5, 5), d("2026-11-29", 5, 5)], "2026-11-30")).toBe(1);
  });
  it("adds days across months", () => {
    expect(addDays("2026-11-30", 1)).toBe("2026-12-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("money", () => {
  it("knows month lengths", () => {
    expect(daysInMonth("2028-02")).toBe(29);
    expect(daysInMonth("2026-11")).toBe(30);
  });
  it("spreads what's left over the days left", () => {
    // ₹26,000 flex, ₹17,674 spent before the 19th → ₹8,326 over 12 days
    const a = allowance({
      today: "2026-11-19",
      flexBudget: 2_600_000,
      spentBeforeToday: 1_767_400,
      spentToday: 56_600,
    });
    expect(a.allowance).toBe(Math.floor(832_600 / 12));
    expect(a.left).toBe(a.allowance - 56_600);
  });
  it("says when the money runs out at this pace", () => {
    const a = allowance({
      today: "2026-11-10",
      flexBudget: 1_000_000,
      spentBeforeToday: 600_000,
      spentToday: 0,
    });
    expect(a.runsOutOn).toBe("2026-11-16");
    const b = allowance({
      today: "2026-11-10",
      flexBudget: 1_000_000,
      spentBeforeToday: 100_000,
      spentToday: 0,
    });
    expect(b.runsOutOn).toBeNull();
  });
  it("formats rupees", () => {
    expect(rupees(123_456_00)).toBe("₹1,23,456");
    expect(rupees(-5000)).toBe("−₹50");
  });
});

describe("predictability", () => {
  it("is the share done as planned", () => {
    expect(predictability([])).toBeNull();
    expect(
      predictability([
        { status: "done" },
        { status: "skipped" },
        { status: "done" },
        { status: "moved" },
      ]),
    ).toBe(50);
  });
});

describe("search and sort", () => {
  it("matches every word, any order, any case, without diacritics", () => {
    expect(matches(["Kurukṣetra", "today"], "TODAY kuruksetra")).toBe(true);
    expect(matches(["Kurukṣetra"], "kuru gym")).toBe(false);
    expect(matches(["x"], "  ")).toBe(true);
  });
  it("sorts stably with id as the tie-break", () => {
    const xs = [
      { id: 3, n: "b" },
      { id: 1, n: "B" },
      { id: 2, n: "a" },
    ];
    expect(sortBy(xs, (x) => x.n).map((x) => x.id)).toEqual([2, 1, 3]);
    expect(sortBy(xs, (x) => x.n, "desc").map((x) => x.id)).toEqual([1, 3, 2]);
  });
});
