/**
 * The phone's side of the API: reads go to the laptop (and are kept, so a
 * screen opens offline); writes go through the outbox (a client id each),
 * so a write with no link waits and goes out, in order, once ekatva is back.
 * Today lives here too: the laptop's "today" events, the optimistic taps,
 * and the widgets, which get each new today at once.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { native } from "../../modules/sarathi-phone";
import { cached, dequeue, enqueue, failed, keep, queued } from "./db";
import { onLaptop, transport } from "./link";
import {
  applyTap,
  clientId,
  errorText,
  hhmm,
  parseWidgetActions,
  type Today,
  widgetData,
} from "./logic";

interface Answer {
  status: number;
  body: unknown;
}

export class Offline extends Error {}
export class Missing extends Error {}

/** GET an /api/ path from the laptop; the last answer is kept for when there's no link. */
export async function get<T>(path: string): Promise<T> {
  if (!transport.up()) {
    const c = cached<T>(`get:${path}`);
    if (c) return c.value;
    throw new Offline("no link to the laptop");
  }
  const r = (await transport.call("api", { method: "GET", path })) as Answer;
  if (r.status === 404) throw new Missing(errorText(r.body, r.status));
  if (r.status >= 400) throw new Error(errorText(r.body, r.status));
  keep(`get:${path}`, r.body);
  return r.body as T;
}

/** Whatever the laptop has, or null when it doesn't have this yet (a 404) or there's no link. */
export async function maybe<T>(path: string): Promise<T | null> {
  try {
    return await get<T>(path);
  } catch {
    return null;
  }
}

const outboxSubs = new Set<() => void>();
let outboxSize = 0;
const bump = () => {
  outboxSize = queued().length;
  for (const f of outboxSubs) f();
};

/**
 * A write: queued with a client id, then sent if the link is up. Resolves
 * with the laptop's answer, or `{ queued: true }` when it waits for the link.
 */
export async function write<T = unknown>(
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  label = "",
): Promise<T | { queued: true }> {
  const id = clientId();
  enqueue(id, "api", { method, path, body: body ?? {}, clientId: id }, label);
  bump();
  if (!transport.up()) return { queued: true };
  const r = await flushOne(id);
  if (r === "later") return { queued: true };
  return r.body as T;
}

/** Any rpc through the outbox (uploads): sent when the link is up. */
export function send(rpc: string, input: Record<string, unknown>, label = ""): void {
  const id = clientId();
  enqueue(id, rpc, { ...input, clientId: id }, label);
  bump();
  void flush();
}

let flushing: Promise<void> | null = null;

class Refused extends Error {}

