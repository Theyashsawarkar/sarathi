/**
 * The phone bridge: the path allow-list, usage/health/plays mapping (pure),
 * and against sarathi_test_phone: client ids, the api call through the
 * in-process HTTP API, replaced usage days, deduped metrics and plays, and
 * the store watch that sends "today". Made-up data only.
 */
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  allowPath,
  changesToday,
  HealthUpload,
  healthToMetrics,
  PlaysUpload,
  playsToEvents,
  UsageUpload,
  usageToEvents,
} from "../src/features/phone/bridge.js";
import { once, saveHealth, savePlays, saveUsage } from "../src/features/phone/db.js";
import { callApi, watchStore } from "../src/features/phone.js";
import { silentCtx } from "../src/features/types.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

describe("path allow-list", () => {
  it("lets /api/* through", () => {
    for (const p of [
      "/api/today",
      "/api/karma/12/done",
      "/api/events?source=phone&limit=20",
      "/api/verse/BG%206.5",
    ])
      expect(allowPath(p), p).toBe(true);
  });
  it("keeps everything else out", () => {
    for (const p of [
      "/",
      "/index.html",
      "/apix/today",
      "api/today",
      "/api/../etc/passwd",
      "/api/./today",
      "/api//today",
      "/api/%2e%2e/x",
      "/api/a%2fb",
      "//evil.example/api/today",
      "http://evil.example/api/today",
      "/api/today#x y",
    ])
      expect(allowPath(p), p).toBe(false);
  });
  it("knows which calls change today", () => {
    expect(changesToday("POST", "/api/karma/3/done")).toBe(true);
    expect(changesToday("POST", "/api/expenses/none")).toBe(true);
    expect(changesToday("GET", "/api/karma/3")).toBe(false);
    expect(changesToday("POST", "/api/goals")).toBe(false);
  });
});

const usage = UsageUpload.parse({
  days: [
    {
      day: "2026-11-19",
      start: "2026-11-19T00:00:00+05:30",
      unlocks: 41,
      firstUnlock: "2026-11-19T07:02:00+05:30",
      apps: [
        {
          package: "com.example.chat",
          label: "Chatter",
          minutes: 52.44,
          opens: 30,
          first: "2026-11-19T07:05:00+05:30",
          last: "2026-11-19T23:40:00+05:30",
          night: 25,
        },
        { package: "com.example.idle", minutes: 0 },
        { package: "com.example.maps", label: "Mapper", minutes: 8 },
      ],
      sessions: [
        {
          package: "com.example.chat",
          label: "Chatter",
          start: "2026-11-19T07:05:00+05:30",
          end: "2026-11-19T07:20:00+05:30",
        },
        {
          package: "com.example.chat",
          start: "2026-11-19T08:00:00+05:30",
          end: "2026-11-19T08:00:00+05:30",
        },
      ],
    },
  ],
});

describe("usage → events", () => {
  it("makes per-app days, unlocks and sessions", () => {
    const ev = usageToEvents(usage);
    expect(ev.map((e) => e.kind)).toEqual(["app", "app", "unlocks", "focus"]);
    expect(ev[0]).toMatchObject({
      source: "phone",
      at: new Date("2026-11-19T07:05:00+05:30"),
      data: { day: "2026-11-19", app: "Chatter", minutes: 52.4, opens: 30, night: 25 },
    });
    expect(ev[1]!.at).toEqual(new Date("2026-11-19T00:00:00+05:30")); // no first use: the day's start
    expect(ev[2]!.data).toMatchObject({ count: 41, minutes: 60.4 });
    expect(ev[3]!.endAt).toEqual(new Date("2026-11-19T07:20:00+05:30"));
  });
  it("refuses a bad day", () => {
    expect(() => UsageUpload.parse({ days: [{ day: "19-11-2026", start: "x" }] })).toThrow();
  });
  it("maps health and plays", () => {
    const m = healthToMetrics(
      HealthUpload.parse({
        records: [
          { kind: "sleep", at: "2026-11-18T23:30:00Z", end: "2026-11-19T06:30:00Z", value: 420 },
        ],
      }),
    );
    expect(m[0]).toMatchObject({ kind: "sleep", unit: "min", source: "health-connect" });
    const p = playsToEvents(
      PlaysUpload.parse({
        plays: [
          { id: 7, title: "Song A", artist: "Band B", at: "2026-11-19T10:00:00Z", seconds: 200 },
        ],
      }),
    );
    expect(p[0]).toMatchObject({ source: "music", kind: "play", playId: "7" });
    expect(p[0]!.endAt).toEqual(new Date("2026-11-19T10:03:20Z"));
  });
});

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_DATABASE_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_phone");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null; // never a real database

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let store: Store;
const clock = () => new Date("2026-11-19T10:00:00+05:30");

