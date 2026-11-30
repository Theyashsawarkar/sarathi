/**
 * What the style coach, Darśana and food share: the user's photos (saved
 * under ~/.local/share/sarathi/photos, never sent anywhere but the model
 * that reads or edits them), settings, list sorting, and the weather.
 */
import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { extname } from "node:path";
import { matches, sortBy } from "@sarathi/core";
import { photos } from "@sarathi/db";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { NotFound } from "../../store.js";
import type { Ctx } from "../types.js";
import { saveDataUrl } from "../util.js";

export const PHOTO_KINDS = [
  "face",
  "face-side",
  "hair",
  "skin",
  "body",
  "outfit",
  "wardrobe",
  "label",
  "progress",
  "meal",
] as const;
export const PhotoKind = z.enum(PHOTO_KINDS);
export type PhotoKind = z.infer<typeof PhotoKind>;

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};
export const mimeOf = (path: string) => MIME[extname(path).toLowerCase()] ?? null;

const MAX_BYTES = 15 * 1024 * 1024;

/** A photo row as the API shows it (the file is at /api/style/photos/:id/file). */
export type PhotoRow = typeof photos.$inferSelect;
export const photoView = (p: PhotoRow) => ({
  id: p.id,
  kind: p.kind,
  takenAt: p.takenAt.toISOString(),
  analysis: p.analysis,
  url: `/api/style/photos/${p.id}/file`,
  createdAt: p.createdAt.toISOString(),
});

/** Saves a photo from a data URL (the web, the phone) or a local path (an agent's intake). */
export async function addPhoto(
  ctx: Ctx,
  input: { kind: PhotoKind; dataUrl?: string; path?: string; takenAt?: string },
): Promise<PhotoRow> {
  let data = input.dataUrl;
  if (!data && input.path) {
    const path = input.path.replace(/^~(?=\/)/, process.env.HOME ?? "~");
    const mime = mimeOf(path);
    if (!mime) throw new Error("a photo must be a .jpg, .png or .webp file");
    if (!existsSync(path)) throw new Error(`no file at ${path}`);
    if (statSync(path).size > MAX_BYTES) throw new Error("that photo is over 15 MB");
    data = `data:${mime};base64,${readFileSync(path).toString("base64")}`;
  }
  if (!data) throw new Error("send a photo (a data URL or a path)");
  const head = /^data:(image\/(jpeg|png|webp));base64,/.exec(data);
  if (!head) throw new Error("a photo must be a JPEG, PNG or WebP image");
  if ((data.length - head[0].length) * 0.75 > MAX_BYTES)
    throw new Error("that photo is over 15 MB");
  const file = saveDataUrl("photos", data);
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .insert(photos)
    .values({
      userId: u.id,
      kind: input.kind,
      path: file,
      ...(input.takenAt ? { takenAt: new Date(input.takenAt) } : {}),
    })
    .returning();
  return r!;
}

export async function getPhoto(ctx: Ctx, id: number): Promise<PhotoRow> {
  const u = await ctx.store.user();
  const [r] = await ctx.store.db
    .select()
    .from(photos)
    .where(and(eq(photos.id, id), eq(photos.userId, u.id)));
  if (!r) throw new NotFound(`no photo ${id}`);
  return r;
}

export async function photosOf(ctx: Ctx, kinds?: string[], ids?: number[]): Promise<PhotoRow[]> {
  const u = await ctx.store.user();
  const conds = [eq(photos.userId, u.id)];
  if (kinds?.length) conds.push(inArray(photos.kind, kinds));
  if (ids?.length) conds.push(inArray(photos.id, ids));
  return ctx.store.db
    .select()
    .from(photos)
    .where(and(...conds))
    .orderBy(desc(photos.takenAt), desc(photos.id));
}

export async function deletePhoto(ctx: Ctx, id: number) {
  const p = await getPhoto(ctx, id);
  await ctx.store.db.delete(photos).where(eq(photos.id, p.id));
  try {
    unlinkSync(p.path);
  } catch {}
  return { deleted: id };
}

/** A saved photo as a data URL, for the model that reads or edits it. */
export function fileDataUrl(path: string): string {
  const mime = mimeOf(path) ?? "image/jpeg";
  return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
}

