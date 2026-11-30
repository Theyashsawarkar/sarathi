/**
 * Shared set-up for the style, Darśana and food tests: the sarathi_test_style
 * database (never the user's), a fake model provider (no network), a fake
 * Open-Meteo, and a made-up person.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models, type Request, type Result } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { vi } from "vitest";
import { silentCtx } from "../src/features/types.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

export const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

export function testUrl(): string | null {
  let url: string | null = null;
  try {
    url =
      process.env.SARATHI_TEST_DATABASE_URL ??
      databaseUrl().replace(/\/sarathi$/, "/sarathi_test_style");
  } catch {}
  return url && /_test(_\w+)?$/.test(url) ? url : null;
}

/** What the fake model answers, by job and by what the system prompt asks. */
export type Answer = (job: string, req: Request) => unknown;

export function harness(answer: Answer) {
  // photos and images go to a throwaway folder, never the user's
  process.env.XDG_DATA_HOME = mkdtempSync(join(tmpdir(), "sarathi-style-test-"));
  const calls: { job: string; req: Request }[] = [];
  const h = {
    clock: new Date("2026-11-30T09:00:00+05:30"),
    conn: null as unknown as ReturnType<typeof connect>,
    store: null as unknown as Store,
    models: null as unknown as Models,
    app: null as unknown as ReturnType<typeof api>,
    calls,
    weather: { tMax: 31, tMin: 22, rain: 10 },
    async setup(url: string) {
      await runMigrations(url);
      h.conn = connect(url, { max: 1 });
      // one test file at a time on this database (they truncate it)
      await h.conn.sql`select pg_advisory_lock(73170)`;
      h.store = new Store(h.conn.db, () => h.clock);
      const fake =
        (job: string) =>
        async (model: string, req: Request): Promise<Result> => {
          calls.push({ job, req });
          const v = answer(job, req);
          if (req.wantImages)
            return { text: "", images: [PNG], provider: "fake", model, ms: 1, costUsd: 0.04 };
          return { text: JSON.stringify(v), provider: "fake", model, ms: 1 };
        };
      h.models = new Models({
        config: {
          providers: {},
          jobs: {
            chat: ["fake:chat"],
            vision: ["fake:vision"],
            extract: ["fake:extract"],
            image: ["fake:image"],
          },
          dailyUsdCap: 5,
        },
        custom: { fake: (model, req) => fake(model)(model, req) },
        onCall: (c) => h.store.logCall(c),
      });
      h.app = api(h.store, h.models, null, () => [], silentCtx(h.store, h.models));
      vi.stubGlobal(
        "fetch",
        vi.fn(async (u: URL | string) => {
          const s = String(u);
          if (s.includes("geocoding-api.open-meteo.com"))
            return new Response(
              JSON.stringify({
                results: [{ latitude: 18.52, longitude: 73.86, name: "Pune", country: "India" }],
              }),
            );
          if (s.includes("api.open-meteo.com"))
            return new Response(
              JSON.stringify({
                daily: {
                  temperature_2m_max: [h.weather.tMax],
                  temperature_2m_min: [h.weather.tMin],
                  precipitation_probability_max: [h.weather.rain],
                  weather_code: [1],
                },
              }),
            );
          return new Response("no network in tests", { status: 599 });
        }),
      );
    },
    async reset() {
      h.clock = new Date("2026-11-30T09:00:00+05:30");
      calls.length = 0;
      await h.conn.db.execute(
        sql`truncate users, photos, appearance, wardrobe_items, outfits, routines, skin_products, shopping_list, generated_images, meals, metrics, karma, budgets, expenses, profile_facts, model_calls restart identity cascade`,
      );
      await h.store.updateUser({ name: "Test Person" });
    },
    ctx() {
      return silentCtx(h.store, h.models);
    },
    async req(method: string, path: string, body?: unknown) {
      const r = await h.app.request(path, {
        method,
        headers: {
          host: "127.0.0.1:4317",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const text = await r.text();
      let json: unknown = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: r.status, json: json as any, text };
    },
    async close() {
      vi.unstubAllGlobals();
      await h.conn?.close();
    },
  };
  return h;
}

/** The system prompt of a request, for the fake to tell jobs apart. */
export const systemOf = (req: Request) => {
  const m = req.messages.find((x) => x.role === "system");
  return typeof m?.content === "string" ? m.content : "";
};
