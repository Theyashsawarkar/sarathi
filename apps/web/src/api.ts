/**
 * The daemon's JSON API (apps/daemon/src/http.ts). Writes send JSON, which
 * the daemon requires. Shapes not in @sarathi/protocol are the rows the
 * daemon returns, as JSON.
 */
import type { Allowance, Level } from "@sarathi/core";
import type { Karma, TodayView, VerseView } from "@sarathi/protocol";

export type { Karma, TodayView, VerseView };

export interface Expense {
  id: number;
  day: string;
  amountPaise: number;
  category: string;
  note: string | null;
  source: string;
  confirmed: boolean;
  createdAt: string;
}

export interface BudgetLine {
  id: number;
  month: string;
  kind: "income" | "fixed" | "flex" | "saving";
  category: string;
  amountPaise: number;
}

export interface Money {
  month: string;
  lines: BudgetLine[];
  income: number;
  fixed: number;
  saving: number;
  flex: number;
  spentMonth: number;
  byCategory: { category: string; paise: number; budget: number | null }[];
  today: Allowance | null;
}

export interface PlanKarma {
  area: string;
  title: string;
  detail?: string;
  at?: string;
  minutes?: number;
  punya?: number;
  kind?: string;
}

export interface Plan {
  id: number;
  version: number;
  summary: string;
  reason: string;
  body: { day?: string; karma?: PlanKarma[] } & Record<string, unknown>;
  author: string;
  createdAt: string;
}

export interface Review {
  id: number;
  day: string;
  mood: number | null;
  energy: number | null;
  win: string | null;
  struggle: string | null;
  note: string | null;
  expensesLogged: boolean;
  closedAt: string | null;
}

export interface Fact {
  id: number;
  area: string;
  key: string;
  value: string;
  source: string;
  confidence: number;
  createdAt: string;
}

export interface Vision {
  id: number;
  horizon: string;
  text: string;
  createdAt: string;
}

export interface Goal {
  id: number;
  parentId: number | null;
  area: string;
  title: string;
  why: string | null;
  metric: string | null;
  target: string | null;
  due: string | null;
  status: string;
  createdAt: string;
}

export interface ChatAction {
  type: string;
  ok: boolean;
  error?: string;
}

export interface Message {
  id: number;
  role: "user" | "sarathi" | "system";
  content: string;
  mode: string | null;
  meta: {
    verse?: string;
    learnt?: number;
    actions?: ChatAction[];
    plan?: number;
    day?: string;
  } & Record<string, unknown>;
  createdAt: string;
}

export interface ChatResult {
  reply: string;
  mode: string;
  verse: string | null;
  learnt: number;
  actions: ChatAction[];
}

export interface Stats {
  today: string;
  tallies: { day: string; planned: number; done: number; punya: number }[];
  stats: Record<string, number>;
  level: Level;
  predictability: number | null;
  unlogged: string[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: method === "GET" ? {} : { "content-type": "application/json" },
      ...(method === "GET" ? {} : { body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ApiError("offline", 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: no daemon behind this server (the page itself came back).
    throw new ApiError("offline", 0);
  }
  // A proxy with no daemon behind it answers 5xx with no JSON.
  if (!res.ok && data == null) throw new ApiError("offline", 0);
  if (!res.ok) {
    const err = (data as { error?: string } | null)?.error ?? `HTTP ${res.status}`;
    throw new ApiError(err, res.status);
  }
  return data as T;
}

export const get = <T>(path: string) => call<T>("GET", path);
export const post = <T>(path: string, body?: unknown) => call<T>("POST", path, body);
export const patch = <T>(path: string, body?: unknown) => call<T>("PATCH", path, body);
export const del = <T>(path: string) => call<T>("DELETE", path);

/** A query string from the set values only. */
export function qs(params: Record<string, string | undefined | null>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** What to tell the user when a call failed, kindly. */
export function kindly(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0)
      return "Sārathi's daemon isn't answering at 127.0.0.1:4317. Start it, and this page fills in by itself.";
    if (/no model could do/i.test(e.message))
      return "Sārathi has no model to think with right now. Add one in ~/.config/sarathi/models.json, then try again.";
    if (/took longer than/i.test(e.message))
      return "The model took too long to answer. Try again in a moment.";
    if (e.status === 400) return "Some of that didn't look right. Check the fields and try again.";
    return e.message;
  }
  return e instanceof Error ? e.message : String(e);
}

/** Verses by id, fetched once each. */
const verseCache = new Map<string, Promise<VerseView | null>>();
export function verse(id: string): Promise<VerseView | null> {
  let p = verseCache.get(id);
  if (!p) {
    p = get<VerseView>(`/api/verse/${encodeURIComponent(id)}`).catch(() => {
      verseCache.delete(id);
      return null;
    });
    verseCache.set(id, p);
  }
  return p;
}
