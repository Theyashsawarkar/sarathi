/**
 * The HTTP API the dashboard (and, through ekatva, the phone) uses, and the
 * dashboard's files. Bound to 127.0.0.1 only; the Host header must be local
 * (no DNS rebinding) and writes must be JSON (a page elsewhere can't post
 * one without a CORS preflight, which is never granted).
 */
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { AREA_STAT, addDays, levelOf, predictability } from "@sarathi/core";
import type { Models } from "@sarathi/models";
import {
  BudgetInput,
  ChatInput,
  Day,
  ExpenseInput,
  FactInput,
  Feedback,
  GoalInput,
  KarmaInput,
  ReviewInput,
} from "@sarathi/protocol";
import { Hono } from "hono";
import { z } from "zod";
import { chat, gaps, planDay } from "./brain.js";
import { FEATURES } from "./features/index.js";
import { userOfToken } from "./features/product.js";
import { type Ctx, silentCtx } from "./features/types.js";
import { NotFound, type Store } from "./store.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

/** The server mode: tokens instead of the local-Host rule (see docs/server.md). */
const SERVER = process.env.SARATHI_SERVER === "1";

/** What the watchers report (the daemon passes Sākṣī's status; tests and the CLI may not). */
export type WatchStatus = () => unknown[];

export function api(
  store: Store,
  models: Models,
  webDir: string | null,
  watchStatus: WatchStatus = () => [],
  ctxIn: Partial<Ctx> = {},
) {
  const app = new Hono();
  const ctx: Ctx = { ...silentCtx(store, models), ...ctxIn };

  app.use("*", async (c, next) => {
    if (SERVER) {
      // The server mode (phase 9): behind an HTTPS proxy, every API call carries a token.
      if (c.req.path.startsWith("/api/")) {
        const auth = c.req.header("authorization") ?? "";
        const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
        if (!token || !(await userOfToken(ctx, token))) return c.json({ error: "sign in" }, 401);
      }
    } else {
      const host = (c.req.header("host") ?? "").replace(/:\d+$/, "");
      if (!["127.0.0.1", "localhost", "[::1]"].includes(host)) return c.text("not here", 421);
    }
    if (
      c.req.method !== "GET" &&
      c.req.method !== "HEAD" &&
      !(c.req.header("content-type") ?? "").includes("application/json")
    )
      return c.json({ error: "send JSON" }, 415);
    await next();
  });

  app.onError((e, c) => {
    if (e instanceof NotFound) return c.json({ error: e.message }, 404);
    if (e instanceof z.ZodError) return c.json({ error: "bad input", issues: e.issues }, 400);
    console.error(e);
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 500);
  });

  const body = async <T extends z.ZodTypeAny>(
    c: { req: { json: () => Promise<unknown> } },
    schema: T,
  ): Promise<z.infer<T>> => schema.parse(await c.req.json().catch(() => ({})));
  const id = (s: string) => {
    const n = Number(s);
    if (!Number.isInteger(n)) throw new NotFound(`bad id ${s}`);
    return n;
  };
  const q = (c: { req: { query: (k: string) => string | undefined } }) => ({
    ...(c.req.query("q") ? { q: c.req.query("q") } : {}),
    ...(c.req.query("sort") ? { sort: c.req.query("sort") } : {}),
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/today", async (c) =>
    c.json(await store.todayView(c.req.query("day") ? Day.parse(c.req.query("day")) : undefined)),
  );
  app.get("/api/day/:day", async (c) => c.json(await store.day(Day.parse(c.req.param("day")))));

  app.post("/api/karma", async (c) => {
    const b = await body(c, KarmaInput.extend({ day: Day }));
    const { day, ...k } = b;
    return c.json(await store.addKarma(day, k));
  });
  app.post("/api/karma/:id/done", async (c) =>
    c.json(await store.complete(id(c.req.param("id")), await body(c, Feedback))),
  );
  app.post("/api/karma/:id/skip", async (c) =>
    c.json(
      await store.skip(
        id(c.req.param("id")),
        (await body(c, z.object({ reason: z.string().max(1000).optional() }))).reason,
      ),
    ),
  );
  app.post("/api/karma/:id/reopen", async (c) => c.json(await store.reopen(id(c.req.param("id")))));
  app.post("/api/karma/:id/move", async (c) => {
    const b = await body(c, z.object({ day: Day, at: z.string().optional() }));
    return c.json(await store.move(id(c.req.param("id")), b.day, b.at));
  });

  app.get("/api/messages", async (c) =>
    c.json(
      await store.messages({
        limit: Math.min(Number(c.req.query("limit") ?? 50) || 50, 500),
        ...(c.req.query("before") ? { before: Number(c.req.query("before")) } : {}),
        ...(c.req.query("q") ? { q: c.req.query("q") } : {}),
      }),
    ),
  );
  app.post("/api/chat", async (c) =>
    c.json(await chat(store, models, (await body(c, ChatInput)).text)),
  );

  app.get("/api/facts", async (c) =>
    c.json(
      await store.facts({ ...q(c), ...(c.req.query("area") ? { area: c.req.query("area") } : {}) }),
    ),
  );
  app.get("/api/gaps", async (c) => c.json(await gaps(store)));
  app.get("/api/visions", async (c) => c.json(await store.visions()));
  app.get("/api/goals", async (c) =>
    c.json(
      await store.goals({
        ...q(c),
        ...(c.req.query("status") ? { status: c.req.query("status") } : {}),
      }),
    ),
  );
  app.post("/api/goals", async (c) => c.json(await store.addGoal(await body(c, GoalInput))));
  app.patch("/api/goals/:id", async (c) =>
    c.json(
      await store.updateGoal(
        id(c.req.param("id")),
        await body(
          c,
          z.object({
            status: z.enum(["active", "done", "dropped", "paused"]).optional(),
            title: z.string().min(1).optional(),
            target: z.string().optional(),
            due: Day.optional(),
          }),
        ),
      ),
    ),
  );
  app.post("/api/facts", async (c) =>
    c.json(await store.learn([{ ...(await body(c, FactInput)), source: "manual" }])),
  );
  app.post("/api/visions", async (c) => {
    const b = await body(
      c,
      z.object({ horizon: z.enum(["5y", "1y", "90d"]), text: z.string().min(1).max(4000) }),
    );
    return c.json(await store.setVision(b.horizon, b.text));
  });
  app.post("/api/deviations/:id/answer", async (c) =>
    c.json(
      await store.answerDeviation(
        id(c.req.param("id")),
        (await body(c, z.object({ answer: z.string().min(1).max(4000) }))).answer,
      ),
    ),
  );

  app.get("/api/plans", async (c) => c.json(await store.plans(q(c))));
  app.post("/api/plan", async (c) => {
    const b = await body(c, z.object({ day: Day.optional() }));
    return c.json(await planDay(store, models, b.day));
  });

  app.get("/api/expenses", async (c) =>
    c.json(
      await store.expenses({
        ...q(c),
        ...(c.req.query("from") ? { from: Day.parse(c.req.query("from")) } : {}),
        ...(c.req.query("to") ? { to: Day.parse(c.req.query("to")) } : {}),
        ...(c.req.query("category") ? { category: c.req.query("category") } : {}),
      }),
    ),
  );
  app.post("/api/expenses", async (c) =>
    c.json(await store.addExpense(await body(c, ExpenseInput))),
  );
  app.patch("/api/expenses/:id", async (c) =>
    c.json(
      await store.confirmExpense(
        id(c.req.param("id")),
        await body(
          c,
          z.object({
            confirmed: z.boolean().optional(),
            category: z.string().optional(),
            amount: z.number().positive().optional(),
          }),
        ),
      ),
    ),
  );
  app.delete("/api/expenses/:id", async (c) => {
    await store.deleteExpense(id(c.req.param("id")));
    return c.json({ ok: true });
  });
  app.post("/api/expenses/none", async (c) => {
    const b = await body(c, z.object({ day: Day }));
    await store.confirmNoSpend(b.day);
    return c.json({ ok: true });
  });
  app.get("/api/money", async (c) =>
    c.json(
      await store.money(c.req.query("day") ? Day.parse(c.req.query("day")) : await store.today()),
    ),
  );
  app.post("/api/budget", async (c) => c.json(await store.setBudget(await body(c, BudgetInput))));

  app.get("/api/reviews", async (c) => c.json(await store.reviews(q(c))));
  app.post("/api/review", async (c) => c.json(await store.review(await body(c, ReviewInput))));

  app.get("/api/deviations", async (c) =>
    c.json(await store.deviations({ open: c.req.query("open") === "1" })),
  );

  app.get("/api/stats", async (c) => {
    const days = Math.min(Number(c.req.query("days") ?? 30) || 30, 400);
    const today = await store.today();
    const tallies = await store.tallies(addDays(today, -days + 1), today);
    const byArea = await store.punyaByArea();
    const stats: Record<string, number> = {
      bala: 0,
      buddhi: 0,
      kausala: 0,
      sambandha: 0,
      tejas: 0,
    };
    for (const a of byArea) {
      const s = AREA_STAT[a.area];
      if (s) stats[s] = (stats[s] ?? 0) + a.punya;
    }
    const recent: { status: string }[] = [];
    for (const t of tallies.filter((t) => t.day !== today))
      recent.push(
        ...Array(t.done).fill({ status: "done" }),
        ...Array(t.planned - t.done).fill({ status: "missed" }),
      );
    return c.json({
      today,
      tallies,
      stats,
      level: levelOf(await store.punyaTotal()),
      predictability: predictability(recent),
      unlogged: await store.unloggedDays(addDays(today, -6), addDays(today, -1)),
    });
  });

  // Sākṣī: what the watchers saw
  app.get("/api/events", async (c) => {
    const when = (k: string) => {
      const v = c.req.query(k);
      if (!v) return undefined;
      return new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00` : v);
    };
    const from = when("from");
    const to = when("to");
    if ((from && Number.isNaN(from.getTime())) || (to && Number.isNaN(to.getTime())))
      return c.json({ error: "from and to are YYYY-MM-DD or ISO times" }, 400);
    return c.json(
      await store.events({
        ...q(c),
        ...(c.req.query("source") ? { source: c.req.query("source") } : {}),
        ...(c.req.query("kind") ? { kind: c.req.query("kind") } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        limit: Math.min(Number(c.req.query("limit") ?? 200) || 200, 2000),
      }),
    );
  });
  app.get("/api/sakshi/summary", async (c) =>
    c.json(
      await store.sakshiSummary(
        c.req.query("day") ? Day.parse(c.req.query("day")) : await store.today(),
      ),
    ),
  );
  app.get("/api/sakshi/status", async (c) =>
    c.json({ watchers: watchStatus(), sources: await store.sakshiSources() }),
  );

  app.get("/api/verse/:id", async (c) => {
    const v = await store.verse(decodeURIComponent(c.req.param("id")));
    return v ? c.json(v) : c.json({ error: "no such verse" }, 404);
  });
  app.get("/api/verses", async (c) => c.json(await store.searchVerses(c.req.query("q") ?? "", 50)));
  app.get("/api/calls", async (c) => c.json(await store.calls(200)));
  app.get("/api/models", (c) =>
    c.json(Object.fromEntries(Object.keys(models.config.jobs).map((j) => [j, models.targets(j)]))),
  );

  for (const f of FEATURES) f.routes?.(app, ctx);
  app.get("/api/features", (c) => c.json(FEATURES.map((f) => f.name)));

  app.all("/api/*", (c) => c.json({ error: "no such endpoint" }, 404));

  // The dashboard: files from apps/web/dist, and index.html for every page route.
  app.get("*", (c) => {
    if (!webDir || !existsSync(webDir))
      return c.text("The dashboard isn't built yet: pnpm --filter @sarathi/web build", 503);
    const path = normalize(decodeURIComponent(new URL(c.req.url).pathname)).replace(
      /^(\.\.[/\\])+/,
      "",
    );
    let file = join(webDir, path);
    if (!file.startsWith(webDir) || !existsSync(file) || !extname(file))
      file = join(webDir, "index.html");
    const type = TYPES[extname(file)] ?? "application/octet-stream";
    const cache = file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    return c.body(readFileSync(file), 200, { "content-type": type, "cache-control": cache });
  });

  return app;
}
