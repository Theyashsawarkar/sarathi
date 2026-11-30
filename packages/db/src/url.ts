import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/**
 * The database URL: $DATABASE_URL, else DATABASE_URL in
 * ~/.config/sarathi/db.env (0600, never in the repo).
 */
export function databaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const file = join(env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "sarathi", "db.env");
  try {
    const m = readFileSync(file, "utf8").match(/^DATABASE_URL=(.+)$/m);
    if (m?.[1]) return m[1].trim();
  } catch {}
  throw new Error(`no database: set DATABASE_URL or write it to ${file}`);
}
