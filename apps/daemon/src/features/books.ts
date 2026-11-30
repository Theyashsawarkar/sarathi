/**
 * Books with Vāgdevī: reading, pace, highlights, suggestions.
 *
 * - Sync (nightly at 21:00, `sarathi books sync`, or Vāgdevī pushing to
 *   POST /api/books/import): Vāgdevī's shelf and current book through
 *   ekatva (`books`, `reading`; the newer `readingLog`, `highlights` and
 *   `suggest` are proposed in docs/vagdevi-integration.md and used when
 *   there), plus any `vagdevi` events from the emit socket.
 * - Pages read a day → metrics "pages_read" (one row a day); the pace and
 *   a pages-a-day target (setting `readingPagesPerDay`, 20) go to the
 *   planner as reading karma.
 * - Suggestions ("Sārathi suggests") from goals, facts and what the user
 *   keeps talking about, weekly; sent to Vāgdevī when it can take them.
 * - Book talks in Saṃvāda every fifth of a book and at the end (a GAP in
 *   the context; the `book_talk` action records one).
 */
import { addDays, bookTalkDue, matches, pagesByDay, readingPace, sortBy } from "@sarathi/core";
import { books as booksT, events, goals, highlights, metrics, profileFacts } from "@sarathi/db";
import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { dayIn } from "../store.js";
import { callVagdevi, notYet } from "./books/vagdevi.js";
import { dayStart } from "./career/days.js";
import type { Ctx, Feature } from "./types.js";
import { wrap } from "./util.js";

export { setPhoneCaller } from "./books/vagdevi.js";

type BookRow = typeof booksT.$inferSelect;

/** What Vāgdevī gives (today's methods, and the proposed ones). */
export const Snapshot = z.object({
  books: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]).transform(String),
        title: z.string().min(1).max(300),
        author: z.string().max(200).nullish(),
        kind: z.string().nullish(),
        /** percent read, 0–100 */
        read: z.number().min(0).max(100).nullish(),
        page: z.number().int().min(0).nullish(),
        total: z.number().int().min(0).nullish(),
        state: z.enum(["reading", "finished", "dropped"]).nullish(),
      }),
    )
    .max(5000)
    .default([]),
  reading: z
    .object({
      id: z.union([z.string(), z.number()]).transform(String),
      title: z.string(),
      page: z.number().int().min(0),
      total: z.number().int().min(0),
      read: z.number().min(0).max(100).nullish(),
    })
    .nullish(),
  /** proposed: pages read per day per book */
  log: z
    .array(
      z.object({
        bookId: z.union([z.string(), z.number()]).transform(String),
        day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        pages: z.number().min(0).max(2000),
        minutes: z.number().min(0).nullish(),
      }),
    )
    .max(5000)
    .default([]),
  /** proposed */
  highlights: z
    .array(
      z.object({
        bookId: z.union([z.string(), z.number()]).transform(String),
        text: z.string().min(1).max(4000),
        note: z.string().max(4000).nullish(),
        at: z.string().nullish(),
      }),
    )
    .max(5000)
    .default([]),
});
export type Snapshot = z.input<typeof Snapshot>;

async function byExternal(ctx: Ctx, uid: number, ext: string) {
  const [r] = await ctx.store.db
    .select()
    .from(booksT)
    .where(and(eq(booksT.userId, uid), eq(booksT.externalId, ext)))
    .limit(1);
  return r ?? null;
}

/** Records a page position for a book (one per change), the base of pages-per-day. */
async function snapshotPage(ctx: Ctx, uid: number, bookId: number, page: number) {
  const [last] = await ctx.store.db
    .select()
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, uid),
        eq(metrics.kind, "book_page"),
        sql`${metrics.data}->>'bookId' = ${String(bookId)}`,
      ),
    )
    .orderBy(desc(metrics.at))
    .limit(1);
  if (last && last.value === page) return;
  await ctx.store.db
    .insert(metrics)
    .values({
      userId: uid,
      kind: "book_page",
      at: ctx.store.now(),
      value: page,
      unit: "page",
      source: "vagdevi",
      data: { bookId: String(bookId) },
    })
    .onConflictDoNothing();
}

