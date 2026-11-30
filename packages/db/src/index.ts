import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema.js";

export * from "./schema.js";
export { schema };

export type Db = ReturnType<typeof connect>["db"];

/** Opens the database; `close` ends the pool. */
export function connect(url: string, opts: { max?: number } = {}) {
  const sql = postgres(url, { max: opts.max ?? 5, onnotice: () => {} });
  const db = drizzle(sql, { schema });
  return { db, sql, close: () => sql.end({ timeout: 5 }) };
}
export { databaseUrl } from "./url.js";
