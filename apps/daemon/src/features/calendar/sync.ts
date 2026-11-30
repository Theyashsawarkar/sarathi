/**
 * Calendar sync, both ways.
 *
 * Read: an incremental sync (Google's syncToken) of the user's calendars and
 * the Sārathi calendar into `calendar_events`. It runs when the daemon
 * starts, before the nightly plan, in the 05:00 morning refresh, and on
 * demand; there is no polling. (Google's push notifications need a public
 * HTTPS address: see docs in calendar.ts for how ekatva's tunnel can carry them.)
 *
 * Write: karma go to a separate "Sārathi" calendar (made once), the kinds
 * the user chose (all, timed, main). Changes flow back: a moved Sārathi
 * event moves its karma, a deleted one skips it (both are deviations), and a
 * new meeting that clashes with the rest of today re-plans it.
 */
import {
  addDays,
  type CalendarWrite,
  changeOf,
  clashes,
  type EventRow,
  eventRow,
  type GoogleEvent,
  karmaEvent,
  karmaToWrite,
  localParts,
  sameAsKarma,
  zonedTime,
} from "@sarathi/core";
import { calendarEvents, deviations, karma } from "@sarathi/db";
import { and, eq, gte, lt, ne } from "drizzle-orm";
import { replanRest } from "../../brain.js";
import { timeIn } from "../../store.js";
import type { Ctx } from "../types.js";
import {
  type EventList,
  GoogleError,
  gapi,
  loadClient,
  loadToken,
  NotConnected,
} from "./google.js";

export interface CalSettings {
  connectedAt?: string | null;
  account?: string | null;
  write?: CalendarWrite;
  /** the user's calendars to read (default: primary) */
  read?: string[];
  sarathiId?: string | null;
  /** Google's sync token per calendar */
  sync?: Record<string, string>;
  lastSyncAt?: string | null;
  lastError?: string | null;
  /** the secret a push relay must send (see docs in calendar.ts) */
  channelToken?: string | null;
}

export async function calSettings(ctx: Ctx): Promise<CalSettings> {
  const u = await ctx.store.user();
  return ((u.settings as Record<string, unknown>).calendar ?? {}) as CalSettings;
}

export async function setCal(ctx: Ctx, patch: Partial<CalSettings>): Promise<CalSettings> {
  const cur = await calSettings(ctx);
  const next = { ...cur, ...patch };
  await ctx.store.updateUser({ settings: { calendar: next } });
  return next;
}

/** Connected = a token on disk and the database knows it was connected. */
export async function connected(ctx: Ctx): Promise<boolean> {
  return !!loadToken() && !!(await calSettings(ctx)).connectedAt;
}

export async function status(ctx: Ctx) {
  const c = await calSettings(ctx);
  const client = loadClient();
  return {
    connected: await connected(ctx),
    client: client ? client.path : null,
    account: c.account ?? null,
    write: c.write ?? "timed",
    read: c.read ?? ["primary"],
    sarathiCalendar: c.sarathiId ?? null,
    lastSyncAt: c.lastSyncAt ?? null,
    lastError: c.lastError ?? null,
  };
}

/** After a sign-in: remember it, find the account, make the Sārathi calendar, first sync. */
export async function afterSignIn(ctx: Ctx) {
  let account: string | null = null;
  try {
    account = (await gapi<{ id: string }>("GET", "/calendars/primary")).id;
  } catch {}
  await setCal(ctx, {
    connectedAt: ctx.store.now().toISOString(),
    account,
    sync: {},
    lastError: null,
  });
  await sarathiCalendar(ctx);
  return sync(ctx, { replan: false });
}

/** Forgets the connection in the database (the token file is removed by the caller). */
export async function disconnect(ctx: Ctx) {
  await setCal(ctx, { connectedAt: null, sync: {}, sarathiId: null });
}

/** The "Sārathi" calendar: found among the user's calendars or made once. */
export async function sarathiCalendar(ctx: Ctx): Promise<string> {
  const c = await calSettings(ctx);
  if (c.sarathiId) return c.sarathiId;
  const list = await gapi<{ items?: { id: string; summary?: string }[] }>(
    "GET",
    "/users/me/calendarList?minAccessRole=owner",
  );
  let id = list.items?.find((x) => x.summary === "Sārathi")?.id;
  if (!id) {
    const u = await ctx.store.user();
    const made = await gapi<{ id: string }>("POST", "/calendars", {
      summary: "Sārathi",
      description: "Karma from Sārathi. Move or delete one here and Sārathi follows.",
      timeZone: u.timezone,
    });
    id = made.id;
  }
  await setCal(ctx, { sarathiId: id });
  return id;
}