/** Recomputes metrics "pages_read" for the last `days` days from page snapshots (and the log when Vāgdevī sends one). */
async function recomputePagesRead(
  ctx: Ctx,
  uid: number,
  tz: string,
  days = 30,
  logged: Record<string, number> = {},
) {
  const today = dayIn(tz, ctx.store.now());
  const from = dayStart(tz, addDays(today, -days - 1));
  const rows = await ctx.store.db
    .select()
    .from(metrics)
    .where(and(eq(metrics.userId, uid), eq(metrics.kind, "book_page"), gte(metrics.at, from)));
  // the position just before the window counts as the start
  const per = pagesByDay(
    rows.map((r) => ({ book: String(r.data.bookId), day: dayIn(tz, r.at), page: r.value })),
  );
  for (const [day, pages] of Object.entries(logged)) per[day] = Math.max(per[day] ?? 0, pages);
  for (const [day, pages] of Object.entries(per)) {
    await ctx.store.db
      .insert(metrics)
      .values({
        userId: uid,
        kind: "pages_read",
        at: dayStart(tz, day),
        value: pages,
        unit: "pages",
        source: "vagdevi",
      })
      .onConflictDoUpdate({
        target: [metrics.userId, metrics.kind, metrics.at, metrics.source],
        set: { value: pages },
      });
  }
}

/** Saves what Vāgdevī said: books, positions, the log and highlights. */
export async function applySnapshot(ctx: Ctx, raw: Snapshot) {
  const snap = Snapshot.parse(raw);
  const u = await ctx.store.user();
  const now = ctx.store.now();
  let changed = 0;
  const idOf = new Map<string, number>();
  const all = [...snap.books];
  if (snap.reading && !all.some((b) => b.id === snap.reading!.id))
    all.push({ id: snap.reading.id, title: snap.reading.title, read: snap.reading.read ?? null });
  for (const b of all) {
    const cur = snap.reading?.id === b.id ? snap.reading : null;
    const total = cur?.total || b.total || null;
    const pos = cur?.page ?? b.page ?? null;
    const read =
      cur?.read ?? b.read ?? (pos != null && total ? Math.min(100, (100 * pos) / total) : null);
    const page =
      cur?.page ?? b.page ?? (read != null && total ? Math.round((read / 100) * total) : null);
    let row = await byExternal(ctx, u.id, b.id);
    if (!row) {
      // a suggestion that is now on the shelf
      const [sug] = await ctx.store.db
        .select()
        .from(booksT)
        .where(
          and(
            eq(booksT.userId, u.id),
            isNull(booksT.externalId),
            sql`lower(${booksT.title}) = lower(${b.title})`,
          ),
        )
        .limit(1);
      row = sug ?? null;
    }
    const status =
      b.state ??
      (read != null && read >= 99
        ? "finished"
        : read != null && read > 0
          ? "reading"
          : row?.status === "suggested"
            ? "suggested"
            : (row?.status ?? "shelf"));
    const progress = read != null ? Math.round(read * 10) / 1000 : (row?.progress ?? null);
    const set = {
      externalId: b.id,
      title: b.title,
      author: b.author ?? row?.author ?? null,
      pages: total ?? row?.pages ?? null,
      progress,
      status: row?.status === "dropped" && status !== "finished" && !b.state ? "dropped" : status,
      startedAt: row?.startedAt ?? (status === "reading" || status === "finished" ? now : null),
      finishedAt: status === "finished" ? (row?.finishedAt ?? now) : null,
    };
    if (row) {
      const diff = (Object.keys(set) as (keyof typeof set)[]).some(
        (k) =>
          String(set[k] ?? "") !== String((row as Record<string, unknown>)[k] ?? "") &&
          !(set[k] instanceof Date),
      );
      if (diff) {
        await ctx.store.db.update(booksT).set(set).where(eq(booksT.id, row.id));
        changed++;
      }
      idOf.set(b.id, row.id);
    } else {
      const [r] = await ctx.store.db
        .insert(booksT)
        .values({ userId: u.id, ...set })
        .returning();
      idOf.set(b.id, r!.id);
      changed++;
    }
    if (page != null) await snapshotPage(ctx, u.id, idOf.get(b.id)!, page);
  }
  // highlights, deduped by text per book
  let added = 0;
  for (const h of snap.highlights) {
    const bookId = idOf.get(h.bookId) ?? (await byExternal(ctx, u.id, h.bookId))?.id;
    if (!bookId) continue;
    const [dupe] = await ctx.store.db
      .select({ id: highlights.id })
      .from(highlights)
      .where(and(eq(highlights.bookId, bookId), eq(highlights.text, h.text)))
      .limit(1);
    if (dupe) continue;
    const at = h.at ? new Date(h.at) : now;
    await ctx.store.db.insert(highlights).values({
      bookId,
      text: h.text,
      note: h.note ?? null,
      at: Number.isNaN(at.getTime()) ? now : at,
    });
    added++;
  }
  const logged: Record<string, number> = {};
  for (const l of snap.log) logged[l.day] = (logged[l.day] ?? 0) + l.pages;
  await recomputePagesRead(ctx, u.id, u.timezone, 30, logged);
  return { books: all.length, changed, highlights: added };
}