/** The bytes and type of a stored file, for a GET route. */
export function fileResponse(path: string): Response {
  if (!existsSync(path)) return new Response("gone", { status: 404 });
  return new Response(readFileSync(path), {
    headers: {
      "content-type": mimeOf(path) ?? "application/octet-stream",
      "cache-control": "private, max-age=86400",
    },
  });
}

// ───────────── settings ─────────────

export interface Location {
  lat: number;
  lon: number;
  name?: string;
}

export async function settings(ctx: Ctx): Promise<Record<string, unknown>> {
  return (await ctx.store.user()).settings as Record<string, unknown>;
}

export async function locationOf(ctx: Ctx): Promise<Location | null> {
  const l = (await settings(ctx)).location as Partial<Location> | undefined;
  return l && typeof l.lat === "number" && typeof l.lon === "number"
    ? { lat: l.lat, lon: l.lon, ...(l.name ? { name: l.name } : {}) }
    : null;
}

// ───────────── lists ─────────────

/** Search (every word, any order) then sort by a named key; "-desc" sorts flip; id breaks ties. */
export function listOf<T extends { id: number }>(
  rows: T[],
  fields: (r: T) => (string | null | undefined)[],
  opts: { q?: string | undefined; sort?: string | undefined },
  keys: Record<string, (r: T) => string | number | null | undefined>,
  fallback: string,
): T[] {
  const hit = rows.filter((r) => matches(fields(r), opts.q));
  const sort = opts.sort && keys[opts.sort] ? opts.sort : fallback;
  return sortBy(hit, keys[sort]!, sort.endsWith("-desc") ? "desc" : "asc");
}

export const listQuery = (c: { req: { query: (k: string) => string | undefined } }) => ({
  q: c.req.query("q") || undefined,
  sort: c.req.query("sort") || undefined,
});

export const intId = (s: string) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new NotFound(`bad id ${s}`);
  return n;
};

/** A route's JSON body, checked. */
export async function bodyOf<T extends z.ZodTypeAny>(
  c: { req: { json: () => Promise<unknown> } },
  schema: T,
): Promise<z.infer<T>> {
  return schema.parse(await c.req.json().catch(() => ({})));
}

// ───────────── weather (Open-Meteo, no key) ─────────────

export interface DayWeather {
  tMax: number;
  tMin: number;
  rainChance: number;
  code?: number;
  place?: string;
}

/** The day's forecast at a place; null when Open-Meteo can't be reached. */
export async function weatherFor(loc: Location, day: string): Promise<DayWeather | null> {
  const u = new URL("https://api.open-meteo.com/v1/forecast");
  u.searchParams.set("latitude", String(loc.lat));
  u.searchParams.set("longitude", String(loc.lon));
  u.searchParams.set(
    "daily",
    "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code",
  );
  u.searchParams.set("timezone", "auto");
  u.searchParams.set("start_date", day);
  u.searchParams.set("end_date", day);
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: (number | null)[];
        weather_code?: number[];
      };
    };
    const d = j.daily;
    const tMax = d?.temperature_2m_max?.[0];
    const tMin = d?.temperature_2m_min?.[0];
    if (typeof tMax !== "number" || typeof tMin !== "number") return null;
    return {
      tMax,
      tMin,
      rainChance: d?.precipitation_probability_max?.[0] ?? 0,
      ...(typeof d?.weather_code?.[0] === "number" ? { code: d.weather_code[0] } : {}),
      ...(loc.name ? { place: loc.name } : {}),
    };
  } catch {
    return null;
  }
}

/** A town's coordinates from Open-Meteo's geocoder. */
export async function geocode(place: string): Promise<Location | null> {
  const u = new URL("https://geocoding-api.open-meteo.com/v1/search");
  u.searchParams.set("name", place);
  u.searchParams.set("count", "1");
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return null;
    const j = (await r.json()) as {
      results?: { latitude: number; longitude: number; name: string; country?: string }[];
    };
    const g = j.results?.[0];
    return g
      ? { lat: g.latitude, lon: g.longitude, name: [g.name, g.country].filter(Boolean).join(", ") }
      : null;
  } catch {
    return null;
  }
}

/** Text a model sent, as a short trimmed string, or null. */
export const str = (v: unknown, max = 200): string | null =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
export const strs = (v: unknown, max = 20): string[] =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === "string" && !!x.trim())
        .map((x) => x.trim().toLowerCase())
        .slice(0, max)
    : [];
