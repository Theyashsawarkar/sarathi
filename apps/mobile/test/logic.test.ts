import { describe, expect, it } from "vitest";
import {
  applyTap,
  clientId,
  type Karma,
  nextKarma,
  parseWidgetActions,
  rupees,
  type Today,
  until,
  widgetData,
} from "../src/core/logic";

const k = (
  id: number,
  at: string | null,
  status: Karma["status"] = "pending",
  punya = 10,
): Karma => ({
  id,
  day: "2026-11-19",
  area: "body",
  title: `Karma ${id}`,
  detail: null,
  at,
  minutes: 15,
  punya,
  kind: "karma",
  status,
  doneAt: null,
  goalId: null,
});

const today = (karma: Karma[]): Today => ({
  day: "2026-11-19",
  addressAs: "Test",
  karma,
  next: nextKarma(karma, "09:00"),
  punyaToday: 0,
  punyaTotal: 100,
  level: { adhyaya: 1, name: "Arjuna-viṣāda", into: 100, needed: 300 },
  tapas: 2,
  money: { allowance: 42000, spent: 12000, left: 30000 },
  verse: null,
  reviewOpen: true,
});

describe("today on the phone", () => {
  it("finds the next karma from now", () => {
    const list = [k(1, "07:00"), k(2, "10:00"), k(3, null)];
    expect(nextKarma(list, "09:00")?.id).toBe(2);
    expect(nextKarma(list, "23:00")?.id).toBe(3);
    expect(nextKarma([k(1, "07:00", "done")], "09:00")).toBeNull();
  });

  it("applies a tap at once and undoes it", () => {
    const t = today([k(1, "10:00"), k(2, "11:00")]);
    const done = applyTap(t, 1, "done", "09:00");
    expect(done.karma[0]!.status).toBe("done");
    expect(done.punyaToday).toBe(10);
    expect(done.punyaTotal).toBe(110);
    expect(done.next?.id).toBe(2);
    const again = applyTap(done, 1, "done", "09:00");
    expect(again).toBe(done);
    const back = applyTap(done, 1, "reopen", "09:00");
    expect(back.punyaToday).toBe(0);
    expect(applyTap(t, 2, "skip", "09:00").karma[1]!.status).toBe("skipped");
    expect(applyTap(t, 99, "done", "09:00")).toBe(t);
  });

  it("makes widget data with the one after next", () => {
    const w = widgetData(
      today([k(1, "10:00"), k(2, "11:00"), k(3, "08:00", "done")]),
      "09:00",
      "Navy shirt",
    );
    expect(w.next?.id).toBe(1);
    expect(w.after?.id).toBe(2);
    expect(w.money?.leftText).toBe("₹300");
    expect(w.outfit).toBe("Navy shirt");
    expect(w.next?.atMs).toBe(new Date(2026, 10, 19, 10, 0).getTime());
  });
});

describe("small helpers", () => {
  it("makes distinct client ids the laptop accepts", () => {
    const a = clientId();
    expect(a).toMatch(/^[\w.:-]{8,80}$/);
    expect(clientId()).not.toBe(a);
  });
  it("writes rupees the Indian way from paise", () => {
    expect(rupees(12050000)).toBe("₹1,20,500");
    expect(rupees(99)).toBe("₹1");
    expect(rupees(-50000)).toBe("−₹500");
  });
  it("says how long until", () => {
    expect(until("10:30", "09:00")).toBe("in 1 h 30 min");
    expect(until("09:00", "09:00")).toBe("now");
    expect(until("08:48", "09:00")).toBe("12 min ago");
  });
  it("reads only well-formed widget taps", () => {
    expect(
      parseWidgetActions(
        JSON.stringify([
          { clientId: "w-1", op: "done", karmaId: 3, at: 1 },
          { clientId: "w-2", op: "explode", karmaId: 3 },
          { op: "skip", karmaId: 4 },
        ]),
      ),
    ).toHaveLength(1);
    expect(parseWidgetActions("not json")).toEqual([]);
    expect(parseWidgetActions(null)).toEqual([]);
  });
});