/** Vāgdevī's events from the emit socket since the last sync, as a snapshot. */
async function emitted(ctx: Ctx, since: Date | null): Promise<Snapshot> {
  const rows = await ctx.store.events({
    source: "vagdevi",
    ...(since ? { from: since } : {}),
    limit: 5000,
    sort: "oldest",
  });
  const snap: Required<Pick<z.input<typeof Snapshot>, "books" | "highlights">> = {
    books: [],
    highlights: [],
  };
  for (const r of rows) {
    const d = r.data as Record<string, unknown>;
    const id = d.bookId ?? d.id;
    if (id == null || typeof d.title !== "string") continue;
    if (r.kind === "highlight" && typeof d.text === "string")
      snap.highlights.push({
        bookId: String(id),
        text: d.text,
        note: (d.note as string) ?? null,
        at: r.at.toISOString(),
      });
    else if (["progress", "finished", "dropped", "opened"].includes(r.kind)) {
      const i = snap.books.findIndex((b) => b.id === String(id));
      const b = {
        id: String(id),
        title: d.title,
        ...(typeof d.author === "string" ? { author: d.author } : {}),
        ...(typeof d.page === "number" ? { page: d.page } : {}),
        ...(typeof d.total === "number" ? { total: d.total } : {}),
        ...(typeof d.read === "number" ? { read: d.read } : {}),
        ...(r.kind === "finished"
          ? { state: "finished" as const }
          : r.kind === "dropped"
            ? { state: "dropped" as const }
            : {}),
      };
      if (i >= 0) snap.books[i] = { ...snap.books[i]!, ...b };
      else snap.books.push(b);
    }
  }
  if (!snap.highlights.length) return { books: snap.books };
  return snap;
}

/** Pulls from Vāgdevī (and its emitted events) and saves it. */
export async function syncBooks(ctx: Ctx) {
  const u = await ctx.store.user();
  const since =
    typeof u.settings.booksSyncedAt === "string" ? new Date(u.settings.booksSyncedAt) : null;
  const started = ctx.store.now();
  const out: { phone: string; books: number; changed: number; highlights: number } = {
    phone: "ok",
    books: 0,
    changed: 0,
    highlights: 0,
  };
  const add = (r: { books: number; changed: number; highlights: number }) => {
    out.books += r.books;
    out.changed += r.changed;
    out.highlights += r.highlights;
  };
  add(await applySnapshot(ctx, await emitted(ctx, since)));
  try {
    const shelf = (await callVagdevi("books")) as Snapshot["books"];
    const reading = (await callVagdevi("reading")) as Snapshot["reading"];
    const snap: Snapshot = { books: shelf ?? [], reading: reading ?? null };
    const sinceDay = since ? dayIn(u.timezone, since) : addDays(dayIn(u.timezone, started), -30);
    for (const [method, key] of [
      ["readingLog", "log"],
      ["highlights", "highlights"],
    ] as const)
      try {
        (snap as Record<string, unknown>)[key] = await callVagdevi(method, { since: sinceDay });
      } catch (e) {
        if (!notYet(e)) throw e;
      }
    add(await applySnapshot(ctx, snap));
  } catch (e) {
    out.phone = `Vāgdevī wasn't reached: ${e instanceof Error ? e.message : String(e)}`;
  }
  await ctx.store.updateUser({ settings: { booksSyncedAt: started.toISOString() } });
  return out;
}

