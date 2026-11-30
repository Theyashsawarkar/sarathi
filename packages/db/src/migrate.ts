import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { connect } from "./index.js";
import { databaseUrl } from "./url.js";

/** Applies the migrations in packages/db/drizzle. */
export async function runMigrations(url = databaseUrl()): Promise<void> {
  const { db, close } = connect(url, { max: 1 });
  try {
    await migrate(db, {
      migrationsFolder: join(dirname(fileURLToPath(import.meta.url)), "../drizzle"),
    });
  } finally {
    await close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  runMigrations().then(
    () => console.log("migrations applied"),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
