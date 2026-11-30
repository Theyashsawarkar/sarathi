/**
 * What the phone sends the laptop on its own: screen time (UsageStats) and
 * Health Connect, each at most hourly (on open, from the hourly worker, and
 * at night). Each upload goes through the outbox, so it waits for the link.
 */
import { type HealthRow, native, type UsageDayRow } from "../../modules/sarathi-phone";
import { setSetting, setting } from "./db";
import { send } from "./sync";

const HOUR = 3600_000;
const iso = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString() : undefined);

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Screen time since the day before the last upload (at most a week back). */
export function uploadUsage(force = false): boolean {
  if (!native?.usageAccess()) return false;
  const last = Number(setting("usage.last", "0"));
  if (!force && Date.now() - last < HOUR) return false;
  const from = Math.max(startOfDay(last || Date.now()) - 24 * HOUR, Date.now() - 7 * 24 * HOUR);
  let days: UsageDayRow[];
  try {
    days = JSON.parse(native.readUsage(startOfDay(from), setting("bedtime", "23:30")));
  } catch {
    return false;
  }
  if (!days.length) return false;
  send(
    "usage.upload",
    {
      days: days.map((d) => ({
        day: d.day,
        start: iso(d.start),
        unlocks: d.unlocks,
        firstUnlock: iso(d.firstUnlock),
        lastUse: iso(d.lastUse),
        apps: d.apps.map((a) => ({
          package: a.package,
          label: a.label,
          minutes: a.minutes,
          opens: a.opens,
          first: iso(a.first),
          last: iso(a.last),
          night: a.night || undefined,
        })),
        sessions: d.sessions.map((s) => ({
          package: s.package,
          label: s.label,
          start: iso(s.start),
          end: iso(s.end),
        })),
      })),
    },
    "screen time",
  );
  setSetting("usage.last", String(Date.now()));
  return true;
}

/** Health Connect since the last upload (a week the first time). */
export async function uploadHealth(force = false): Promise<boolean> {
  if (!native || native.healthStatus() !== "available") return false;
  if (!(await native.healthGranted()).length) return false;
  const last = Number(setting("health.last", "0"));
  if (!force && Date.now() - last < HOUR) return false;
  const from = last ? startOfDay(last) - 24 * HOUR : Date.now() - 7 * 24 * HOUR;
  let rows: HealthRow[];
  try {
    rows = JSON.parse(await native.readHealth(from));
  } catch {
    return false;
  }
  if (rows.length)
    send(
      "health.upload",
      {
        records: rows.map((r) => ({
          kind: r.kind,
          at: iso(r.at),
          end: iso(r.end),
          value: r.value,
          origin: r.origin ?? undefined,
        })),
      },
      "health",
    );
  setSetting("health.last", String(Date.now()));
  return rows.length > 0;
}