// ---------- reading ----------

export async function listBooks(
  ctx: Ctx,
  opts: { q?: string; sort?: string; status?: string } = {},
) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db.select().from(booksT).where(eq(booksT.userId, u.id));
  const counts = await ctx.store.db
    .select({ bookId: highlights.bookId, n: sql<number>`count(*)::int` })
    .from(highlights)
    .innerJoin(booksT, eq(highlights.bookId, booksT.id))
    .where(eq(booksT.userId, u.id))
    .groupBy(highlights.bookId);
  const hl = new Map(counts.map((c) => [c.bookId, c.n]));
  const hit = rows.filter(
    (b) =>
      (!opts.status || b.status === opts.status) &&
      matches([b.title, b.author, b.why, b.status], opts.q),
  );
  const keys: Record<string, [(b: BookRow) => string | number | null, "asc" | "desc"]> = {
    newest: [(b) => b.createdAt.getTime(), "desc"],
    oldest: [(b) => b.createdAt.getTime(), "asc"],
    name: [(b) => b.title, "asc"],
    "name-desc": [(b) => b.title, "desc"],
    author: [(b) => b.author, "asc"],
    progress: [(b) => b.progress, "desc"],
    finished: [(b) => b.finishedAt?.getTime() ?? null, "desc"],
  };
  const [key, dir] = keys[opts.sort ?? "newest"] ?? keys.newest!;
  return sortBy(hit, key, dir).map((b) => ({ ...b, highlights: hl.get(b.id) ?? 0 }));
}

export async function listHighlights(
  ctx: Ctx,
  opts: { q?: string; sort?: string; bookId?: number } = {},
) {
  const u = await ctx.store.user();
  const rows = await ctx.store.db
    .select({
      id: highlights.id,
      text: highlights.text,
      note: highlights.note,
      at: highlights.at,
      bookId: highlights.bookId,
      title: booksT.title,
      author: booksT.author,
    })
    .from(highlights)
    .innerJoin(booksT, eq(highlights.bookId, booksT.id))
    .where(
      and(eq(booksT.userId, u.id), ...(opts.bookId ? [eq(highlights.bookId, opts.bookId)] : [])),
    );
  const hit = rows.filter((h) => matches([h.text, h.note, h.title, h.author], opts.q));
  const keys: Record<
    string,
    [(h: (typeof rows)[number]) => string | number | null, "asc" | "desc"]
  > = {
    newest: [(h) => h.at.getTime(), "desc"],
    oldest: [(h) => h.at.getTime(), "asc"],
    name: [(h) => h.title, "asc"],
    "name-desc": [(h) => h.title, "desc"],
  };
  const [key, dir] = keys[opts.sort ?? "newest"] ?? keys.newest!;
  return sortBy(hit, key, dir);
}

/** Pages a day: per day for the last weeks, the pace (14 days) and the target. */
export async function pace(ctx: Ctx, days = 28) {
  const u = await ctx.store.user();
  const today = dayIn(u.timezone, ctx.store.now());
  const rows = await ctx.store.db
    .select()
    .from(metrics)
    .where(
      and(
        eq(metrics.userId, u.id),
        eq(metrics.kind, "pages_read"),
        gte(metrics.at, dayStart(u.timezone, addDays(today, -days))),
      ),
    );
  const per: Record<string, number> = {};
  for (const r of rows)
    per[dayIn(u.timezone, r.at)] = (per[dayIn(u.timezone, r.at)] ?? 0) + r.value;
  const target = Number(u.settings.readingPagesPerDay ?? 20) || 20;
  return { today, perDay: per, pace: readingPace(per, today, 14), target };
}

async function lastTalk(ctx: Ctx, bookId: number): Promise<number | null> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(events)
    .where(
      and(
        eq(events.userId, u.id),
        eq(events.source, "books"),
        eq(events.kind, "talk"),
        sql`${events.data}->>'bookId' = ${String(bookId)}`,
      ),
    )
    .orderBy(desc(events.at))
    .limit(1);
  return r ? Number(r.data.progress ?? 0) : null;
}

