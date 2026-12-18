import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

// Install-level configuration only. Everything a person changes day to day
// (auth mode, extra LAN origins, theme) lives in the database and the UI.

const DEVELOPMENT_DATABASE_URL =
	"postgresql://sloppipe:sloppipe@127.0.0.1:55490/sloppipe";
const DEVELOPMENT_AUTH_SECRET = "development-only-secret-change-me-now";

const optionalUrl = z.preprocess(
	(value) => (value === "" ? undefined : value),
	z.url().optional(),
);
const optionalString = z.preprocess(
	(value) => (value === "" ? undefined : value),
	z.string().min(1).optional(),
);

export function serverSchemaFor(nodeEnv: string | undefined) {
	const production = nodeEnv === "production";
	return {
		DATABASE_URL: production
			? z
					.string()
					.url("DATABASE_URL must be an explicit PostgreSQL URL in production")
					.refine((value) => value !== DEVELOPMENT_DATABASE_URL, {
						message: "DATABASE_URL must not use the development default",
					})
			: z.string().url().default(DEVELOPMENT_DATABASE_URL),
		BETTER_AUTH_SECRET: production
			? z
					.string()
					.min(32, "BETTER_AUTH_SECRET must contain at least 32 characters")
					.refine((value) => value !== DEVELOPMENT_AUTH_SECRET, {
						message: "BETTER_AUTH_SECRET must not use the development default",
					})
			: z.string().min(32).default(DEVELOPMENT_AUTH_SECRET),
		/** The public (proxied) URL. Its host always requires a session. Unset until the route exists. */
		PUBLIC_BASE_URL: optionalUrl,
		/**
		 * Comma-separated LAN/Tailscale origins that are always allowed
		 * (scheme://host:port). The UI can add more but never remove these,
		 * so a bad edit cannot lock the owner out.
		 */
		SLOPPIPE_LAN_ORIGINS: z.string().default("http://127.0.0.1:3000"),
		OIDC_DISCOVERY_URL: optionalUrl,
		OIDC_CLIENT_ID: optionalString,
		OIDC_CLIENT_SECRET: optionalString,
		/** The mounted repository checkout. */
		CONTENT_ROOT: z.string().min(1).default("/content"),
		/** Directory the host-side committer watches; the app only writes a request file here. */
		COMMIT_REQUEST_DIR: z.string().min(1).default("/run/sloppipe"),
		NODE_ENV: z
			.enum(["development", "test", "production"])
			.default("development"),
	};
}

const runtimeEnv = { ...import.meta.env, ...process.env };

export const env = createEnv({
	server: serverSchemaFor(runtimeEnv.NODE_ENV),
	clientPrefix: "VITE_",
	client: {},
	runtimeEnv,
	emptyStringAsUndefined: true,
});

export function oidcConfigured(): boolean {
	return Boolean(
		env.OIDC_DISCOVERY_URL && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET,
	);
}
