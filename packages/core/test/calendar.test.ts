import { describe, expect, it } from "vitest";
import {
  changeOf,
  clashes,
  consentUrl,
  eventLine,
  eventRow,
  karmaEvent,
  karmaToWrite,
  localParts,
  mainKarma,
  sameAsKarma,
  zonedTime,
} from "../src/calendar.js";

const TZ = "Asia/Kolkata";
const k = (id: number, at: string | null, punya = 10, status = "pending", minutes = 30) => ({
  id,
  day: "2026-12-04",
  title: `Karma ${id}`,
  at,
  minutes,
  punya,
  status,
});

describe("time zones", () => {
  it("turns a local time into a moment and back", () => {
    const t = zonedTime("2026-12-04", "18:00", TZ);
    expect(t.toISOString()).toBe("2026-12-04T12:30:00.000Z");
    expect(localParts(t, TZ)).toEqual({ day: "2026-12-04", at: "18:00" });
  });
  it("handles a DST zone", () => {
    expect(zonedTime("2026-07-01", "09:00", "Europe/London").toISOString()).toBe(
      "2026-07-01T08:00:00.000Z",
    );
  });
});

describe("events", () => {
  it("reads a timed event, an all-day event and a cancelled one", () => {
    const r = eventRow(
      {
        id: "a",
        etag: '"1"',
        summary: "Standup",
        start: { dateTime: "2026-12-04T10:00:00+05:30" },
        end: { dateTime: "2026-12-04T10:30:00+05:30" },
        attendees: [{ email: "me@example.com", self: true, responseStatus: "accepted" }],
      },
      TZ,
    );
    expect(r).toMatchObject({
      title: "Standup",
      allDay: false,
      status: "confirmed",
      karmaId: null,
    });
    expect(eventLine(r, TZ)).toBe("10:00–10:30 Standup");
    const all = eventRow(
      { id: "b", summary: "Holiday", start: { date: "2026-12-04" }, end: { date: "2026-12-05" } },
      TZ,
    );
    expect(all.allDay).toBe(true);
    expect(eventLine(all, TZ)).toBe("all day: Holiday");
    expect(eventRow({ id: "c", status: "cancelled" }, TZ).status).toBe("cancelled");
  });

  it("writes karma as events and knows when they already match", () => {
    const e = karmaEvent(k(7, "07:00", 20, "pending", 45), TZ);
    expect(e.start?.dateTime).toBe("2026-12-04T01:30:00.000Z");
    expect(e.end?.dateTime).toBe("2026-12-04T02:15:00.000Z");
    expect(e.extendedProperties?.private?.sarathiKarma).toBe("7");
    const row = eventRow({ id: "x", ...e }, TZ);
    expect(row.karmaId).toBe(7);
    expect(sameAsKarma(row, k(7, "07:00", 20, "pending", 45), TZ)).toBe(true);
    expect(sameAsKarma(row, k(7, "08:00", 20, "pending", 45), TZ)).toBe(false);
    const untimed = karmaEvent(k(8, null), TZ);
    expect(untimed.start).toEqual({ date: "2026-12-04" });
    expect(untimed.end).toEqual({ date: "2026-12-05" });
    expect(karmaEvent(k(9, "07:00", 10, "done"), TZ).summary).toBe("✓ Karma 9");
  });

  it("picks which karma go to the calendar", () => {
    const list = [k(1, "07:00", 10), k(2, null, 40), k(3, "18:00", 20), k(4, "09:00", 90, "moved")];
    expect(karmaToWrite(list, "all").map((x) => x.id)).toEqual([1, 2, 3]);
    expect(karmaToWrite(list, "timed").map((x) => x.id)).toEqual([1, 3]);
    expect(karmaToWrite(list, "main").map((x) => x.id)).toEqual([2]);
    expect(karmaToWrite(list, "off")).toEqual([]);
    expect(mainKarma([])).toBeNull();
  });

  it("sees a move, a new day and a delete coming back from Google", () => {
    const base = eventRow({ id: "x", ...karmaEvent(k(1, "07:00"), TZ) }, TZ);
    expect(changeOf(base, k(1, "07:00"), TZ)).toEqual({ kind: "none" });
    const moved = { ...base, start: zonedTime("2026-12-04", "09:30", TZ) };
    expect(changeOf(moved, k(1, "07:00"), TZ)).toEqual({
      kind: "moved",
      day: "2026-12-04",
      at: "09:30",
    });
    const nextDay = { ...base, start: zonedTime("2026-12-05", "07:00", TZ) };
    expect(changeOf(nextDay, k(1, "07:00"), TZ)).toMatchObject({ day: "2026-12-05" });
    expect(changeOf({ ...base, status: "cancelled" }, k(1, "07:00"), TZ)).toEqual({
      kind: "deleted",
    });
  });

  it("finds clashes with busy events only, from a time on", () => {
    const ev = (s: string, e: string, data: Record<string, unknown> = {}) => ({
      title: "Meeting",
      start: zonedTime("2026-12-04", s, TZ),
      end: zonedTime("2026-12-04", e, TZ),
      allDay: false,
      status: "confirmed" as const,
      data,
    });
    const list = [k(1, "07:00"), k(2, "10:15"), k(3, "18:00"), k(4, null)];
    expect(clashes(list, [ev("10:00", "11:00")], "2026-12-04", TZ).map((c) => c.karma.id)).toEqual([
      2,
    ]);
    expect(clashes(list, [ev("10:00", "11:00", { free: true })], "2026-12-04", TZ)).toEqual([]);
    expect(
      clashes(list, [ev("06:50", "07:10"), ev("17:00", "18:30")], "2026-12-04", TZ, "12:00").map(
        (c) => c.karma.id,
      ),
    ).toEqual([3]);
  });

  it("builds the PKCE consent URL", () => {
    const u = new URL(
      consentUrl({
        clientId: "abc.apps.example",
        redirectUri: "http://127.0.0.1:5555/",
        scopes: ["s1", "s2"],
        state: "st",
        challenge: "ch",
      }),
    );
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("scope")).toBe("s1 s2");
    expect(u.searchParams.get("access_type")).toBe("offline");
  });
});
