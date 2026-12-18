import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
	console.error("DATABASE_URL is required");
	process.exit(1);
}

const migrationsFolder =
	process.env.MIGRATIONS_DIR ??
	fileURLToPath(new URL("../drizzle", import.meta.url));
const pool = new pg.Pool({ connectionString: databaseUrl, max: 1 });
try {
	await migrate(drizzle(pool), { migrationsFolder });
	console.info(JSON.stringify({ event: "db.migrated" }));
} finally {
	await pool.end();
}
