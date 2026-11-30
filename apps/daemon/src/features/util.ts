/** Small helpers features share: MCP results, JSON bodies, files from base64. */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "./types.js";

export const ok = (v: unknown) => ({
  content: [
    { type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 1) },
  ],
});
export const fail = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: e instanceof Error ? e.message : String(e) }],
});
export const wrap =
  <A>(fn: (a: A) => Promise<unknown>) =>
  async (a: A) => {
    try {
      return ok(await fn(a));
    } catch (e) {
      return fail(e);
    }
  };

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
};

/**
 * Saves a `data:` URL (or bare base64 with a mime type) under
 * ~/.local/share/sarathi/<sub>/ and returns the path. Writes are JSON-only,
 * so photos and voice clips come as data URLs.
 */
export function saveDataUrl(sub: string, data: string, mime?: string): string {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(data);
  const type = m?.[1] ?? mime ?? "application/octet-stream";
  const body = m ? m[3]! : data;
  const buf = m && !m[2] ? Buffer.from(decodeURIComponent(body)) : Buffer.from(body, "base64");
  if (!buf.length) throw new Error("the file was empty");
  const path = join(
    dataDir(sub),
    `${Date.now()}-${randomUUID().slice(0, 8)}.${EXT[type] ?? "bin"}`,
  );
  writeFileSync(path, buf, { mode: 0o600 });
  return path;
}
