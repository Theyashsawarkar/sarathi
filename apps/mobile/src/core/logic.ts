/**
 * The app's pure parts (no React Native here, so vitest runs them): the
 * shapes the laptop sends, the optimistic change a tap makes to today,
 * client ids, and what the widgets get.
 */

export interface Karma {
  id: number;
  day: string;
  area: string;
  title: string;
  detail: string | null;
  at: string | null;
  minutes: number;
  punya: number;
  kind: string;
  status: "pending" | "done" | "skipped" | "moved";
  doneAt: string | null;
  goalId: number | null;
}

export interface Verse {
  id: string;
  sanskrit: string;
  transliteration: string | null;
  translation: string | null;
  translator: string | null;
  source: string;
}

export interface Today {
  day: string;
  addressAs: string;
  karma: Karma[];
  next: Karma | null;
  punyaToday: number;
  punyaTotal: number;
  level: { adhyaya: number; name: string; into: number; needed: number };
  tapas: number;
  money: { allowance: number; spent: number; left: number } | null;
  verse: Verse | null;
  reviewOpen: boolean;
}

/** A phone-made id: a resend of the same write never doubles on the laptop. */
export function clientId(rand: () => number = Math.random, now = Date.now()): string {
  let s = "";
  for (let i = 0; i < 12; i++) s += Math.floor(rand() * 36).toString(36);
  return `ph-${now.toString(36)}-${s}`;
}

/** The next pending karma from a time ("HH:MM"): the first at or after it, else the first. */
export function nextKarma(list: Karma[], now: string): Karma | null {
  const pending = list.filter((k) => k.status === "pending");
  return pending.find((k) => !k.at || k.at >= now) ?? pending[0] ?? null;
}

/**
 * What a Done or Skip does to today at once, before the laptop answers:
 * the karma's status, today's puṇya and the next one. The laptop's answer
 * (a fresh today) replaces it.
 */
export function applyTap(t: Today, id: number, op: "done" | "skip" | "reopen", now: string): Today {
  const k = t.karma.find((x) => x.id === id);
  if (!k) return t;
  const status = op === "done" ? "done" : op === "skip" ? "skipped" : "pending";
  if (k.status === status) return t;
  const karma = t.karma.map((x) =>
    x.id === id ? { ...x, status, doneAt: op === "done" ? new Date().toISOString() : null } : x,
  ) as Karma[];
  const was = k.status === "done" ? k.punya : 0;
  const will = status === "done" ? k.punya : 0;
  return {
    ...t,
    karma,
    next: nextKarma(karma, now),
    punyaToday: t.punyaToday - was + will,
    punyaTotal: t.punyaTotal - was + will,
  };
}

/** HH:MM in the phone's own time. */
export function hhmm(d = new Date()): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** YYYY-MM-DD in the phone's own time. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Whole rupees the Indian way from paise (the API's unit): ₹1,20,500. */
export function rupees(paise: number): string {
  const r = Math.round(paise / 100);
  const i = String(Math.abs(r));
  const last3 = i.slice(-3);
  const rest = i.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${r < 0 ? "−" : ""}₹${rest ? `${rest},${last3}` : last3}`;
}

/** "in 42 min", "in 1 h 5 min", "now", "12 min ago" from HH:MM to HH:MM. */
export function until(at: string, now: string): string {
  const m = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const d = m(at) - m(now);
  if (d === 0) return "now";
  const a = Math.abs(d);
  const t = a >= 60 ? `${Math.floor(a / 60)} h${a % 60 ? ` ${a % 60} min` : ""}` : `${a} min`;
  return d > 0 ? `in ${t}` : `${t} ago`;
}

/** What the widgets draw: small, flat, and everything they need without the app. */
export interface WidgetData {
  day: string;
  updated: number;
  adhyaya: number;
  stage: string;
  punyaToday: number;
  tapas: number;
  karma: { id: number; title: string; at: string | null; area: string; status: string }[];
  next: { id: number; title: string; at: string | null; atMs: number | null } | null;
  after: { id: number; title: string; at: string | null } | null;
  money: { left: number; allowance: number; leftText: string } | null;
  verse: { id: string; sanskrit: string; translation: string | null } | null;
  outfit: string | null;
}

/** The epoch ms of HH:MM on a day, in the phone's time. */
export function atMs(day: string, at: string | null): number | null {
  if (!at) return null;
  const [y, mo, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(y, mo - 1, d, Number(at.slice(0, 2)), Number(at.slice(3, 5))).getTime();
}

export function widgetData(t: Today, now: string, outfit: string | null = null): WidgetData {
  const next = t.next && t.next.status === "pending" ? t.next : nextKarma(t.karma, now);
  const pending = t.karma.filter((k) => k.status === "pending" && k.id !== next?.id);
  const after = pending.find((k) => !k.at || !next?.at || k.at >= next.at) ?? null;
  return {
    day: t.day,
    updated: Date.now(),
    adhyaya: t.level.adhyaya,
    stage: t.level.name,
    punyaToday: t.punyaToday,
    tapas: t.tapas,
    karma: t.karma
      .filter((k) => k.status !== "moved")
      .slice(0, 12)
      .map((k) => ({ id: k.id, title: k.title, at: k.at, area: k.area, status: k.status })),
    next: next ? { id: next.id, title: next.title, at: next.at, atMs: atMs(t.day, next.at) } : null,
    after: after ? { id: after.id, title: after.title, at: after.at } : null,
    money: t.money
      ? { left: t.money.left, allowance: t.money.allowance, leftText: rupees(t.money.left) }
      : null,
    verse: t.verse
      ? { id: t.verse.id, sanskrit: t.verse.sanskrit, translation: t.verse.translation }
      : null,
    outfit,
  };
}

/** A tap made on a widget, queued natively until the app's JS takes it. */
export interface WidgetAction {
  clientId: string;
  op: "done" | "skip";
  karmaId: number;
  at: number;
}

export function parseWidgetActions(json: string | null | undefined): WidgetAction[] {
  try {
    const v = JSON.parse(json || "[]");
    if (!Array.isArray(v)) return [];
    return v.filter(
      (a): a is WidgetAction =>
        a &&
        typeof a.clientId === "string" &&
        (a.op === "done" || a.op === "skip") &&
        Number.isInteger(a.karmaId),
    );
  } catch {
    return [];
  }
}

/** How a laptop error answer reads on the phone. */
export function errorText(body: unknown, status: number): string {
  if (body && typeof body === "object" && "error" in body)
    return String((body as { error: unknown }).error);
  if (typeof body === "string" && body) return body.slice(0, 200);
  return `the laptop said ${status}`;
}
