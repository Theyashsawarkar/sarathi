/**
 * One line on the emit socket → an event, or why it was refused. Pure, so
 * the rules are tested without a socket.
 */

export const MAX_LINE = 64 * 1024;
export const MAX_DATA = 16 * 1024;
/** Sākṣī's own sources: only its watchers write these. */
export const RESERVED = new Set(["agent", "music", "screen"]);
const NAME = /^[a-z][a-z0-9_.-]{0,47}$/;

export interface EmitEvent {
  source: string;
  kind: string;
  at: Date;
  endAt?: Date;
  data: Record<string, unknown>;
}

/** An ISO time, or epoch seconds / milliseconds. */
function timeOf(v: unknown): Date | null {
  if (typeof v === "number" && Number.isFinite(v)) return new Date(v < 1e11 ? v * 1000 : v);
  if (typeof v === "string" && v) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function parseEmitLine(line: string, now: Date): EmitEvent | { error: string } {
  if (line.length > MAX_LINE) return { error: "line too long" };
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return { error: "not JSON" };
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "not an object" };
  const o = v as Record<string, unknown>;
  const source = typeof o.source === "string" ? o.source.toLowerCase() : "";
  const kind = typeof o.kind === "string" ? o.kind.toLowerCase() : "";
  if (!NAME.test(source)) return { error: "source must be a short lower-case name" };
  if (!NAME.test(kind)) return { error: "kind must be a short lower-case name" };
  if (RESERVED.has(source)) return { error: `source "${source}" belongs to Sākṣī's watchers` };
  const data = o.data ?? {};
  if (!data || typeof data !== "object" || Array.isArray(data))
    return { error: "data must be an object" };
  if (JSON.stringify(data).length > MAX_DATA) return { error: "data too big (16 KB at most)" };
  const at = o.at === undefined ? now : timeOf(o.at);
  if (!at) return { error: "at isn't a time" };
  if (at.getTime() > now.getTime() + 86_400_000) return { error: "at is in the future" };
  if (at.getTime() < now.getTime() - 366 * 86_400_000) return { error: "at is over a year old" };
  const endRaw = o.endAt ?? o.end;
  const endAt = endRaw === undefined ? undefined : timeOf(endRaw);
  if (endAt === null) return { error: "endAt isn't a time" };
  if (endAt && endAt < at) return { error: "endAt is before at" };
  return {
    source,
    kind,
    at,
    ...(endAt ? { endAt } : {}),
    data: data as Record<string, unknown>,
  };
}