async function upsert(ctx: Ctx, calendarId: string, r: EventRow) {
  const u = await ctx.store.user();
  const values = {
    userId: u.id,
    calendarId,
    googleId: r.googleId,
    etag: r.etag,
    title: r.title,
    start: r.start,
    end: r.end,
    allDay: r.allDay,
    status: r.status,
    karmaId: r.karmaId,
    data: r.data,
    updatedAt: ctx.store.now(),
  };
  const [row] = await ctx.store.db
    .insert(calendarEvents)
    .values(values)
    .onConflictDoUpdate({
      target: [calendarEvents.userId, calendarEvents.calendarId, calendarEvents.googleId],
      set: values,
    })
    .returning();
  return row!;
}

async function existing(ctx: Ctx, calendarId: string, googleId: string) {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, u.id),
        eq(calendarEvents.calendarId, calendarId),
        eq(calendarEvents.googleId, googleId),
      ),
    );
  return r ?? null;
}

/** Pulls one calendar's changes since its sync token (or the last 30 days on a first sync). */
async function pull(ctx: Ctx, calendarId: string, tokens: Record<string, string>) {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const changed: { row: EventRow; before: Awaited<ReturnType<typeof existing>> }[] = [];
  let full = !tokens[calendarId];
  let pageToken: string | undefined;
  for (let guard = 0; guard < 100; guard++) {
    const q = new URLSearchParams({ singleEvents: "true", showDeleted: "true", maxResults: "250" });
    if (tokens[calendarId]) q.set("syncToken", tokens[calendarId]!);
    else q.set("timeMin", zonedTime(addDays(today, -30), "00:00", u.timezone).toISOString());
    if (pageToken) q.set("pageToken", pageToken);
    let page: EventList;
    try {
      page = await gapi<EventList>(
        "GET",
        `/calendars/${encodeURIComponent(calendarId)}/events?${q}`,
      );
    } catch (e) {
      if (e instanceof GoogleError && e.status === 410 && tokens[calendarId]) {
        // the token expired: start again with a full sync
        delete tokens[calendarId];
        full = true;
        pageToken = undefined;
        changed.length = 0;
        continue;
      }
      throw e;
    }
    for (const ev of page.items ?? []) {
      const row = eventRow(ev, u.timezone);
      const before = await existing(ctx, calendarId, row.googleId);
      if (!before && row.status === "cancelled") continue;
      await upsert(ctx, calendarId, row);
      changed.push({ row, before });
    }
    if (page.nextPageToken) {
      pageToken = page.nextPageToken;
      continue;
    }
    if (page.nextSyncToken) tokens[calendarId] = page.nextSyncToken;
    break;
  }
  return { changed, full };
}

export interface SyncResult {
  skipped?: string;
  calendars: number;
  changed: number;
  flowedBack: string[];
  replanned: string | null;
}

/** The incremental sync of every calendar read, then the changes that flow back. */
export async function sync(ctx: Ctx, o: { replan?: boolean } = {}): Promise<SyncResult> {
  const out: SyncResult = { calendars: 0, changed: 0, flowedBack: [], replanned: null };
  if (!(await connected(ctx))) return { ...out, skipped: "not connected" };
  const c = await calSettings(ctx);
  const tokens = { ...(c.sync ?? {}) };
  const sid = c.sarathiId ?? null;
  const ids = [...new Set([...(c.read ?? ["primary"]), ...(sid ? [sid] : [])])];
  const theirs: EventRow[] = [];
  try {
    for (const id of ids) {
      const r = await pull(ctx, id, tokens);
      out.calendars++;
      out.changed += r.changed.length;
      if (id === sid) {
        for (const ch of r.changed) out.flowedBack.push(...(await flowBack(ctx, sid, ch.row)));
      } else if (!r.full) {
        for (const ch of r.changed) {
          const b = ch.before;
          const moved =
            !b ||
            b.start?.getTime() !== ch.row.start?.getTime() ||
            b.end?.getTime() !== ch.row.end?.getTime();
          if (moved && ch.row.status === "confirmed") theirs.push(ch.row);
        }
      }
    }
    await setCal(ctx, { sync: tokens, lastSyncAt: ctx.store.now().toISOString(), lastError: null });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await setCal(ctx, { sync: tokens, lastError: msg }).catch(() => {});
    if (e instanceof NotConnected) return { ...out, skipped: msg };
    throw e;
  }
  if (o.replan !== false && theirs.length) out.replanned = await clashReplan(ctx, theirs);
  return out;
}