async function findBook(ctx: Ctx, title: string): Promise<BookRow | null> {
  const u = await ctx.store.user();
  const rows = await ctx.store.db.select().from(booksT).where(eq(booksT.userId, u.id));
  return (
    rows.find((b) => b.title.toLowerCase() === title.trim().toLowerCase()) ??
    rows.find((b) => matches([b.title, b.author], title)) ??
    null
  );
}

export async function recordTalk(ctx: Ctx, a: { book: string; note?: string }) {
  const b = await findBook(ctx, a.book);
  if (!b) throw new Error(`no book like "${a.book}"`);
  await ctx.store.addEvents([
    {
      source: "books",
      kind: "talk",
      at: ctx.store.now(),
      data: {
        bookId: String(b.id),
        title: b.title,
        progress: b.progress ?? 0,
        ...(a.note ? { note: a.note } : {}),
      },
    },
  ]);
  return { book: b.title, progress: b.progress };
}

// ---------- suggestions ----------

const SuggestOut = z.object({
  books: z
    .array(
      z.object({ title: z.string().min(1), author: z.string().nullish(), why: z.string().min(1) }),
    )
    .catch([]),
});

export async function addBook(
  ctx: Ctx,
  a: { title: string; author?: string | null; why?: string | null; status?: string },
) {
  const u = await ctx.store.user();
  const have = await findBook(ctx, a.title);
  if (have && have.title.toLowerCase() === a.title.trim().toLowerCase())
    return { book: have, added: false };
  const [r] = await ctx.store.db
    .insert(booksT)
    .values({
      userId: u.id,
      title: a.title.trim(),
      author: a.author ?? null,
      why: a.why ?? null,
      status: a.status ?? "suggested",
    })
    .returning();
  return { book: r!, added: true };
}

/** Asks the model for books that fit the goals and what the user keeps coming back to; sends them to Vāgdevī. */
export async function suggestBooks(ctx: Ctx, n = 3) {
  const u = await ctx.store.user();
  const gs = await ctx.store.db
    .select()
    .from(goals)
    .where(and(eq(goals.userId, u.id), eq(goals.status, "active")));
  const facts = await ctx.store.db
    .select()
    .from(profileFacts)
    .where(
      and(
        eq(profileFacts.userId, u.id),
        isNull(profileFacts.supersededAt),
        inArray(profileFacts.area, ["mind", "career", "people", "habits", "values", "books"]),
      ),
    )
    .limit(80);
  const talk = (await ctx.store.messages({ limit: 80 }))
    .filter((m) => m.role === "user")
    .map((m) => m.content.slice(0, 200));
  const known = await listBooks(ctx);
  const { value } = await ctx.models.json("books", {
    messages: [
      {
        role: "system",
        content:
          `You suggest ${n} real, published books (no inventions; name the author) for this person, from their goals, what they know, and what they keep coming back to in their talks. ` +
          "Prefer books that serve a goal or a theme they return to; vary them (one practical, one deeper). Skip books they have or were already suggested. " +
          'In why, one sentence in plain words that names the goal or theme ("you keep coming back to discipline"). Answer {"books":[{"title","author","why"}]}.',
      },
      {
        role: "user",
        content: JSON.stringify({
          goals: gs.map((g) => ({ area: g.area, title: g.title, why: g.why })),
          facts: facts.map((f) => `${f.area}/${f.key}: ${f.value}`),
          recentWords: talk,
          books: known.map((b) => `${b.title} (${b.status})`),
        }),
      },
    ],
    temperature: 0.6,
  });
  const out = [];
  for (const s of SuggestOut.parse(value).books.slice(0, n)) {
    const r = await addBook(ctx, {
      title: s.title,
      author: s.author ?? null,
      why: s.why,
      status: "suggested",
    });
    if (!r.added) continue;
    let sent = "sent";
    try {
      await callVagdevi("suggest", {
        title: s.title,
        author: s.author ?? null,
        why: s.why,
        from: "Sārathi suggests",
      });
    } catch (e) {
      sent = notYet(e)
        ? "Vāgdevī can't take suggestions yet"
        : `not sent: ${e instanceof Error ? e.message : String(e)}`;
    }
    out.push({ ...r.book, sent });
  }
  return out;
}

