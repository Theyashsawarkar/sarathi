import { describe, expect, it } from "vitest";
import {
  bookTalkDue,
  checkDue,
  daysBetween,
  freshnessOf,
  hoursPerProject,
  levelFromEvidence,
  nextQuiz,
  pagesByDay,
  projectName,
  quizDue,
  readingPace,
} from "../src/index.js";

describe("freshness", () => {
  it("is fresh within three months, fading after, outdated when the world moved", () => {
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(freshnessOf("2026-10-01", "2026-11-30")).toBe("fresh");
    expect(freshnessOf("2026-06-01", "2026-11-30")).toBe("fading");
    expect(freshnessOf(null, "2026-11-30")).toBe("fading");
    expect(freshnessOf("2026-11-29", "2026-11-30", true)).toBe("outdated");
  });
});

describe("level from evidence", () => {
  it("grows with hours and spread, and a confirmed level is the floor", () => {
    expect(levelFromEvidence([])).toBe(0);
    const few = levelFromEvidence([{ kind: "agent", at: "2026-11-01", hours: 2 }]);
    const many = levelFromEvidence(
      Array.from({ length: 60 }, (_, i) => ({
        kind: "agent",
        at: `2026-0${1 + (i % 9)}-${String(1 + (i % 28)).padStart(2, "0")}`,
        hours: 3,
      })),
    );
    expect(few).toBeLessThan(2);
    expect(many).toBeGreaterThan(4);
    expect(levelFromEvidence([{ kind: "chat", at: "2026-11-01", level: 3 }])).toBe(3);
  });
});

describe("refresh quiz spacing", () => {
  it("starts tomorrow, spaces out on right answers, resets on a wrong one", () => {
    expect(nextQuiz([], "2026-11-30")).toBe("2026-12-01");
    expect(nextQuiz([{ at: "2026-11-30", correct: true }], "2026-11-30")).toBe("2026-12-03");
    expect(
      nextQuiz(
        [
          { at: "2026-11-01", correct: true },
          { at: "2026-11-04", correct: true },
          { at: "2026-11-11", correct: true },
        ],
        "2026-11-11",
      ),
    ).toBe("2026-11-25");
    expect(
      nextQuiz(
        [
          { at: "2026-11-01", correct: true },
          { at: "2026-11-04", correct: false },
        ],
        "2026-11-04",
      ),
    ).toBe("2026-11-05");
  });
  it("picks fading skills whose date has come", () => {
    const s = [
      { name: "Rust", freshness: "fading", nextQuizAt: "2026-11-29", level: 3 },
      { name: "Go", freshness: "fresh", nextQuizAt: null, level: 3 },
      { name: "React", freshness: "outdated", nextQuizAt: null, level: 2 },
      { name: "Elm", freshness: "fading", nextQuizAt: "2026-12-10", level: 2 },
      { name: "Cobol", freshness: "fading", nextQuizAt: null, level: 0.5 },
    ];
    expect(quizDue(s, "2026-11-30").map((x) => x.name)).toEqual(["React", "Rust"]);
  });
  it("checks versions at most weekly", () => {
    expect(checkDue(null, "2026-11-30")).toBe(true);
    expect(checkDue("2026-11-27", "2026-11-30")).toBe(false);
    expect(checkDue("2026-11-23", "2026-11-30")).toBe(true);
  });
});

describe("hours per project", () => {
  const t = (hm: string) => new Date(`2026-11-30T${hm}:00+05:30`);
  it("joins messages into stretches and counts a lone one a little", () => {
    const r = hoursPerProject([
      { at: t("09:00"), project: "/home/someone/alpha" },
      { at: t("09:20"), project: "/home/someone/alpha" },
      { at: t("10:00"), project: "/home/someone/alpha" },
      { at: t("15:00"), project: "/home/someone/alpha" },
      { at: t("11:00"), project: null },
    ]);
    expect(r[0]).toEqual({ project: "/home/someone/alpha", hours: 0.5, messages: 4 });
    expect(r[1]).toEqual({ project: "unknown", hours: 0.08, messages: 1 });
    expect(projectName("/home/someone/alpha/")).toBe("alpha");
  });
});

describe("reading", () => {
  it("counts forward pages per day per book and the pace", () => {
    const per = pagesByDay([
      { book: "a", day: "2026-11-28", page: 10 },
      { book: "a", day: "2026-11-29", page: 40 },
      { book: "a", day: "2026-11-30", page: 30 }, // went back: not counted
      { book: "b", day: "2026-11-29", page: 5 },
      { book: "b", day: "2026-11-30", page: 25 },
    ]);
    expect(per).toEqual({ "2026-11-29": 30, "2026-11-30": 20 });
    expect(readingPace(per, "2026-11-30", 5)).toBe(10);
  });
  it("asks for a book talk every fifth of a book and at the end", () => {
    expect(bookTalkDue(0.25, null, false)).toBe(true);
    expect(bookTalkDue(0.3, 0.2, false)).toBe(false);
    expect(bookTalkDue(1, 0.9, true)).toBe(true);
    expect(bookTalkDue(1, 1, true)).toBe(false);
  });
});
