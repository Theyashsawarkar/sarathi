/**
 * The phone bridge's queries: client ids (a resend returns the first
 * answer), screen-time days replaced as a whole, Health Connect metrics
 * upserted on the unique index, and nāda's plays added once.
 */
import { clientIds, events, metrics } from "@sarathi/db";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Store } from "../../store.js";
import {
  type HealthUpload,
  healthToMetrics,
  type PlaysUpload,
  playsToEvents,
  USAGE_KINDS,
  type UsageUpload,
  usageToEvents,
} from "./bridge.js";

/** The stored answer for a client id, or null the first time. */
export async function seen(store: Store, clientId: string): Promise<unknown | null> {
  const u = await store.user();
  const [r] = await store.db
    .select({ result: clientIds.result })
    .from(clientIds)
    .where(and(eq(clientIds.clientId, clientId), eq(clientIds.userId, u.id)));
  return r ? (r.result as { value?: unknown }).value : null;
}

export async function remember(store: Store, clientId: string, value: unknown): Promise<void> {
  const u = await store.user();
  await store.db
    .insert(clientIds)
    .values({ clientId, userId: u.id, result: { value: value ?? null } })
    .onConflictDoNothing();
}

/**
 * Runs `fn` once per client id: the first answer is kept and a resend
 * (the phone's outbox replaying after a lost reply) gets it back unchanged.
 * Without a client id it just runs. `keep(result)` false: not remembered
 * (a failure the phone should be able to retry).
 */
export async function once<T>(
  store: Store,
  clientId: string | undefined,
  fn: () => Promise<T>,
  keep: (r: T) => boolean = () => true,
): Promise<T> {
  if (!clientId) return fn();
  const prev = await seen(store, clientId);
  if (prev !== null) return prev as T;
  const r = await fn();
  if (keep(r)) await remember(store, clientId, r);
  return r;
}

/** A screen-time upload: each day's phone events replaced by the new ones. */
export async function saveUsage(store: Store, u: UsageUpload) {
  const user = await store.user();
  const list = usageToEvents(u);
  await store.db.transaction(async (tx) => {
    for (const d of u.days)
      await tx
        .delete(events)
        .where(
          and(
            eq(events.userId, user.id),
            eq(events.source, "phone"),
            inArray(events.kind, [...USAGE_KINDS]),
            sql`${events.data}->>'day' = ${d.day}`,
          ),
        );
    if (list.length)
      await tx.insert(events).values(
        list.map((e) => ({
          userId: user.id,
          source: e.source,
          kind: e.kind,
          at: e.at,
          endAt: e.endAt ?? null,
          data: e.data,
        })),
      );
  });
  return { days: u.days.length, events: list.length };
}

/** Health Connect records: new ones added, a changed value (today's steps) updated. */
export async function saveHealth(store: Store, h: HealthUpload) {
  const user = await store.user();
  const rows = healthToMetrics(h);
  if (!rows.length) return { metrics: 0 };
  await store.db
    .insert(metrics)
    .values(rows.map((m) => ({ ...m, userId: user.id })))
    .onConflictDoUpdate({
      target: [metrics.userId, metrics.kind, metrics.at, metrics.source],
      set: { value: sql`excluded.value`, data: sql`excluded.data`, unit: sql`excluded.unit` },
    });
  return { metrics: rows.length };
}

/** nāda's plays from the phone, each once (by nāda's play id). */
export async function savePlays(store: Store, p: PlaysUpload) {
  const user = await store.user();
  const list = playsToEvents(p);
  if (!list.length) return { added: 0, skipped: 0 };
  const ids = list.map((x) => x.playId);
  const have = new Set(
    (
      await store.db
        .select({ id: sql<string>`${events.data}->>'playId'` })
        .from(events)
        .where(
          and(
            eq(events.userId, user.id),
            eq(events.source, "music"),
            sql`${events.data}->>'device' = 'phone'`,
            inArray(sql`${events.data}->>'playId'`, ids),
          ),
        )
    ).map((r) => r.id),
  );
  const fresh = list.filter((x, i) => !have.has(x.playId) && ids.indexOf(x.playId) === i);
  if (fresh.length) await store.addEvents(fresh.map(({ playId: _, ...e }) => e));
  return { added: fresh.length, skipped: list.length - fresh.length };
}
