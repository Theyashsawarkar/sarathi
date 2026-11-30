/**
 * What the phone keeps (expo-sqlite): the last answer for each screen (so
 * it opens offline) and the outbox: writes made with no link, sent in order
 * when ekatva reconnects, each with its client id so a resend never doubles.
 */
import { openDatabaseSync, type SQLiteDatabase } from "expo-sqlite";

let db: SQLiteDatabase | null = null;

export function sql(): SQLiteDatabase {
  if (db) return db;
  db = openDatabaseSync("sarathi.db");
  db.execSync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id TEXT NOT NULL UNIQUE,
      rpc TEXT NOT NULL,
      input TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}

export function cached<T>(key: string): { value: T; at: number } | null {
  const r = sql().getFirstSync<{ value: string; at: number }>(
    "SELECT value, at FROM cache WHERE key = ?",
    key,
  );
  if (!r) return null;
  try {
    return { value: JSON.parse(r.value) as T, at: r.at };
  } catch {
    return null;
  }
}

export function keep(key: string, value: unknown): void {
  sql().runSync(
    "INSERT INTO cache (key, value, at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at",
    key,
    JSON.stringify(value),
    Date.now(),
  );
}

export function setting(key: string, fallback: string): string {
  return (
    sql().getFirstSync<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)?.value ??
    fallback
  );
}

export function setSetting(key: string, value: string): void {
  sql().runSync(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export interface Queued {
  id: number;
  clientId: string;
  rpc: string;
  input: unknown;
  label: string;
  created: number;
  tries: number;
  error: string | null;
}

export function enqueue(clientId: string, rpc: string, input: unknown, label = ""): void {
  sql().runSync(
    "INSERT OR IGNORE INTO outbox (client_id, rpc, input, label, created) VALUES (?, ?, ?, ?, ?)",
    clientId,
    rpc,
    JSON.stringify(input),
    label,
    Date.now(),
  );
}

export function queued(): Queued[] {
  return sql()
    .getAllSync<{
      id: number;
      client_id: string;
      rpc: string;
      input: string;
      label: string;
      created: number;
      tries: number;
      error: string | null;
    }>("SELECT * FROM outbox ORDER BY id")
    .map((r) => ({
      id: r.id,
      clientId: r.client_id,
      rpc: r.rpc,
      input: JSON.parse(r.input),
      label: r.label,
      created: r.created,
      tries: r.tries,
      error: r.error,
    }));
}

export function dequeue(id: number): void {
  sql().runSync("DELETE FROM outbox WHERE id = ?", id);
}

export function failed(id: number, error: string): void {
  sql().runSync("UPDATE outbox SET tries = tries + 1, error = ? WHERE id = ?", error, id);
}
