/** Tokens, export and the server mode, against sarathi_test_product (made-up data). */
import { connect, databaseUrl } from "@sarathi/db";
import { runMigrations } from "@sarathi/db/migrate";
import { Models } from "@sarathi/models";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createToken, deleteAll, exportAll, userOfToken } from "../src/features/product.js";
import { silentCtx } from "../src/features/types.js";
import { Store } from "../src/store.js";

let url: string | null = null;
try {
  url = databaseUrl().replace(/\/sarathi$/, "/sarathi_test_product");
} catch {}
if (url && !url.endsWith("_test_product")) url = null;
const d = describe.skipIf(!url);
let conn: ReturnType<typeof connect>;
let store: Store;
const models = new Models({
  config: { providers: {}, jobs: { chat: ["none"] }, dailyUsdCap: 1 },
} as never);

d("product", () => {
  beforeAll(async () => {
    await runMigrations(url!);
    conn = connect(url!);
    store = new Store(conn.db);
  });
  afterAll(async () => conn?.close());
  beforeEach(async () => {
    await conn.db.execute(sql`truncate users restart identity cascade`);
    await store.updateUser({ name: "Test Person" });
  });

  it("makes tokens that find their user, and revoked ones don't", async () => {
    const ctx = silentCtx(store, models);
    const t = await createToken(ctx, "phone");
    expect(t.startsWith("sar_")).toBe(true);
    expect(await userOfToken(ctx, t)).toBe((await store.user()).id);
    expect(await userOfToken(ctx, "sar_nope")).toBeNull();
    await conn.db.execute(sql`update sessions set revoked_at = now()`);
    expect(await userOfToken(ctx, t)).toBeNull();
  });

  it("exports the user's rows and forgets them", async () => {
    const ctx = silentCtx(store, models);
    await store.addExpense({ amount: 120, category: "food", note: "lunch" });
    const out = (await exportAll(ctx)) as Record<string, unknown[]>;
    expect(out.expenses).toHaveLength(1);
    expect(out.sessions).toBeUndefined();
    await deleteAll(ctx);
    const left = await conn.db.execute(sql`select count(*)::int as n from expenses`);
    expect((left as unknown as { n: number }[])[0]!.n).toBe(0);
  });
});
