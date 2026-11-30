/**
 * The phone bridge's pure parts: which API paths the phone may reach, which
 * calls change today, and how the phone's uploads (screen time, Health
 * Connect, nāda's plays) become events and metrics. Tested without ekatva.
 */
import { z } from "zod";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day is YYYY-MM-DD");
const Iso = z.string().datetime({ offset: true });
const ClientId = z
  .string()
  .regex(/^[\w.:-]{8,80}$/, "a clientId is 8 to 80 letters, digits, dots, colons or dashes");

export const ApiInput = z.object({
  method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]).default("GET"),
  path: z.string().min(5).max(2000),
  body: z.unknown().optional(),
  /** made on the phone for a write, so a resend never doubles it */
  clientId: ClientId.optional(),
});
export type ApiInput = z.infer<typeof ApiInput>;

/**
 * The phone reaches the same HTTP API as the dashboard, and only that: a
 * path under /api/, no dot segments, no encoded slashes or backslashes, no
 * second host.
 */
export function allowPath(path: string): boolean {
  if (!/^\/api\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*(\?[^#\s]*)?$/.test(path)) return false;
  const p = path.split("?")[0] ?? "";
  if (p.includes("//") || /%2f|%5c|%2e/i.test(p)) return false;
  return !p.split("/").some((seg) => seg === "." || seg === "..");
}

/** A call that can change today's karma, money or review: the phone gets the new today after it. */
export function changesToday(method: string, path: string): boolean {
  if (method === "GET") return false;
  const p = path.split("?")[0] ?? "";
  return /^\/api\/(karma|expenses|review|plan|budget|chat|talk|day)(\/|$)/.test(p);
}

// ---------- screen time (Android UsageStats) ----------

const UsageApp = z.object({
  package: z.string().min(1).max(200),
  label: z.string().max(200).optional(),
  minutes: z.number().min(0).max(1440),
  opens: z.number().int().min(0).max(100_000).optional(),
  first: Iso.optional(),
  last: Iso.optional(),
  /** minutes after the user's bedtime (the phone works it out) */
  night: z.number().min(0).max(1440).optional(),
});

export const UsageDay = z.object({
  day: Day,
  /** local midnight of that day, as the phone sees it */
  start: Iso,
  apps: z.array(UsageApp).max(1000).default([]),
  unlocks: z.number().int().min(0).max(100_000).default(0),
  firstUnlock: Iso.optional(),
  lastUse: Iso.optional(),
  sessions: z
    .array(
      z.object({
        package: z.string().min(1).max(200),
        label: z.string().max(200).optional(),
        start: Iso,
        end: Iso,
      }),
    )
    .max(5000)
    .default([]),
});
export const UsageUpload = z.object({
  clientId: ClientId.optional(),
  days: z.array(UsageDay).min(1).max(14),
});
export type UsageUpload = z.infer<typeof UsageUpload>;

export interface NewEvent {
  source: string;
  kind: string;
  at: Date;
  endAt?: Date;
  data: Record<string, unknown>;
}

/** The kinds a usage upload writes: a resend of a day replaces them. */
export const USAGE_KINDS = ["app", "unlocks", "focus"] as const;

/**
 * A day of phone screen time as events (source "phone"): "app" per app with
 * the day's minutes, opens, first and last use; "unlocks" for the day;
 * "focus" per session (like the laptop's). Each carries `day`, so a later
 * upload of the same day replaces it.
 */
export function usageToEvents(u: UsageUpload): NewEvent[] {
  const out: NewEvent[] = [];
  for (const d of u.days) {
    const start = new Date(d.start);
    for (const a of d.apps) {
      if (a.minutes <= 0 && !a.opens) continue;
      out.push({
        source: "phone",
        kind: "app",
        at: a.first ? new Date(a.first) : start,
        ...(a.last ? { endAt: new Date(a.last) } : {}),
        data: {
          day: d.day,
          app: a.label || a.package,
          package: a.package,
          minutes: Math.round(a.minutes * 10) / 10,
          opens: a.opens ?? 0,
          ...(a.night ? { night: Math.round(a.night * 10) / 10 } : {}),
          device: "phone",
        },
      });
    }
    out.push({
      source: "phone",
      kind: "unlocks",
      at: d.firstUnlock ? new Date(d.firstUnlock) : start,
      ...(d.lastUse ? { endAt: new Date(d.lastUse) } : {}),
      data: {
        day: d.day,
        count: d.unlocks,
        minutes: Math.round(d.apps.reduce((s, a) => s + a.minutes, 0) * 10) / 10,
        device: "phone",
      },
    });
    for (const s of d.sessions) {
      const at = new Date(s.start);
      const end = new Date(s.end);
      if (!(end > at)) continue;
      out.push({
        source: "phone",
        kind: "focus",
        at,
        endAt: end,
        data: { day: d.day, app: s.label || s.package, package: s.package, device: "phone" },
      });
    }
  }
  return out;
}

// ---------- Health Connect ----------

export const HEALTH_KINDS = {
  steps: "steps",
  sleep: "min",
  heart_rate: "bpm",
  resting_heart_rate: "bpm",
  weight: "kg",
} as const;

export const HealthUpload = z.object({
  clientId: ClientId.optional(),
  records: z
    .array(
      z.object({
        kind: z.enum(Object.keys(HEALTH_KINDS) as [keyof typeof HEALTH_KINDS]),
        at: Iso,
        end: Iso.optional(),
        value: z.number().min(0).max(1_000_000),
        /** the app that wrote it to Health Connect */
        origin: z.string().max(200).optional(),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(5000),
});
export type HealthUpload = z.infer<typeof HealthUpload>;

export interface NewMetric {
  kind: string;
  at: Date;
  value: number;
  unit: string;
  source: string;
  data: Record<string, unknown>;
}

/** Health Connect records as metrics (source "health-connect"; the unique index dedupes). */
export function healthToMetrics(h: HealthUpload): NewMetric[] {
  return h.records.map((r) => ({
    kind: r.kind,
    at: new Date(r.at),
    value: r.value,
    unit: HEALTH_KINDS[r.kind],
    source: "health-connect",
    data: {
      ...(r.data ?? {}),
      ...(r.end ? { end: r.end } : {}),
      ...(r.origin ? { origin: r.origin } : {}),
    },
  }));
}

// ---------- nāda mobile's plays ----------

export const PlaysUpload = z.object({
  clientId: ClientId.optional(),
  plays: z
    .array(
      z.object({
        /** nāda's own id for the play: a resend is skipped */
        id: z.union([z.string().min(1).max(100), z.number().int()]),
        title: z.string().max(400),
        artist: z.string().max(400).optional(),
        album: z.string().max(400).optional(),
        at: Iso,
        seconds: z
          .number()
          .min(0)
          .max(24 * 3600),
        skipped: z.boolean().optional(),
        videoId: z.string().max(40).optional(),
      }),
    )
    .max(5000),
});
export type PlaysUpload = z.infer<typeof PlaysUpload>;

/** Plays as music events like the laptop's (source "music", kind "play"), marked device "phone". */
export function playsToEvents(p: PlaysUpload): (NewEvent & { playId: string })[] {
  return p.plays.map((x) => {
    const at = new Date(x.at);
    return {
      playId: String(x.id),
      source: "music",
      kind: "play",
      at,
      endAt: new Date(at.getTime() + x.seconds * 1000),
      data: {
        title: x.title,
        artist: x.artist ?? "",
        ...(x.album ? { album: x.album } : {}),
        seconds: x.seconds,
        ...(x.skipped ? { skipped: true } : {}),
        ...(x.videoId ? { videoId: x.videoId } : {}),
        player: "nada",
        device: "phone",
        playId: String(x.id),
      },
    };
  });
}

// ---------- files from the phone ----------

export const UploadInput = z.object({
  clientId: ClientId.optional(),
  /** where it goes: photos, audio… (under ~/.local/share/sarathi/phone/) */
  kind: z.enum(["photo", "audio", "file"]).default("file"),
  /** small files can come inline as data URLs; big ones as ekatva files */
  files: z
    .array(z.object({ name: z.string().max(200).optional(), data: z.string().min(1) }))
    .max(16)
    .default([]),
});
export type UploadInput = z.infer<typeof UploadInput>;

/** ~/.local/share/sarathi/<sub> for an upload kind. */
export const uploadDir = (kind: UploadInput["kind"]) =>
  kind === "photo" ? "phone/photos" : kind === "audio" ? "phone/audio" : "phone/files";
