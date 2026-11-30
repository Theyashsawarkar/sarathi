/**
 * Google Calendar, both ways, as pure functions: Google's event JSON to our
 * rows, karma to Google events, which karma go to the calendar, moves that
 * came back from Google, and clashes with new meetings. Times are in the
 * user's timezone (days YYYY-MM-DD, times HH:MM).
 */
import { addDays } from "./punya.js";

/** The part of Google's Event resource we read and write. */
export interface GoogleEvent {
  id: string;
  etag?: string;
  status?: "confirmed" | "tentative" | "cancelled";
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  transparency?: "opaque" | "transparent";
  eventType?: string;
  attendees?: { email?: string; responseStatus?: string; self?: boolean }[];
  extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
  updated?: string;
}

/** A row of calendar_events, before it's saved. */
export interface EventRow {
  googleId: string;
  etag: string | null;
  title: string | null;
  start: Date | null;
  end: Date | null;
  allDay: boolean;
  status: "confirmed" | "cancelled";
  /** the karma this event carries (Sārathi's own calendar) */
  karmaId: number | null;
  data: Record<string, unknown>;
}

/** The private property our events carry: the karma's id. */
export const KARMA_PROP = "sarathiKarma";

/** The offset of a timezone from UTC at a moment, in minutes. */
export function tzOffsetMinutes(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** A local day and HH:MM in a timezone, as a moment. */
export function zonedTime(day: string, at: string, tz: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const [hh, mm] = at.split(":").map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - tzOffsetMinutes(tz, new Date(guess)) * 60_000;
  // once more, for the hour around a DST change
  t = guess - tzOffsetMinutes(tz, new Date(t)) * 60_000;
  return new Date(t);
}

/** A moment as the local day and HH:MM in a timezone. */
export function localParts(at: Date, tz: string): { day: string; at: string } {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return { day: `${v("year")}-${v("month")}-${v("day")}`, at: `${v("hour")}:${v("minute")}` };
}

/** Google's event as our row. All-day events start at local midnight. */
export function eventRow(e: GoogleEvent, tz: string): EventRow {
  const allDay = !!e.start?.date && !e.start?.dateTime;
  const when = (x: GoogleEvent["start"]) =>
    x?.dateTime ? new Date(x.dateTime) : x?.date ? zonedTime(x.date, "00:00", tz) : null;
  const k = Number(e.extendedProperties?.private?.[KARMA_PROP]);
  const data: Record<string, unknown> = {};
  if (e.location) data.location = e.location;
  if (e.htmlLink) data.link = e.htmlLink;
  if (e.transparency === "transparent") data.free = true;
  if (e.eventType && e.eventType !== "default") data.type = e.eventType;
  const me = e.attendees?.find((a) => a.self);
  if (me?.responseStatus) data.response = me.responseStatus;
  if (e.attendees?.length) data.attendees = e.attendees.length;
  return {
    googleId: e.id,
    etag: e.etag ?? null,
    title: e.summary ?? null,
    start: when(e.start),
    end: when(e.end),
    allDay,
    status: e.status === "cancelled" ? "cancelled" : "confirmed",
    karmaId: Number.isInteger(k) && k > 0 ? k : null,
    data,
  };
}

/** Whether an event keeps the user busy (declined, free and all-day events don't). */
export function isBusy(r: Pick<EventRow, "allDay" | "status" | "data">): boolean {
  return (
    r.status !== "cancelled" && !r.allDay && r.data.free !== true && r.data.response !== "declined"
  );
}

/** Which karma go to the Sārathi calendar. */
export type CalendarWrite = "all" | "timed" | "main" | "off";

export interface KarmaLike {
  id: number;
  day: string;
  title: string;
  detail?: string | null;
  at: string | null;
  minutes: number;
  punya: number;
  status: string;
  area?: string;
  kind?: string;
}

/** The day's main karma (pradhāna): the most puṇya, then the longest, then the earliest. */
export function mainKarma<K extends KarmaLike>(list: K[]): K | null {
  const live = list.filter((k) => k.status !== "moved");
  if (!live.length) return null;
  return [...live].sort(
    (a, b) => b.punya - a.punya || b.minutes - a.minutes || a.id - b.id,
  )[0] as K;
}

/** The karma of a day that belong in the calendar under a write setting. */
export function karmaToWrite<K extends KarmaLike>(list: K[], mode: CalendarWrite): K[] {
  const live = list.filter((k) => k.status !== "moved");
  if (mode === "off") return [];
  if (mode === "all") return live;
  if (mode === "timed") return live.filter((k) => !!k.at);
  const m = mainKarma(live);
  return m ? [m] : [];
}

/** A karma as a Google event body (timed: at + minutes; untimed: an all-day event). */
export function karmaEvent(k: KarmaLike, tz: string): Omit<GoogleEvent, "id"> {
  const done = k.status === "done" ? "✓ " : k.status === "skipped" ? "– " : "";
  const base = {
    summary: `${done}${k.title}`,
    description: [k.detail, "Karma from Sārathi. Move or delete it here and Sārathi follows."]
      .filter(Boolean)
      .join("\n\n"),
    extendedProperties: { private: { [KARMA_PROP]: String(k.id) } },
    transparency: "opaque" as const,
  };
  if (!k.at)
    return {
      ...base,
      start: { date: k.day },
      end: { date: addDays(k.day, 1) },
      transparency: "transparent",
    };
  const start = zonedTime(k.day, k.at, tz);
  const end = new Date(start.getTime() + Math.max(5, k.minutes) * 60_000);
  return {
    ...base,
    start: { dateTime: start.toISOString(), timeZone: tz },
    end: { dateTime: end.toISOString(), timeZone: tz },
  };
}

/** Whether our event already says what the karma says (no write needed). */
export function sameAsKarma(r: EventRow, k: KarmaLike, tz: string): boolean {
  const want = karmaEvent(k, tz);
  if (r.title !== want.summary || r.karmaId !== k.id) return false;
  if (!k.at) return r.allDay && !!r.start && localParts(r.start, tz).day === k.day;
  const s = want.start?.dateTime ? Date.parse(want.start.dateTime) : NaN;
  const e = want.end?.dateTime ? Date.parse(want.end.dateTime) : NaN;
  return !r.allDay && r.start?.getTime() === s && r.end?.getTime() === e;
}

/**
 * What the user did to a karma's event in Google Calendar: nothing, moved it
 * (a new day and/or time) or deleted it.
 */
export type EventChange =
  | { kind: "none" }
  | { kind: "deleted" }
  | { kind: "moved"; day: string; at: string | null };

export function changeOf(r: EventRow, k: KarmaLike, tz: string): EventChange {
  if (r.status === "cancelled") return { kind: "deleted" };
  if (!r.start) return { kind: "none" };
  const p = localParts(r.start, tz);
  if (r.allDay)
    return p.day === k.day && !k.at ? { kind: "none" } : { kind: "moved", ...p, at: null };
  if (p.day === k.day && p.at === k.at) return { kind: "none" };
  return { kind: "moved", day: p.day, at: p.at };
}

/** Minutes since midnight for HH:MM. */
export const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/**
 * Pending timed karma of a day that overlap a busy event, from `from` (HH:MM)
 * on: the clashes that make the rest of the day need a new plan.
 */
export function clashes<K extends KarmaLike>(
  karma: K[],
  events: Pick<EventRow, "title" | "start" | "end" | "allDay" | "status" | "data">[],
  day: string,
  tz: string,
  from = "00:00",
): { karma: K; event: string; at: string }[] {
  const out: { karma: K; event: string; at: string }[] = [];
  for (const k of karma) {
    if (k.status !== "pending" || !k.at || k.day !== day || k.at < from) continue;
    const ks = zonedTime(day, k.at, tz).getTime();
    const ke = ks + Math.max(5, k.minutes) * 60_000;
    for (const e of events) {
      if (!isBusy(e) || !e.start || !e.end) continue;
      if (e.start.getTime() < ke && e.end.getTime() > ks) {
        out.push({ karma: k, event: e.title ?? "busy", at: localParts(e.start, tz).at });
        break;
      }
    }
  }
  return out;
}

/** "10:00–11:00 Standup" or "all day: Holiday", for the prompts. */
export function eventLine(
  e: Pick<EventRow, "title" | "start" | "end" | "allDay" | "data">,
  tz: string,
): string {
  const t = e.title ?? "(busy)";
  const where = typeof e.data.location === "string" ? ` @ ${e.data.location}` : "";
  if (e.allDay || !e.start) return `all day: ${t}${where}`;
  const s = localParts(e.start, tz).at;
  const en = e.end ? localParts(e.end, tz).at : "";
  return `${s}${en ? `–${en}` : ""} ${t}${where}${e.data.free ? " (free)" : ""}`;
}

/** Google's OAuth consent URL for the installed-app flow with PKCE (S256). */
export function consentUrl(o: {
  clientId: string;
  redirectUri: string;
  scopes: string[];
  state: string;
  challenge: string;
  authUri?: string;
  hint?: string;
}): string {
  const u = new URL(o.authUri ?? "https://accounts.google.com/o/oauth2/v2/auth");
  u.searchParams.set("client_id", o.clientId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", o.scopes.join(" "));
  u.searchParams.set("state", o.state);
  u.searchParams.set("code_challenge", o.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("access_type", "offline");
  u.searchParams.set("prompt", "consent");
  if (o.hint) u.searchParams.set("login_hint", o.hint);
  return u.toString();
}
