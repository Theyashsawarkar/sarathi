/**
 * The Kuṇḍalī, career, books, emit and memory search against a real
 * Postgres: sarathi_test_kundali (never the user's). A made-up person and
 * made-up data; a fake model provider (no network).
 */
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, databaseUrl, metrics, skills } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models, type Request } from "@sarathi/models";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { emit as emitClient, emitEvent } from "../../../clients/emit.js";
import { setCliForTests, setPhoneCaller } from "../src/features/books/vagdevi.js";
import {
  applySnapshot,
  books,
  listBooks,
  listHighlights,
  pace,
  recordTalk,
  suggestBooks,
  syncBooks,
} from "../src/features/books.js";
import {
  addPath,
  career,
  checkCurrent,
  confirmSkill,
  digestOf,
  listSkills,
  paths,
  quizAnswer,
  refreshFreshness,
  runDigest,
  stepToKarma,
  syncSteps,
} from "../src/features/career.js";
import { parseEmitLine } from "../src/features/emit/parse.js";
import { startEmitServer } from "../src/features/emit.js";
import { memorySearch } from "../src/features/kundali/memory.js";
import { kundali, rebuild, reportToMarkdown } from "../src/features/kundali.js";
import type { Ctx } from "../src/features/types.js";
import { api } from "../src/http.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url =
    process.env.SARATHI_TEST_DATABASE_URL ??
    databaseUrl().replace(/\/sarathi$/, "/sarathi_test_kundali");
} catch {}
if (url && !/_test(_\w+)?$/.test(url)) url = null; // never a real database

const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let clock = new Date("2026-11-30T10:00:00+05:30");
let store: Store;
let ctx: Ctx;
const seen: { system: string; user: string }[] = [];

/** The fake model: answers by what the system prompt asks for. */
async function fake(_m: string, req: Request) {
  const system = String(req.messages[0]?.content ?? "");
  const user = String(req.messages.at(-1)?.content ?? "");
  seen.push({ system, user });
  let v: unknown = {};
  if (system.includes("digest"))
    v = {
      summary: "Built the alpha parser; stuck on lifetimes.",
      projects: [
        {
          name: "alpha",
          built: ["a parser"],
          learnt: ["borrow rules"],
          stuck: ["lifetimes in iterators"],
        },
      ],
      skills: [
        { name: "Rust", area: "career", text: "wrote a parser in Rust", project: "alpha" },
        { name: "PostgreSQL", text: "wrote a migration", project: "alpha" },
      ],
      mood: "focused",
    };
  else if (system.includes("still current"))
    v = {
      skills: [{ name: "Rust", outdated: true, note: "Rust 2024 edition changed some defaults." }],
    };
  else if (system.includes("suggest"))
    v = {
      books: [
        { title: "Deep Work", author: "Cal Newport", why: "you keep coming back to focus" },
        { title: "The Pragmatic Programmer", author: "Andrew Hunt", why: "your career goal" },
      ],
    };
  else if (system.includes("Kuṇḍalī"))
    v = {
      houses: [
        {
          house: 10,
          score: 70,
          facts: ["ships tools every week"],
          placements: [{ text: "discipline", kind: "strong" }],
        },
        {
          house: 6,
          score: 30,
          facts: ["gym skipped"],
          placements: [{ text: "discipline", kind: "weak" }],
        },
        { house: 7, score: 55, facts: [], placements: [] },
      ],
      report: {
        personality: "You think in systems.",
        values: "Craft and freedom.",
        triggers: "Late nights.",
        bestHours: "Mornings.",
        people: "A small circle.",
        risks: "Burnout.",
      },
    };
  return { text: JSON.stringify(v), provider: "fake", model: "fake", ms: 1 };
}