/** Sends one queued write: its answer, "later" (no link, or the laptop failed), or throws Refused. */
async function flushOne(id: string): Promise<Answer | "later"> {
  const q = queued().find((x) => x.clientId === id);
  if (!q) return "later";
  let r: unknown;
  try {
    r = await transport.call(q.rpc, q.input);
  } catch (e) {
    const msg = (e as Error).message;
    // the laptop refused the input: sending it again won't help
    if (/^(bad input|the phone can't reach|no files came)/i.test(msg)) {
      dequeue(q.id);
      bump();
      throw new Refused(msg);
    }
    failed(q.id, msg);
    bump();
    return "later";
  }
  const a: Answer = q.rpc === "api" ? (r as Answer) : { status: 200, body: r };
  if (a.status >= 500) {
    failed(q.id, errorText(a.body, a.status));
    bump();
    return "later";
  }
  dequeue(q.id);
  bump();
  if (a.status >= 400) throw new Refused(errorText(a.body, a.status));
  return a;
}

/** Sends everything waiting, in order; stops at the first that can't go yet. */
export function flush(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    takeWidgetTaps();
    for (const q of queued()) {
      if (!transport.up()) break;
      try {
        if ((await flushOne(q.clientId)) === "later") break;
      } catch {
        // a refused write is dropped (flushOne logged it); go on with the rest
      }
    }
    await refreshToday().catch(() => {});
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export function useOutbox(): number {
  return useSyncExternalStore(
    (f) => {
      outboxSubs.add(f);
      return () => outboxSubs.delete(f);
    },
    () => outboxSize,
  );
}

// ---------- today ----------

let today: Today | null = cached<Today>("today")?.value ?? null;
let todayAt = cached<Today>("today")?.at ?? 0;
const todaySubs = new Set<() => void>();
let outfit: string | null = cached<string>("outfit")?.value ?? null;

function setToday(t: Today, fromLaptop: boolean) {
  today = t;
  if (fromLaptop) todayAt = Date.now();
  keep("today", t);
  for (const f of todaySubs) f();
  pushWidgets();
}

function pushWidgets() {
  if (!today || !native) return;
  try {
    void native.setWidgetData(JSON.stringify(widgetData(today, hhmm(), outfit)));
  } catch {}
}

export async function refreshToday(): Promise<void> {
  if (!transport.up()) return;
  const t = await get<Today>("/api/today");
  setToday(t, true);
  // today's outfit, if the style coach is there yet
  const o = await maybe<{ outfit?: { summary?: string } | null; summary?: string }>(
    "/api/style/outfit/today",
  );
  const text = o?.outfit?.summary ?? o?.summary ?? null;
  if (text !== outfit) {
    outfit = text;
    keep("outfit", text);
    pushWidgets();
  }
}

export function useToday(): { today: Today | null; at: number } {
  const t = useSyncExternalStore(
    (f) => {
      todaySubs.add(f);
      return () => todaySubs.delete(f);
    },
    () => today,
  );
  return { today: t, at: todayAt };
}

export function outfitToday(): string | null {
  return outfit;
}

/** Done / Skip / Reopen: today changes at once, the write goes through the outbox. */
export async function tap(
  id: number,
  op: "done" | "skip" | "reopen",
  body: Record<string, unknown> = {},
): Promise<void> {
  if (today) setToday(applyTap(today, id, op, hhmm()), false);
  const k = today?.karma.find((x) => x.id === id);
  await write("POST", `/api/karma/${id}/${op}`, body, `${op} ${k?.title ?? id}`);
}

/** The widget's taps, queued natively, into the outbox (their client ids came from the widget). */
export function takeWidgetTaps(): number {
  if (!native) return 0;
  const list = parseWidgetActions(native.takeWidgetActions());
  for (const a of list) {
    enqueue(
      a.clientId,
      "api",
      { method: "POST", path: `/api/karma/${a.karmaId}/${a.op}`, body: {}, clientId: a.clientId },
      `${a.op} from the widget`,
    );
    if (today) today = applyTap(today, a.karmaId, a.op, hhmm());
  }
  if (list.length) {
    bump();
    if (today) setToday(today, false);
  }
  return list.length;
}

let started = false;

/** Wires the link once: laptop events, replay on reconnect, widget taps. */
export function startSync(): void {
  if (started) return;
  started = true;
  bump();
  onLaptop("today", (data) => {
    const t = (data as { today?: Today } | null)?.today;
    if (t?.day) setToday(t, true);
  });
  onLaptop("nudge", (data) => {
    const d = (data ?? {}) as { title?: string; body?: string; tag?: string };
    if (native && d.title) native.notify(d.tag ?? "nudge", d.title, d.body ?? "");
  });
  onLaptop("rest", (data) => {
    const d = (data ?? {}) as {
      seconds?: number;
      delta?: number;
      stop?: boolean;
      label?: string;
      next?: string;
    };
    if (!native) return;
    if (d.stop) native.stopRest();
    else if (typeof d.delta === "number") native.adjustRest(d.delta);
    else if (typeof d.seconds === "number")
      native.startRest(d.seconds, d.label ?? "Rest", d.next ?? "");
  });
  transport.onUp(() => void flush());
  native?.addListener("onWidgetAction", () => void flush());
  if (transport.up()) void flush();
}

/** A screen's data: kept answer at once, the laptop's when it comes. */
export function useGet<T>(path: string | null, deps: unknown[] = []) {
  const [state, setState] = useState<{
    data: T | null;
    error: string | null;
    missing: boolean;
    loading: boolean;
  }>(() => ({
    data: path ? (cached<T>(`get:${path}`)?.value ?? null) : null,
    error: null,
    missing: false,
    loading: !!path,
  }));
  const [n, setN] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: deps are the caller's
  useEffect(() => {
    if (!path) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    get<T>(path).then(
      (data) => live && setState({ data, error: null, missing: false, loading: false }),
      (e: Error) =>
        live &&
        setState((s) => ({
          data: s.data,
          error: e instanceof Missing ? null : e.message,
          missing: e instanceof Missing,
          loading: false,
        })),
    );
    return () => {
      live = false;
    };
  }, [path, n, ...deps]);
  return { ...state, reload: () => setN((x) => x + 1) };
}