// ---------- the feature ----------

const BookTalk = z.object({
  type: z.literal("book_talk"),
  book: z.string().min(1),
  note: z.string().optional(),
});

export const books: Feature = {
  name: "books",
  jobs: [
    {
      name: "sync",
      setting: "booksSyncAt",
      fallback: "21:00",
      run: async (ctx) => void (await syncBooks(ctx)),
    },
    { name: "suggest", cron: "0 11 * * 6", run: async (ctx) => void (await suggestBooks(ctx)) },
  ],
  actions: [
    {
      type: "book_talk",
      example: '{"type":"book_talk","book":"Deep Work","note":"talked about attention residue"}',
      when: "you just talked with the user about a book they are reading",
      schema: BookTalk,
      run: (ctx, a) => recordTalk(ctx, a as z.infer<typeof BookTalk>),
    },
  ],
  async context(ctx) {
    const reading = await listBooks(ctx, { status: "reading", sort: "progress" });
    const lines: string[] = [];
    const p = await pace(ctx);
    if (reading.length) {
      lines.push(
        `Reading: ${reading
          .slice(0, 3)
          .map(
            (b) =>
              `"${b.title}"${b.author ? ` by ${b.author}` : ""} ${Math.round((b.progress ?? 0) * 100)}%${b.pages ? ` of ${b.pages} p` : ""}`,
          )
          .join(
            "; ",
          )}. Pace ${p.pace} pages/day (target ${p.target}): plan a reading karma (area mind) of about ${p.target} pages.`,
      );
      for (const b of reading.slice(0, 3)) {
        const last = await lastTalk(ctx, b.id);
        if (!bookTalkDue(b.progress ?? 0, last, false)) continue;
        const hl = await listHighlights(ctx, { bookId: b.id });
        lines.push(
          `GAP (book talk, when it fits): talk about "${b.title}" (now ${Math.round((b.progress ?? 0) * 100)}%, last talk at ${Math.round((last ?? 0) * 100)}%)${
            hl.length
              ? `; their highlights: ${hl
                  .slice(0, 3)
                  .map((h) => `"${h.text.slice(0, 140)}"`)
                  .join(" ")}`
              : ""
          }. Then send book_talk.`,
        );
        break;
      }
    }
    const finished = await listBooks(ctx, { status: "finished", sort: "finished" });
    for (const b of finished.slice(0, 2)) {
      const last = await lastTalk(ctx, b.id);
      if (bookTalkDue(1, last, true)) {
        lines.push(
          `GAP (book talk): they finished "${b.title}": ask what stays with them. Then send book_talk.`,
        );
        break;
      }
    }
    const sug = await listBooks(ctx, { status: "suggested" });
    if (sug.length)
      lines.push(
        `Suggested books waiting: ${sug
          .slice(0, 3)
          .map((b) => `"${b.title}"`)
          .join(", ")}`,
      );
    return lines.length ? lines.join("\n") : null;
  },
  routes(app, ctx) {
    app.get("/api/books", async (c) =>
      c.json(
        await listBooks(ctx, {
          q: c.req.query("q") ?? "",
          sort: c.req.query("sort") ?? "newest",
          ...(c.req.query("status") ? { status: c.req.query("status")! } : {}),
        }),
      ),
    );
    app.post("/api/books", async (c) => {
      const b = z
        .object({
          title: z.string().min(1).max(300),
          author: z.string().max(200).optional(),
          why: z.string().max(1000).optional(),
          status: z.enum(["suggested", "reading", "finished", "dropped", "shelf"]).optional(),
        })
        .safeParse(await c.req.json());
      if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "bad input" }, 400);
      return c.json(await addBook(ctx, b.data));
    });
    app.post("/api/books/:id/status", async (c) => {
      const b = z
        .object({ status: z.enum(["suggested", "reading", "finished", "dropped", "shelf"]) })
        .safeParse(await c.req.json());
      if (!b.success) return c.json({ error: "send { status }" }, 400);
      const u = await ctx.store.user();
      const [r] = await ctx.store.db
        .update(booksT)
        .set({
          status: b.data.status,
          ...(b.data.status === "finished" ? { finishedAt: ctx.store.now(), progress: 1 } : {}),
        })
        .where(and(eq(booksT.id, Number(c.req.param("id"))), eq(booksT.userId, u.id)))
        .returning();
      return r ? c.json(r) : c.json({ error: "no such book" }, 404);
    });
    app.get("/api/highlights", async (c) =>
      c.json(
        await listHighlights(ctx, {
          q: c.req.query("q") ?? "",
          sort: c.req.query("sort") ?? "newest",
          ...(c.req.query("book") ? { bookId: Number(c.req.query("book")) } : {}),
        }),
      ),
    );
    app.get("/api/books/pace", async (c) => c.json(await pace(ctx)));
    app.post("/api/books/sync", async (c) => c.json(await syncBooks(ctx)));
    app.post("/api/books/suggest", async (c) => c.json(await suggestBooks(ctx)));
    /** Vāgdevī (or anything) pushing a snapshot in the shape of docs/vagdevi-integration.md. */
    app.post("/api/books/import", async (c) => {
      const b = Snapshot.safeParse(await c.req.json());
      if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "bad input" }, 400);
      return c.json(await applySnapshot(ctx, b.data));
    });
  },
  tools(s, ctx) {
    s.registerTool(
      "sarathi_books",
      {
        description:
          "The user's books (from Vāgdevī and Sārathi's suggestions): status, progress, highlights count; plus the reading pace.",
        inputSchema: {
          q: z.string().optional(),
          status: z.enum(["suggested", "reading", "finished", "dropped", "shelf"]).optional(),
        },
      },
      wrap(async (a: { q?: string; status?: string }) => ({
        books: await listBooks(ctx, a),
        pace: await pace(ctx),
      })),
    );
    s.registerTool(
      "sarathi_highlights",
      {
        description: "Highlights from the user's books (search by words).",
        inputSchema: { q: z.string().optional() },
      },
      wrap(async (a: { q?: string }) => listHighlights(ctx, a)),
    );
    s.registerTool(
      "sarathi_book_add",
      {
        description:
          'Add a book: a suggestion ("Sārathi suggests", with why) or one they\'re reading. Real, published books only.',
        inputSchema: {
          title: z.string(),
          author: z.string().optional(),
          why: z.string().optional(),
          status: z.enum(["suggested", "reading", "finished"]).optional(),
        },
      },
      wrap(async (a: { title: string; author?: string; why?: string; status?: string }) =>
        addBook(ctx, a),
      ),
    );
    s.registerTool(
      "sarathi_books_sync",
      { description: "Pull reading data from Vāgdevī on the phone now (through ekatva)." },
      wrap(async () => syncBooks(ctx)),
    );
  },
  cli(program, withCtx) {
    const b = program
      .command("books")
      .description("Books: what you're reading, suggestions")
      .argument("[search...]")
      .action(
        withCtx(async (ctx, q: string[]) => {
          const rows = await listBooks(ctx, { q: q.join(" "), sort: "progress" });
          if (!rows.length)
            return console.log("No books yet: `sarathi books sync` pulls them from Vāgdevī.");
          for (const r of rows)
            console.log(
              `${r.status.padEnd(9)} ${String(Math.round((r.progress ?? 0) * 100)).padStart(3)}%  ${r.title}${r.author ? ` (${r.author})` : ""}`,
            );
          const p = await pace(ctx);
          console.log(`pace ${p.pace} pages/day, target ${p.target}`);
        }),
      );
    b.command("sync")
      .description("Pull from Vāgdevī now")
      .action(withCtx(async (ctx) => console.log(JSON.stringify(await syncBooks(ctx)))));
    b.command("suggest")
      .description("Suggest books from your goals and talks")
      .action(
        withCtx(async (ctx) => {
          for (const s of await suggestBooks(ctx))
            console.log(`${s.title}${s.author ? ` (${s.author})` : ""}: ${s.why} [${s.sent}]`);
        }),
      );
  },
};