/** A Sārathi event the user changed in Google: move or skip its karma. */
async function flowBack(ctx: Ctx, sid: string, row: EventRow): Promise<string[]> {
  if (!row.karmaId) return [];
  const u = await ctx.store.user();
  const [k] = await ctx.store.db
    .select()
    .from(karma)
    .where(and(eq(karma.id, row.karmaId), eq(karma.userId, u.id)));
  if (k?.status !== "pending") return [];
  const ch = changeOf(row, k, u.timezone);
  if (ch.kind === "none") return [];
  if (ch.kind === "deleted") {
    await ctx.store.skip(k.id, "removed from Google Calendar");
    return [`skipped “${k.title}” (deleted in Google Calendar)`];
  }
  if (ch.day !== k.day) {
    const moved = await ctx.store.move(k.id, ch.day, ch.at ?? undefined);
    await ctx.store.db
      .update(karma)
      .set({ calendarEventId: row.googleId })
      .where(eq(karma.id, moved.id));
    // the event now carries the new karma
    await gapi(
      "PATCH",
      `/calendars/${encodeURIComponent(sid)}/events/${encodeURIComponent(row.googleId)}`,
      {
        extendedProperties: karmaEvent(moved, u.timezone).extendedProperties,
      },
    ).catch(() => {});
    await ctx.store.db
      .update(calendarEvents)
      .set({ karmaId: moved.id })
      .where(
        and(
          eq(calendarEvents.userId, u.id),
          eq(calendarEvents.calendarId, sid),
          eq(calendarEvents.googleId, row.googleId),
        ),
      );
    return [`moved “${k.title}” to ${ch.day}${ch.at ? ` ${ch.at}` : ""}`];
  }
  await ctx.store.db.update(karma).set({ at: ch.at }).where(eq(karma.id, k.id));
  await ctx.store.db.insert(deviations).values({
    userId: u.id,
    day: k.day,
    karmaId: k.id,
    what: `Moved “${k.title}” from ${k.at ?? "any time"} to ${ch.at ?? "any time"} in Google Calendar`,
  });
  return [`moved “${k.title}” to ${ch.at ?? "any time"}`];
}

/** New or moved meetings that clash with the rest of today re-plan it, once. */
async function clashReplan(ctx: Ctx, rows: EventRow[]): Promise<string | null> {
  const u = await ctx.store.user();
  const today = await ctx.store.today();
  const now = timeIn(u.timezone, ctx.store.now());
  const list = await ctx.store.day(today);
  const hit = clashes(list, rows, today, u.timezone, now);
  if (!hit.length) return null;
  const note = `A meeting now clashes with the plan: ${hit
    .map((h) => `“${h.event}” at ${h.at} overlaps “${h.karma.title}” (${h.karma.at})`)
    .join("; ")}. It is ${now}: re-plan the rest of today around the calendar; keep what's done.`;
  try {
    const r = await replanRest(ctx.store, ctx.models, today, note);
    ctx.notify("Today re-planned", `${hit[0]?.event} clashed with ${hit[0]?.karma.title}`);
    return `${hit.length} clash(es): today re-planned (plan v${r.plan.version})`;
  } catch (e) {
    ctx.log(`re-plan after a clash failed: ${String(e)}`);
    await ctx.store.say(
      "sarathi",
      `A meeting (${hit[0]?.event} at ${hit[0]?.at}) clashes with “${hit[0]?.karma.title}”. Move it when you can.`,
      { calendar: "clash" },
      "guru",
    );
    return `${hit.length} clash(es): couldn't re-plan`;
  }
}