d("kuṇḍalī, career, books, emit, memory", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db, () => clock);
    const models = new Models({
      config: { providers: {}, jobs: { chat: ["fake"] }, dailyUsdCap: 1 },
      custom: { fake },
    });
    ctx = { store, models, log: () => {}, notify: () => {}, toPhone: () => {} };
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    clock = new Date("2026-11-30T10:00:00+05:30");
    seen.length = 0;
    await conn.db.execute(sql`truncate users, model_calls restart identity cascade`);
    await store.updateUser({ name: "Test Person" });
    setPhoneCaller(null);
    setCliForTests(async () => {
      throw new Error("no phone in tests");
    });
  });

  // ---------- emit ----------

  it("checks emitted lines", () => {
    const now = new Date("2026-11-30T10:00:00Z");
    expect(
      parseEmitLine('{"source":"darshan","kind":"open","data":{"file":"a.pdf"}}', now),
    ).toMatchObject({
      source: "darshan",
      kind: "open",
      at: now,
    });
    expect(parseEmitLine('{"source":"nada","kind":"play","at":1764496800}', now)).toMatchObject({
      at: new Date(1764496800 * 1000),
    });
    expect(parseEmitLine("nope", now)).toEqual({ error: "not JSON" });
    expect(parseEmitLine('{"source":"Bad Name","kind":"x"}', now)).toHaveProperty("error");
    expect(parseEmitLine('{"source":"agent","kind":"user"}', now)).toHaveProperty("error");
    expect(parseEmitLine('{"source":"a","kind":"b","data":[1]}', now)).toHaveProperty("error");
    expect(
      parseEmitLine(`{"source":"a","kind":"b","data":{"x":"${"y".repeat(17_000)}"}}`, now),
    ).toHaveProperty("error");
    expect(parseEmitLine('{"source":"a","kind":"b","at":"2030-01-01"}', now)).toHaveProperty(
      "error",
    );
    expect(
      parseEmitLine(
        '{"source":"a","kind":"b","at":"2026-11-30T09:00:00Z","endAt":"2026-11-30T08:00:00Z"}',
        now,
      ),
    ).toHaveProperty("error");
  });

  it("takes events on the socket (0600), from the TS client too, and stores them in batches", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sarathi-emit-"));
    const path = join(dir, "run", "emit.sock");
    const srv = await startEmitServer(path, (l) => store.addEvents(l));
    try {
      expect(srv.stats.socket).toBe(path);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      await new Promise<void>((resolve) => {
        const s = netConnect(path, () => {
          s.write('{"source":"darshan","kind":"open","data":{"file":"a.pdf"}}\n{"bad json\n');
          s.end('{"source":"sangam","kind":"pr_merged","data":{"pr":"x/y#1"}}');
        });
        s.on("close", () => resolve());
      });
      process.env.SARATHI_EMIT_SOCKET = path;
      emitClient("vaikhari", "post", { site: "x" });
      emitEvent({ source: "drishya", kind: "watch", data: { minutes: 12 } });
      for (let i = 0; i < 50 && srv.stats.received < 5; i++)
        await new Promise((r) => setTimeout(r, 20));
      await srv.flush();
      const rows = await store.events({ sort: "oldest" });
      expect(rows.map((r) => `${r.source}/${r.kind}`).sort()).toEqual([
        "darshan/open",
        "drishya/watch",
        "sangam/pr_merged",
        "vaikhari/post",
      ]);
      expect(srv.stats.rejected).toBe(1);
    } finally {
      delete process.env.SARATHI_EMIT_SOCKET;
      await srv.stop();
      rmSync(dir, { recursive: true, force: true });
    }
    // the client with no daemon: nothing thrown
    process.env.SARATHI_EMIT_SOCKET = join(dir, "gone.sock");
    emitClient("darshan", "open");
    delete process.env.SARATHI_EMIT_SOCKET;
  });

  // ---------- career ----------

  const agentDay = async () => {
    const at = (hm: string) => new Date(`2026-11-29T${hm}:00+05:30`);
    await store.addEvents([
      {
        source: "agent",
        kind: "user",
        at: at("09:00"),
        data: { project: "/home/test/alpha", text: "write a parser in Rust" },
      },
      {
        source: "agent",
        kind: "assistant",
        at: at("09:05"),
        data: { project: "/home/test/alpha", text: "Done." },
      },
      {
        source: "agent",
        kind: "user",
        at: at("09:30"),
        data: { project: "/home/test/alpha", text: "why does this lifetime fail" },
      },
      {
        source: "agent",
        kind: "user",
        at: at("10:00"),
        data: { project: "/home/test/alpha", text: "add a migration" },
      },
    ]);
  };

  it("digests a day of agent chats into hours, a digest event and skill evidence", async () => {
    await agentDay();
    const dg = await runDigest(ctx, "2026-11-29");
    expect(dg?.projects[0]).toMatchObject({
      name: "alpha",
      hours: 1,
      built: ["a parser"],
      stuck: ["lifetimes in iterators"],
    });
    expect(await digestOf(ctx, "2026-11-29")).toMatchObject({ day: "2026-11-29", mood: "focused" });
    // a re-run replaces the digest and the day's evidence
    await runDigest(ctx, "2026-11-29");
    const rows = await store.events({ source: "career" });
    expect(rows.length).toBe(1);
    const sk = await listSkills(ctx, { sort: "name" });
    expect(sk.map((s) => s.name)).toEqual(["PostgreSQL", "Rust"]);
    expect(sk[1]!.evidence.filter((e) => e.kind === "agent").length).toBe(1);
    expect(sk[1]).toMatchObject({ lastUsed: "2026-11-29", freshness: "fresh" });
    expect((await listSkills(ctx, { q: "rust" })).length).toBe(1);
    // no chats, no model call
    seen.length = 0;
    expect(await runDigest(ctx, "2026-11-01")).toBeNull();
    expect(seen.length).toBe(0);
  });

  it("fades unused skills, quizzes them with spacing, and takes a confirmed level", async () => {
    await agentDay();
    await runDigest(ctx, "2026-11-29");
    clock = new Date("2027-04-01T10:00:00+05:30");
    await refreshFreshness(ctx);
    let rust = (await listSkills(ctx, { q: "rust" }))[0]!;
    expect(rust.freshness).toBe("fading");
    expect(rust.nextQuizAt).toBe("2027-04-02");
    clock = new Date("2027-04-02T10:00:00+05:30");
    await conn.db.update(skills).set({ level: 2 });
    const ctxText = await career.context!(ctx, "2027-04-02");
    expect(ctxText).toContain("refresh quiz");
    expect(ctxText).toContain("Rust");
    expect(await quizAnswer(ctx, { skill: "rust", correct: true })).toEqual({
      skill: "Rust",
      nextQuizAt: "2027-04-05",
    });
    expect(await quizAnswer(ctx, { skill: "Rust", correct: false })).toMatchObject({
      nextQuizAt: "2027-04-03",
    });
    await confirmSkill(ctx, { skill: "Rust", level: 4 });
    rust = (await listSkills(ctx, { q: "rust" }))[0]!;
    expect(rust).toMatchObject({
      confirmed: true,
      level: 4,
      freshness: "fresh",
      lastUsed: "2027-04-02",
    });
    // the Saṃvāda actions are registered
    expect(career.actions!.map((a) => a.type)).toEqual(["quiz_answer", "confirm_skill"]);
  });

  it("marks outdated skills from a weekly check, at most once a week", async () => {
    await agentDay();
    await runDigest(ctx, "2026-11-29");
    await conn.db.update(skills).set({ level: 3 });
    const r = await checkCurrent(ctx);
    expect(r.find((x) => x.name === "Rust")).toMatchObject({ outdated: true });
    const rust = (await listSkills(ctx, { q: "rust" }))[0]!;
    expect(rust).toMatchObject({
      freshness: "outdated",
      note: "Rust 2024 edition changed some defaults.",
    });
    seen.length = 0;
    expect(await checkCurrent(ctx)).toEqual([]);
    expect(seen.length).toBe(0);
    expect(await career.context!(ctx, "2026-11-30")).toContain("Outdated: Rust");
  });

  it("turns learning path steps into karma and marks them done", async () => {
    const p = await addPath(ctx, {
      title: "Systems Rust",
      why: "the career goal",
      steps: [
        { title: "Read the async book", kind: "read" },
        { title: "Build a tiny runtime", kind: "build" },
      ],
    });
    expect(await career.context!(ctx, "2026-11-30")).toContain(
      'next step 1/2 "Read the async book"',
    );
    const { karma: k } = await stepToKarma(ctx, { pathId: p.id, day: "2026-11-30" });
    expect(k).toMatchObject({ area: "career", title: "Read the async book" });
    await store.complete(k.id, {});
    expect(await syncSteps(ctx)).toBe(1);
    const after = (await paths(ctx))[0]!;
    expect((after.steps as { done: boolean }[]).map((s) => s.done)).toEqual([true, false]);
    expect((await paths(ctx, { q: "runtime" })).length).toBe(1);
    expect((await paths(ctx, { q: "nothing here" })).length).toBe(0);
  });

  // ---------- books ----------

  it("syncs Vāgdevī through ekatva: books, pages a day, highlights, talks", async () => {
    let page = 40;
    const calls: string[] = [];
    setPhoneCaller(async ({ to, method }) => {
      calls.push(`${to} ${method}`);
      if (method === "books")
        return [
          {
            id: "b1",
            title: "Monsoon Letters",
            kind: "epub",
            read: Math.round((page / 200) * 100),
          },
          { id: "b2", title: "Field Notes", kind: "pdf", read: 100 },
          { id: "b3", title: "Unopened", kind: "pdf", read: 0 },
        ];
      if (method === "reading")
        return { id: "b1", title: "Monsoon Letters", page, total: 200, read: (page / 200) * 100 };
      if (method === "highlights")
        return [{ bookId: "b1", text: "Rain keeps its own time.", at: "2026-11-30T08:00:00Z" }];
      throw new Error('Vāgdevī doesn\'t answer "readingLog" yet');
    });
    const r1 = await syncBooks(ctx);
    expect(r1).toMatchObject({ phone: "ok", highlights: 1 });
    expect(calls).toContain("phone:vagdevi books");
    page = 70;
    clock = new Date("2026-12-01T21:00:00+05:30");
    await syncBooks(ctx);
    const list = await listBooks(ctx, { sort: "name" });
    expect(list.map((b) => [b.title, b.status])).toEqual([
      ["Field Notes", "finished"],
      ["Monsoon Letters", "reading"],
      ["Unopened", "shelf"],
    ]);
    expect(list[1]).toMatchObject({ pages: 200, progress: 0.35, highlights: 1 });
    const p = await pace(ctx);
    expect(p.perDay["2026-12-01"]).toBe(30);
    expect(p.target).toBe(20);
    const [m] = await conn.db.select().from(metrics).where(eq(metrics.kind, "pages_read"));
    expect(m?.value).toBe(30);
    expect((await listHighlights(ctx, { q: "RAIN time" })).length).toBe(1);
    expect((await listHighlights(ctx, { q: "snow" })).length).toBe(0);
    // a book talk is due (35% since none), then recorded
    let text = await books.context!(ctx, "2026-12-01");
    expect(text).toContain('book talk, when it fits): talk about "Monsoon Letters"');
    expect(text).toContain("Rain keeps its own time.");
    expect(text).toContain('finished "Field Notes"');
    await recordTalk(ctx, { book: "monsoon" });
    await recordTalk(ctx, { book: "Field Notes" });
    text = await books.context!(ctx, "2026-12-01");
    expect(text).not.toContain("GAP");
  });

  it("takes Vāgdevī's emitted events and pushed snapshots; the phone being off is said, not thrown", async () => {
    await store.addEvents([
      {
        source: "vagdevi",
        kind: "progress",
        at: clock,
        data: { bookId: "x9", title: "River Song", page: 10, total: 100 },
      },
      {
        source: "vagdevi",
        kind: "highlight",
        at: clock,
        data: { bookId: "x9", title: "River Song", text: "The river remembers." },
      },
    ]);
    const r = await syncBooks(ctx);
    expect(r.phone).toContain("wasn't reached");
    expect((await listBooks(ctx))[0]).toMatchObject({
      title: "River Song",
      status: "reading",
      progress: 0.1,
    });
    await applySnapshot(ctx, { books: [{ id: "x9", title: "River Song", read: 100 }] });
    expect((await listBooks(ctx))[0]).toMatchObject({ status: "finished" });
    expect((await listHighlights(ctx)).length).toBe(1);
  });

  it("suggests books, without doubles, and searches and sorts them", async () => {
    const s = await suggestBooks(ctx);
    expect(s.map((b) => b.title)).toEqual(["Deep Work", "The Pragmatic Programmer"]);
    expect(s[0]!.sent).toContain("not sent");
    expect((await suggestBooks(ctx)).length).toBe(0);
    expect(
      (await listBooks(ctx, { status: "suggested", sort: "name-desc" })).map((b) => b.title),
    ).toEqual(["The Pragmatic Programmer", "Deep Work"]);
    expect((await listBooks(ctx, { q: "newport" })).length).toBe(1);
    expect(await books.context!(ctx, "2026-11-30")).toContain("Suggested books waiting");
  });

  // ---------- the Kuṇḍalī ----------

  it("builds the chart from data and the model, keeps versions and trends", async () => {
    for (let i = 1; i <= 10; i++) {
      const day = `2026-11-${String(10 + i).padStart(2, "0")}`;
      const k = await store.addKarma(day, {
        area: "career",
        title: "Ship",
        minutes: 60,
        at: "07:00",
      });
      if (i <= 8) await store.complete(k.id, { effort: 4 });
      else await store.skip(k.id, "tired");
      const g = await store.addKarma(day, { area: "body", title: "Gym", minutes: 45, at: "19:00" });
      if (i <= 3) await store.complete(g.id, {});
      else await store.skip(g.id, "late");
      await store.review({ day, mood: 4, energy: 3 });
    }
    const v1 = await rebuild(ctx);
    const hs = v1.houses as {
      house: number;
      score: number;
      trend: string;
      scoredBy: string;
      placements: { text: string; kind: string }[];
    }[];
    expect(hs.length).toBe(12);
    const ten = hs.find((h) => h.house === 10)!;
    expect(ten.scoredBy).toBe("both");
    expect(ten.score).toBe(Math.round(80 * 0.75 + 70 * 0.25));
    expect(ten.placements).toEqual([{ text: "discipline", kind: "strong" }]);
    expect(hs.find((h) => h.house === 7)).toMatchObject({
      score: 55,
      scoredBy: "model",
      trend: "new",
    });
    expect(v1.report).toContain("## Personality\nYou think in systems.");
    expect(seen.at(-1)!.user).toContain("07:00"); // the best hours went to the model
    const v2 = await rebuild(ctx);
    expect((v2.houses as { trend: string }[]).every((h) => h.trend === "flat")).toBe(true);
    expect(await kundali.context!(ctx, "2026-11-30")).toContain("strongest");

    const app = api(store, ctx.models, null, () => [], ctx);
    const h = { host: "127.0.0.1:4317" };
    const res = (await (await app.request("/api/kundali", { headers: h })).json()) as {
      latest: { id: number };
      versions: { id: number }[];
    };
    expect(res.latest.id).toBe(v2.id);
    expect(res.versions.map((v) => v.id)).toEqual([v2.id, v1.id]);
    expect((await app.request(`/api/kundali/${v1.id}`, { headers: h })).status).toBe(200);
    expect((await app.request("/api/kundali/999", { headers: h })).status).toBe(404);
  }, 30_000);

  it("writes the report as Markdown sections, skipping empty ones", () => {
    expect(reportToMarkdown({ personality: "Calm.", risks: " ", values: "Truth." })).toBe(
      "## Personality\nCalm.\n\n## Values\nTruth.",
    );
  });

  // ---------- memory search ----------

  it("searches messages and facts with full-text search, and parts of words", async () => {
    await store.say("user", "I keep thinking about discipline and the gym in the mornings");
    await store.say("sarathi", "Discipline grows from small mornings.");
    await store.say("user", "Postgres migrations again today");
    await store.learn([
      { area: "habits", key: "gym_time", value: "prefers the gym at 7 in the morning" },
    ]);
    const hits = await memorySearch(ctx, "gym morning");
    expect(hits.map((x) => x.kind).sort()).toEqual(["fact", "message"]);
    expect(hits.find((x) => x.kind === "message")!.snippet).toContain("«gym»");
    expect((await memorySearch(ctx, "discipline")).length).toBe(2);
    expect((await memorySearch(ctx, "postgr migrat")).map((x) => x.text)).toEqual([
      "Postgres migrations again today",
    ]);
    expect(await memorySearch(ctx, "  ")).toEqual([]);
    expect(await memorySearch(ctx, "nothing like this at all")).toEqual([]);
    const app = api(store, ctx.models, null, () => [], ctx);
    const r = await app.request("/api/search?q=discipline", {
      headers: { host: "127.0.0.1:4317" },
    });
    expect(((await r.json()) as unknown[]).length).toBe(2);
  });
});
