import { fileURLToPath } from "node:url";

// Container entry: validate install-level env, apply migrations, then serve.
// The app migrates itself; there is no separate migrations container.
const developmentSecret = "development-only-secret-change-me-now";
const errors = [];

if (!process.env.DATABASE_URL) errors.push("DATABASE_URL is required");
else {
	try {
		const url = new URL(process.env.DATABASE_URL);
		if (!["postgres:", "postgresql:"].includes(url.protocol))
			errors.push("DATABASE_URL must use PostgreSQL");
	} catch {
		errors.push("DATABASE_URL must be a valid URL");
	}
}
const secret = process.env.BETTER_AUTH_SECRET ?? "";
if (secret.length < 32 || secret === developmentSecret)
	errors.push("BETTER_AUTH_SECRET must be 32+ characters and non-default");
if (process.env.PUBLIC_BASE_URL) {
	try {
		const url = new URL(process.env.PUBLIC_BASE_URL);
		if (url.protocol !== "https:") errors.push("PUBLIC_BASE_URL must be https");
	} catch {
		errors.push("PUBLIC_BASE_URL must be a valid URL");
	}
}
if (!process.env.SLOPPIPE_LAN_ORIGINS)
	errors.push("SLOPPIPE_LAN_ORIGINS is required (comma-separated LAN origins)");

if (errors.length > 0) {
	console.error(`Invalid environment:\n- ${errors.join("\n- ")}`);
	process.exit(1);
}

// The access gate (server/access.ts) serves the build's static files itself.
process.env.SLOPPIPE_PUBLIC_DIR = fileURLToPath(
	new URL("../.output/public", import.meta.url),
);

await import("../.output/migrate.mjs");
await import("../.output/server/index.mjs");