/** Writes a day's karma to the Sārathi calendar: new ones added, changed ones updated, gone ones removed. */
export async function pushDay(ctx: Ctx, day: string) {
  const out = { added: 0, updated: 0, removed: 0, kept: 0 };
  if (!(await connected(ctx))) return { ...out, skipped: "not connected" };
  const c = await calSettings(ctx);
  const mode = c.write ?? "timed";
  if (mode === "off") return { ...out, skipped: "writing is off" };
  const u = await ctx.store.user();
  const tz = u.timezone;
  const sid = await sarathiCalendar(ctx);
  const list = await ctx.store.day(day);
  const want = karmaToWrite(list, mode);
  const rows = await ctx.store.db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, u.id),
        eq(calendarEvents.calendarId, sid),
        ne(calendarEvents.status, "cancelled"),
        gte(calendarEvents.start, zonedTime(day, "00:00", tz)),
        lt(calendarEvents.start, zonedTime(addDays(day, 1), "00:00", tz)),
      ),
    );
  const asRow = (r: (typeof rows)[number]): EventRow => ({
    googleId: r.googleId,
    etag: r.etag,
    title: r.title,
    start: r.start,
    end: r.end,
    allDay: r.allDay,
    status: r.status === "cancelled" ? "cancelled" : "confirmed",
    karmaId: r.karmaId,
    data: r.data,
  });
  const byKarma = new Map(rows.filter((r) => r.karmaId != null).map((r) => [r.karmaId!, r]));
  const wantIds = new Set(want.map((k) => k.id));
  // events whose karma is gone (a re-plan) can carry a new karma instead of being deleted
  const spare = rows.filter((r) => r.karmaId == null || !wantIds.has(r.karmaId));
  const path = (id?: string) =>
    `/calendars/${encodeURIComponent(sid)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  for (const k of want) {
    let row = byKarma.get(k.id);
    if (!row) {
      const i = spare.findIndex((r) => r.title?.replace(/^[✓–] /, "") === k.title);
      row = spare.splice(Math.max(i, 0), spare.length ? 1 : 0)[0];
    }
    if (row && sameAsKarma(asRow(row), k, tz)) {
      out.kept++;
      continue;
    }
    const body = karmaEvent(k, tz);
    const ev = row
      ? await gapi<GoogleEvent>("PATCH", path(row.googleId), body)
      : await gapi<GoogleEvent>("POST", path(), body);
    if (row) out.updated++;
    else out.added++;
    await upsert(ctx, sid, eventRow(ev, tz));
    await ctx.store.db.update(karma).set({ calendarEventId: ev.id }).where(eq(karma.id, k.id));
  }
  for (const r of spare) {
    try {
      await gapi("DELETE", path(r.googleId));
    } catch (e) {
      if (!(e instanceof GoogleError && (e.status === 404 || e.status === 410))) throw e;
    }
    await ctx.store.db
      .update(calendarEvents)
      .set({ status: "cancelled", updatedAt: ctx.store.now() })
      .where(eq(calendarEvents.id, r.id));
    out.removed++;
  }
  return out;
}

/** An event in the user's own calendar ("a call with Rohan on Friday at 6"). */
export async function createEvent(
  ctx: Ctx,
  e: {
    title: string;
    day: string;
    at?: string;
    minutes?: number;
    description?: string;
    location?: string;
    attendees?: string[];
    calendarId?: string;
  },
) {
  if (!(await connected(ctx)))
    throw new Error("Google Calendar isn't connected: run `sarathi calendar connect`");
  const u = await ctx.store.user();
  const tz = u.timezone;
  const calendarId = e.calendarId ?? "primary";
  const timed = e.at
    ? (() => {
        const s = zonedTime(e.day, e.at, tz);
        const en = new Date(s.getTime() + (e.minutes ?? 30) * 60_000);
        return {
          start: { dateTime: s.toISOString(), timeZone: tz },
          end: { dateTime: en.toISOString(), timeZone: tz },
        };
      })()
    : { start: { date: e.day }, end: { date: addDays(e.day, 1) } };
  const ev = await gapi<GoogleEvent>(
    "POST",
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    {
      summary: e.title,
      ...(e.description ? { description: e.description } : {}),
      ...(e.location ? { location: e.location } : {}),
      ...(e.attendees?.length ? { attendees: e.attendees.map((email) => ({ email })) } : {}),
      ...timed,
    },
  );
  const row = await upsert(ctx, calendarId, eventRow(ev, tz));
  return {
    id: row.id,
    googleId: ev.id,
    title: ev.summary,
    day: e.day,
    at: e.at ?? null,
    link: ev.htmlLink ?? null,
  };
}

/** The user's events (not Sārathi's own) between two days, by start. */
export async function eventsBetween(ctx: Ctx, from: string, to: string, o: { all?: boolean } = {}) {
  const u = await ctx.store.user();
  const c = await calSettings(ctx);
  const rows = await ctx.store.db
    .select()
    .from(calendarEvents)
    .where(
      and(
        eq(calendarEvents.userId, u.id),
        ne(calendarEvents.status, "cancelled"),
        gte(calendarEvents.start, zonedTime(from, "00:00", u.timezone)),
        lt(calendarEvents.start, zonedTime(addDays(to, 1), "00:00", u.timezone)),
      ),
    );
  return rows
    .filter((r) => o.all || r.calendarId !== c.sarathiId)
    .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0) || a.id - b.id)
    .map((r) => ({
      ...r,
      sarathi: r.calendarId === c.sarathiId,
      day: r.start ? localParts(r.start, u.timezone).day : null,
    }));
}
