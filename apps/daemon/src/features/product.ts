/**
 * Product groundwork (phase 9): access tokens for clients that aren't on
 * this laptop (the server mode, `SARATHI_SERVER=1`), a full export, deleting
 * everything, and the daily backup (pg_dump, plus restic offsite when
 * ~/.config/sarathi/restic.env exists).
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { schema } from "@sarathi/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { Ctx, Feature } from "./types.js";
import { dataDir } from "./types.js";

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

/** The user a bearer token belongs to, or null (revoked or unknown). */
export async function userOfToken(ctx: Pick<Ctx, "store">, token: string): Promise<number | null> {
  const [s] = await ctx.store.db
    .select()
    .from(schema.sessions)
    .where(and(eq(schema.sessions.tokenHash, hashToken(token)), isNull(schema.sessions.revokedAt)))
    .limit(1);
  if (!s) return null;
  await ctx.store.db
    .update(schema.sessions)
    .set({ lastSeenAt: new Date() })
    .where(eq(schema.sessions.tokenHash, s.tokenHash));
  return s.userId;
}

export async function createToken(ctx: Ctx, label: string): Promise<string> {
  const u = await ctx.store.user();
  const token = `sar_${randomBytes(24).toString("base64url")}`;
  await ctx.store.db
    .insert(schema.sessions)
    .values({ tokenHash: hashToken(token), userId: u.id, label });
  return token;
}

/** Every table that holds the user's rows, found from the schema (anything with user_id). */
function userTables(): { name: string; table: PgTable; byUser: boolean }[] {
  const out: { name: string; table: PgTable; byUser: boolean }[] = [];
  for (const v of Object.values(schema)) {
    if (!v || typeof v !== "object" || !(Symbol.for("drizzle:IsDrizzleTable") in v)) continue;
    const t = v as PgTable;
    const cfg = getTableConfig(t);
    out.push({ name: cfg.name, table: t, byUser: cfg.columns.some((c) => c.name === "user_id") });
  }
  return out;
}

/** Every row of the user's (and the child rows hanging off them), as one JSON object. */
export async function exportAll(ctx: Ctx): Promise<Record<string, unknown>> {
  const u = await ctx.store.user();
  const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), user: u };
  for (const { name, byUser } of userTables()) {
    if (name === "users" || name === "sessions") continue;
    const rows = byUser
      ? await ctx.store.db.execute(
          sql`select * from ${sql.identifier(name)} where user_id = ${u.id}`,
        )
      : await ctx.store.db.execute(sql`select * from ${sql.identifier(name)}`);
    out[name] = rows;
  }
  return out;
}

/** Deletes everything about the user (verses and the exercise library stay). */
export async function deleteAll(ctx: Ctx): Promise<void> {
  const u = await ctx.store.user();
  await ctx.store.db.execute(sql`truncate users restart identity cascade`);
  ctx.log(`deleted everything for user ${u.id}`);
}

const backupDir = () => dataDir("backups");

/** pg_dump of the database (custom format), kept 14 days; then restic, if set up. */
export async function backup(log: (m: string) => void): Promise<string> {
  const url = process.env.DATABASE_URL ?? readEnvUrl();
  const file = join(backupDir(), `sarathi-${new Date().toISOString().slice(0, 10)}.dump`);
  // pg_dump runs inside the container, so the client always matches the server's version.
  const container = process.env.SARATHI_PG_CONTAINER ?? "sarathi-pg";
  const db = new URL(url);
  await new Promise<void>((resolve, reject) => {
    const p = spawn(
      "docker",
      [
        "exec",
        // the password travels in the environment, never on a command line
        "-e",
        "PGPASSWORD",
        container,
        "pg_dump",
        "-Fc",
        "-U",
        decodeURIComponent(db.username),
        db.pathname.slice(1),
      ],
      {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, PGPASSWORD: decodeURIComponent(db.password) },
      },
    );
    const outFile = createWriteStream(file, { mode: 0o600 });
    p.stdout.pipe(outFile);
    let err = "";
    p.stderr.on("data", (d) => {
      err += d;
    });
    p.on("error", reject);
    p.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`pg_dump failed: ${err.trim() || code}`)),
    );
  });
  // keep 14 days
  const cutoff = Date.now() - 14 * 86_400_000;
  for (const f of readdirSync(backupDir()))
    if (f.endsWith(".dump") && statSync(join(backupDir(), f)).mtimeMs < cutoff)
      rmSync(join(backupDir(), f));
  log(`backup: ${file}`);
  const restic = join(homedir(), ".config/sarathi/restic.env");
  if (existsSync(restic)) {
    const env = { ...process.env, ...parseEnv(readFileSync(restic, "utf8")) };
    await new Promise<void>((resolve) => {
      const p = spawn("restic", ["backup", backupDir(), "--tag", "sarathi"], {
        env,
        stdio: "ignore",
      });
      p.on("error", () => resolve());
      p.on("close", (code) => {
        log(code === 0 ? "backup: restic copy done" : `backup: restic failed (${code})`);
        resolve();
      });
    });
  }
  return file;
}

