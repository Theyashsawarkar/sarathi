/**
 * Google Calendar both ways, against a fake Google (no network) and the
 * sarathi_test_rhythm database. Made-up person and events only.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GoogleEvent } from "@sarathi/core";
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { chat, setExtraActions } from "../src/brain.js";
import { google } from "../src/features/calendar/google.js";
import {
  afterSignIn,
  eventsBetween,
  pushDay,
  setCal,
  status,
  sync,
} from "../src/features/calendar/sync.js";
import { calendar } from "../src/features/calendar.js";
import { type Ctx, silentCtx } from "../src/features/types.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_RHYTHM_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_rhythm");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null; // never a real database

// ───────── a fake Google Calendar ─────────

interface Cal {
  events: Map<string, GoogleEvent & { seq: number }>;
}
class FakeGoogle {
  seq = 1;
  cals = new Map<string, Cal>([["primary", { events: new Map() }]]);
  calls: string[] = [];
  gone = false;
  tokenCalls = 0;
  cal(id: string) {
    const c = this.cals.get(id) ?? { events: new Map() };
    this.cals.set(id, c);
    return c;
  }
  put(calId: string, e: GoogleEvent) {
    const prev = this.cal(calId).events.get(e.id);
    this.cal(calId).events.set(e.id, {
      status: "confirmed",
      ...prev,
      ...e,
      etag: `"${this.seq}"`,
      seq: this.seq++,
    });
  }
  remove(calId: string, id: string) {
    this.put(calId, { id, status: "cancelled" });
  }
  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(String(input));
    const method = init.method ?? "GET";
    this.calls.push(`${method} ${u.pathname}`);
    const json = (b: unknown, status = 200) =>
      new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (u.hostname === "oauth2.example.test") {
      this.tokenCalls++;
      return json({ access_token: "fresh-access", expires_in: 3600 });
    }
    if (!(init.headers as Record<string, string>)?.authorization?.startsWith("Bearer "))
      return json({ error: { message: "no auth" } }, 401);
    const p = u.pathname.replace("/calendar/v3", "");
    const body = init.body ? (JSON.parse(String(init.body)) as GoogleEvent) : null;
    if (p === "/calendars/primary" && method === "GET")
      return json({ id: "test.person@example.com" });
    if (p === "/users/me/calendarList") return json({ items: [] });
    if (p === "/calendars" && method === "POST") {
      this.cal("sarathi-cal");
      return json({ id: "sarathi-cal" });
    }
    const m = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(p);
    if (!m) return json({ error: { message: "not found" } }, 404);
    const calId = decodeURIComponent(m[1]!);
    const evId = m[2] ? decodeURIComponent(m[2]) : null;
    const c = this.cal(calId);
    if (method === "GET") {
      const token = u.searchParams.get("syncToken");
      if (token && this.gone) {
        this.gone = false;
        return json({ error: { message: "gone" } }, 410);
      }
      const since = token ? Number(token.slice(1)) : 0;
      const all = [...c.events.values()]
        .filter((e) => e.seq > since && (token || e.status !== "cancelled"))
        .sort((a, b) => a.seq - b.seq);
      const page = Number(u.searchParams.get("pageToken") ?? 0);
      const items = all.slice(page, page + 2).map(({ seq: _s, ...e }) => e);
      return json(
        page + 2 < all.length
          ? { items, nextPageToken: String(page + 2) }
          : { items, nextSyncToken: `t${this.seq - 1}` },
      );
    }
    if (method === "POST") {
      const id = `ev${this.seq}`;
      this.put(calId, { ...body!, id });
      const { seq: _s, ...e } = c.events.get(id)!;
      return json({ ...e, htmlLink: `https://calendar.example.test/${id}` });
    }
    if (method === "PATCH" && evId) {
      if (!c.events.has(evId)) return json({ error: { message: "not found" } }, 404);
      const prev = c.events.get(evId)!;
      this.put(calId, {
        ...body!,
        id: evId,
        extendedProperties: body?.extendedProperties ?? prev.extendedProperties,
      });
      const { seq: _s, ...e } = c.events.get(evId)!;
      return json(e);
    }
    if (method === "DELETE" && evId) {
      this.remove(calId, evId);
      return new Response(null, { status: 204 });
    }
    return json({ error: { message: "unsupported" } }, 400);
  };
}

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let lock: ReturnType<typeof connect>;
let clock = new Date("2026-12-04T09:00:00+05:30");
let store: Store;
let ctx: Ctx;
let fake: FakeGoogle;
let home: string;
let planCalls: string[] = [];

const models = () =>
  new Models({
    config: { providers: {}, jobs: { chat: ["fake:chat"], plan: ["fake:plan"] }, dailyUsdCap: 1 },
    custom: {
      fake: async (model, req) => {
        const last = String(req.messages.at(-1)?.content ?? "");
        if (model === "plan") {
          planCalls.push(last);
          return {
            text: JSON.stringify({
              summary: "Re-planned around the meeting",
              reason: "A meeting clashed",
              karma: [{ area: "body", title: "Walk after the meeting", at: "12:00", minutes: 20 }],
            }),
            provider: "fake",
            model,
            ms: 1,
          };
        }
        return {
          text: JSON.stringify({
            reply: "Done, it's in your calendar.",
            mode: "guru",
            actions: [
              {
                type: "calendar_event",
                title: "Call with Ravi Test",
                day: "2026-12-04",
                at: "18:00",
                minutes: 30,
              },
            ],
          }),
          provider: "fake",
          model,
          ms: 1,
        };
      },
    },
  });

const evAt = (day: string, at: string, mins: number) => {
  const s = new Date(`${day}T${at}:00+05:30`);
  return {
    start: { dateTime: s.toISOString() },
    end: { dateTime: new Date(s.getTime() + mins * 60_000).toISOString() },
  };
};

d("calendar", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    await runMigrations(url!);
    lock = connect(url!, { max: 1 });
    await lock.sql`select pg_advisory_lock(4317001)`;
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
  }, 180_000);
  afterAll(async () => {
    if (lock) await lock.sql`select pg_advisory_unlock(4317001)`;
    await lock?.close();
    await conn?.close();
    if (home) rmSync(home, { recursive: true, force: true });
  });
  beforeEach(async () => {
    clock = new Date("2026-12-04T09:00:00+05:30");
    planCalls = [];
    await conn.db.execute(sql`truncate users restart identity cascade`);
    await conn.db.execute(sql`truncate calendar_events, model_calls restart identity cascade`);
    await store.updateUser({ name: "Test Person", settings: { startedAt: "2026-10-01" } });
    if (home) rmSync(home, { recursive: true, force: true });
    home = mkdtempSync(join(tmpdir(), "sarathi-cal-"));
    process.env.XDG_CONFIG_HOME = home;
    delete process.env.SARATHI_GOOGLE_CLIENT;
    mkdirSync(join(home, "sarathi"), { recursive: true });
    writeFileSync(
      join(home, "sarathi", "google-client.json"),
      JSON.stringify({
        installed: {
          client_id: "test-client.apps.example.test",
          client_secret: "not-a-real-secret",
          token_uri: "https://oauth2.example.test/token",
        },
      }),
    );
    writeFileSync(
      join(home, "sarathi", "google-token.json"),
      JSON.stringify({
        access_token: "test-access",
        refresh_token: "test-refresh",
        expires_at: Date.now() + 3600_000,
      }),
    );
    fake = new FakeGoogle();
    google.fetch = fake.fetch as typeof fetch;
    ctx = { ...silentCtx(store, models()), log: () => {} };
  });

  it("does nothing until connected, and never calls Google", async () => {
    expect((await sync(ctx)).skipped).toBe("not connected");
    expect((await pushDay(ctx, "2026-12-04")).skipped).toBe("not connected");
    expect(fake.calls).toEqual([]);
    expect((await status(ctx)).client).toContain("google-client.json");
  });

  it("connects, makes the Sārathi calendar once, and reads events in pages", async () => {
    fake.put("primary", { id: "m1", summary: "Standup", ...evAt("2026-12-04", "10:00", 30) });
    fake.put("primary", {
      id: "m2",
      summary: "Lunch with Asha Demo",
      ...evAt("2026-12-04", "13:00", 60),
    });
    fake.put("primary", {
      id: "m3",
      summary: "Holiday",
      start: { date: "2026-12-05" },
      end: { date: "2026-12-06" },
    });
    const r = await afterSignIn(ctx);
    expect(r.changed).toBe(3);
    const st = await status(ctx);
    expect(st).toMatchObject({
      connected: true,
      account: "test.person@example.com",
      sarathiCalendar: "sarathi-cal",
    });
    expect(fake.calls.filter((c) => c === "POST /calendar/v3/calendars").length).toBe(1);
    await afterSignIn(ctx);
    expect(fake.calls.filter((c) => c === "POST /calendar/v3/calendars").length).toBe(1);
    const ctxLine = await calendar.context!(ctx, "2026-12-04");
    expect(ctxLine).toContain("10:00–10:30 Standup");
    expect(ctxLine).toContain("2026-12-05: all day: Holiday");
    // incremental: only the change comes back
    fake.put("primary", {
      id: "m1",
      summary: "Standup (moved)",
      ...evAt("2026-12-04", "10:15", 30),
    });
    expect((await sync(ctx, { replan: false })).changed).toBe(1);
    expect((await eventsBetween(ctx, "2026-12-04", "2026-12-04")).map((e) => e.title)).toEqual([
      "Standup (moved)",
      "Lunch with Asha Demo",
    ]);
  });

  it("writes karma to the Sārathi calendar, and keeps it in step after a re-plan", async () => {
    await afterSignIn(ctx);
    await store.addKarma("2026-12-04", { area: "body", title: "Gym", at: "07:00", minutes: 45 });
    await store.addKarma("2026-12-04", { area: "mind", title: "Read 20 pages", minutes: 30 });
    expect(await pushDay(ctx, "2026-12-04")).toMatchObject({ added: 1, kept: 0 });
    const sar = [...fake.cal("sarathi-cal").events.values()];
    expect(sar.map((e) => e.summary)).toEqual(["Gym"]);
    expect(sar[0]!.extendedProperties?.private?.sarathiKarma).toBeDefined();
    // nothing changed: no writes
    const before = fake.calls.length;
    expect(await pushDay(ctx, "2026-12-04")).toMatchObject({ added: 0, updated: 0, kept: 1 });
    expect(
      fake.calls.slice(before).some((c) => c.startsWith("POST") || c.startsWith("PATCH")),
    ).toBe(false);
    // all: the untimed one too, as an all-day event
    await setCal(ctx, { write: "all" });
    expect(await pushDay(ctx, "2026-12-04")).toMatchObject({ added: 1, kept: 1 });
    // a re-plan makes new karma: the events are reused, the extra one removed
    await store.setDay("2026-12-04", [{ area: "body", title: "Gym", at: "08:00", minutes: 45 }]);
    const r = await pushDay(ctx, "2026-12-04");
    expect(r).toMatchObject({ added: 0, updated: 1, removed: 1 });
    const live = [...fake.cal("sarathi-cal").events.values()].filter(
      (e) => e.status !== "cancelled",
    );
    expect(live.map((e) => e.summary)).toEqual(["Gym"]);
    expect(live[0]!.start?.dateTime).toBe(new Date("2026-12-04T08:00:00+05:30").toISOString());
    const k = (await store.day("2026-12-04"))[0]!;
    expect(live[0]!.extendedProperties?.private?.sarathiKarma).toBe(String(k.id));
  });

  it("follows moves and deletes made in Google Calendar, as deviations", async () => {
    await afterSignIn(ctx);
    const gym = await store.addKarma("2026-12-04", {
      area: "body",
      title: "Gym",
      at: "18:00",
      minutes: 45,
    });
    const read = await store.addKarma("2026-12-04", {
      area: "mind",
      title: "Read",
      at: "20:00",
      minutes: 30,
    });
    const walk = await store.addKarma("2026-12-04", {
      area: "body",
      title: "Walk",
      at: "21:00",
      minutes: 20,
    });
    await pushDay(ctx, "2026-12-04");
    await sync(ctx, { replan: false }); // sees our own events: nothing flows back
    expect((await store.day("2026-12-04")).map((k) => k.status)).toEqual([
      "pending",
      "pending",
      "pending",
    ]);
    const idOf = (kid: number) =>
      [...fake.cal("sarathi-cal").events.values()].find(
        (e) => e.extendedProperties?.private?.sarathiKarma === String(kid),
      )!.id;
    fake.put("sarathi-cal", { id: idOf(gym.id), ...evAt("2026-12-04", "19:30", 45) });
    fake.put("sarathi-cal", { id: idOf(read.id), ...evAt("2026-12-05", "08:00", 30) });
    fake.remove("sarathi-cal", idOf(walk.id));
    const r = await sync(ctx, { replan: false });
    expect(r.flowedBack.length).toBe(3);
    const today = await store.day("2026-12-04");
    expect(today.find((k) => k.id === gym.id)).toMatchObject({ at: "19:30", status: "pending" });
    expect(today.find((k) => k.id === read.id)!.status).toBe("moved");
    expect(today.find((k) => k.id === walk.id)!.status).toBe("skipped");
    const tomorrow = await store.day("2026-12-05");
    expect(tomorrow).toMatchObject([{ title: "Read", at: "08:00" }]);
    // the moved event now carries the new karma
    expect(fake.cal("sarathi-cal").events.get(idOf(tomorrow[0]!.id))).toBeDefined();
    const devs = (await store.deviations()).map((x) => x.what).join(" | ");
    expect(devs).toContain("in Google Calendar");
    expect(devs).toContain("removed from Google Calendar");
    expect(devs).toContain("Moved “Read” to 2026-12-05");
  });

  it("re-plans the rest of today when a new meeting clashes", async () => {
    await afterSignIn(ctx);
    await store.addKarma("2026-12-04", {
      area: "career",
      title: "Deep work",
      at: "11:00",
      minutes: 60,
    });
    fake.put("primary", { id: "late", summary: "Client call", ...evAt("2026-12-04", "10:30", 60) });
    const r = await sync(ctx);
    expect(r.replanned).toContain("re-planned");
    expect(planCalls[0]).toContain("“Client call” at 10:30 overlaps “Deep work” (11:00)");
    expect((await store.day("2026-12-04")).map((k) => k.title)).toEqual(["Walk after the meeting"]);
    // a free (transparent) event never clashes
    fake.put("primary", {
      id: "free",
      summary: "Focus block",
      transparency: "transparent",
      ...evAt("2026-12-04", "12:00", 30),
    });
    expect((await sync(ctx)).replanned).toBeNull();
  });

  it("starts over when the sync token is gone", async () => {
    fake.put("primary", { id: "m1", summary: "Standup", ...evAt("2026-12-04", "10:00", 30) });
    await afterSignIn(ctx);
    fake.gone = true;
    const r = await sync(ctx, { replan: false });
    expect(r.changed).toBeGreaterThanOrEqual(1);
    expect((await status(ctx)).lastError).toBeNull();
  });

  it("refreshes an expired token and keeps it private", async () => {
    writeFileSync(
      join(home, "sarathi", "google-token.json"),
      JSON.stringify({
        access_token: "old",
        refresh_token: "test-refresh",
        expires_at: Date.now() - 1000,
      }),
    );
    await afterSignIn(ctx);
    expect(fake.tokenCalls).toBe(1);
    const t = JSON.parse(readFileSync(join(home, "sarathi", "google-token.json"), "utf8"));
    expect(t).toMatchObject({ access_token: "fresh-access", refresh_token: "test-refresh" });
    expect(statSync(join(home, "sarathi", "google-token.json")).mode & 0o777).toBe(0o600);
  });

  it("puts a call in the user's calendar from Saṃvāda", async () => {
    await afterSignIn(ctx);
    setExtraActions(
      (calendar.actions ?? []).map((a) => ({
        type: a.type,
        example: a.example,
        when: a.when,
        parse: (raw: unknown) => {
          const p = a.schema.safeParse(raw);
          return p.success ? { ok: true as const, value: p.data } : { ok: false as const };
        },
        run: (args: unknown) => a.run(ctx, args),
      })),
    );
    const r = await chat(store, ctx.models, "put a call with Ravi on Friday at 6");
    setExtraActions([]);
    expect(r.actions).toMatchObject([{ type: "calendar_event", ok: true }]);
    const ev = [...fake.cal("primary").events.values()].find(
      (e) => e.summary === "Call with Ravi Test",
    )!;
    expect(ev.start?.dateTime).toBe(new Date("2026-12-04T18:00:00+05:30").toISOString());
  });
});