d("phone bridge against Postgres", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db, clock);
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    await conn.db.execute(
      sql`truncate users, karma, events, metrics, client_ids restart identity cascade`,
    );
    await store.updateUser({ name: "Test Person" });
  });

  const ctx = () => {
    const c = silentCtx(store, new Models({}));
    const app = api(store, c.models, null, () => [], c);
    c.fetch = async (r) => app.fetch(r);
    return c;
  };

  it("runs a write once per client id", async () => {
    let n = 0;
    const fn = async () => ({ n: ++n });
    expect(await once(store, "phone-abc-123", fn)).toEqual({ n: 1 });
    expect(await once(store, "phone-abc-123", fn)).toEqual({ n: 1 });
    expect(await once(store, undefined, fn)).toEqual({ n: 2 });
  });

  it("answers through the HTTP API, and a resent write doesn't double", async () => {
    const c = ctx();
    const add = {
      method: "POST",
      path: "/api/karma",
      body: { day: "2026-11-19", area: "body", title: "Walk 20 minutes" },
      clientId: "phone-k-0001",
    };
    const a = await callApi(c, add);
    const b = await callApi(c, add);
    expect(a.status).toBe(200);
    expect(b).toEqual(a);
    const today = await callApi(c, { path: "/api/today" });
    expect((today.body as { karma: unknown[] }).karma).toHaveLength(1);
    expect((await callApi(c, { path: "/api/nothing-here" })).status).toBe(404);
    await expect(callApi(c, { path: "/index.html" })).rejects.toThrow(/can't reach/);
  });

  it("replaces a usage day on resend", async () => {
    await saveUsage(store, usage);
    await saveUsage(store, usage);
    const ev = await store.events({ source: "phone" });
    expect(ev).toHaveLength(4);
  });

  it("upserts health metrics and adds plays once", async () => {
    const steps = (v: number) =>
      HealthUpload.parse({
        records: [{ kind: "steps", at: "2026-11-19T00:00:00+05:30", value: v }],
      });
    await saveHealth(store, steps(1200));
    await saveHealth(store, steps(5400));
    const rows = await conn.db.execute(sql`select value from metrics where kind = 'steps'`);
    expect(rows.map((r) => Number(r.value))).toEqual([5400]);

    const plays = PlaysUpload.parse({
      plays: [
        { id: "p1", title: "Song A", artist: "Band B", at: "2026-11-19T10:00:00Z", seconds: 180 },
        { id: "p2", title: "Song C", at: "2026-11-19T10:04:00Z", seconds: 30, skipped: true },
      ],
    });
    expect(await savePlays(store, plays)).toEqual({ added: 2, skipped: 0 });
    expect(await savePlays(store, plays)).toEqual({ added: 0, skipped: 2 });
  });

  it("hears every store change that moves today", async () => {
    let n = 0;
    const undo = watchStore(store, () => n++);
    const k = await store.addKarma("2026-11-19", { area: "mind", title: "Read 10 pages" });
    await store.complete(k.id, {});
    await store.today();
    undo();
    await store.reopen(k.id);
    expect(n).toBe(2);
  });
});