function parseEnv(text: string): Record<string, string> {
  return Object.fromEntries(
    text
      .split("\n")
      .map((l) => /^\s*([A-Z0-9_]+)=(.*)$/.exec(l))
      .filter((m): m is RegExpExecArray => !!m)
      .map((m) => [m[1]!, m[2]!.replace(/^["']|["']$/g, "")]),
  );
}

function readEnvUrl(): string {
  const f = join(homedir(), ".config/sarathi/db.env");
  const url = parseEnv(readFileSync(f, "utf8")).DATABASE_URL;
  if (!url) throw new Error(`no DATABASE_URL in ${f}`);
  return url;
}

export const product: Feature = {
  name: "product",
  jobs: [
    {
      name: "backup",
      setting: "backupAt",
      fallback: "03:30",
      run: async (ctx) => void (await backup(ctx.log)),
    },
  ],
  routes(app, ctx) {
    app.get("/api/export", async (c) => {
      const data = await exportAll(ctx);
      return c.json(data, 200, {
        "content-disposition": `attachment; filename="sarathi-export-${new Date().toISOString().slice(0, 10)}.json"`,
      });
    });
    app.get("/api/backups", (c) =>
      c.json(
        readdirSync(backupDir())
          .filter((f) => f.endsWith(".dump"))
          .sort()
          .reverse()
          .map((f) => ({ file: f, bytes: statSync(join(backupDir(), f)).size })),
      ),
    );
    // Deleting everything is CLI-only on purpose: a page can't do it by accident.
  },
  cli(program, withCtx) {
    const token = program.command("token").description("Access tokens for the server mode");
    token
      .command("create <label>")
      .description("Make a token for a device (shown once)")
      .action(
        withCtx(async (ctx, label: string) => {
          console.log(await createToken(ctx, label));
        }),
      );
    token
      .command("list")
      .description("List tokens")
      .action(
        withCtx(async (ctx) => {
          const rows = await ctx.store.db.select().from(schema.sessions);
          for (const r of rows)
            console.log(
              `${r.tokenHash.slice(0, 10)}  ${r.label ?? ""}  ${r.revokedAt ? "revoked" : "active"}  last ${r.lastSeenAt?.toISOString() ?? "never"}`,
            );
        }),
      );
    token
      .command("revoke <prefix>")
      .description("Revoke a token by the start of its hash (from `token list`)")
      .action(
        withCtx(async (ctx, prefix: string) => {
          const r = await ctx.store.db
            .update(schema.sessions)
            .set({ revokedAt: new Date() })
            .where(sql`${schema.sessions.tokenHash} like ${`${prefix}%`}`)
            .returning();
          console.log(`revoked ${r.length}`);
        }),
      );
    program
      .command("export")
      .description("Write everything Sārathi knows about you as JSON (stdout)")
      .action(
        withCtx(async (ctx) => {
          process.stdout.write(`${JSON.stringify(await exportAll(ctx), null, 1)}\n`);
        }),
      );
    program
      .command("backup")
      .description("Back up the database now (pg_dump; restic too when set up)")
      .action(
        withCtx(async (ctx) => {
          console.log(await backup((m) => console.error(m)));
        }),
      );
    program
      .command("forget-everything")
      .description("Delete every row about you (asks you to type a phrase first)")
      .action(
        withCtx(async (ctx) => {
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          const a = await rl.question(
            'This deletes everything. Type "forget everything" to go on: ',
          );
          rl.close();
          if (a.trim() !== "forget everything") return console.log("Nothing deleted.");
          const file = await backup((m) => console.error(m));
          await deleteAll(ctx);
          console.log(`Deleted. A last backup is at ${file}.`);
        }),
      );
  },
};
