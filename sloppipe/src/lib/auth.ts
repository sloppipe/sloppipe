import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { env, oidcConfigured } from "#/env";
import { floorLanOrigins, publicOrigin } from "#/server/settings";

// Login is Pocket ID over OIDC only (no passwords, no magic links). The OIDC
// client and the public URL are install-level env, unset until the owner
// creates them; the app runs fully with auth off until then.

export const OIDC_PROVIDER_ID = "pocket-id";

const plugins: ReturnType<typeof genericOAuth | typeof tanstackStartCookies>[] =
	[];
if (oidcConfigured()) {
	plugins.push(
		genericOAuth({
			config: [
				{
					providerId: OIDC_PROVIDER_ID,
					name: "Pocket ID",
					discoveryUrl: env.OIDC_DISCOVERY_URL as string,
					clientId: env.OIDC_CLIENT_ID as string,
					clientSecret: env.OIDC_CLIENT_SECRET as string,
					scopes: ["openid", "profile", "email"],
					pkce: true,
					requireIdTokenVerification: true,
				},
			],
		}),
	);
}
plugins.push(tanstackStartCookies());

const baseURL =
	publicOrigin() ?? floorLanOrigins()[0] ?? "http://127.0.0.1:3000";

export const auth = betterAuth({
	appName: "SlopPipe",
	baseURL,
	secret: env.BETTER_AUTH_SECRET,
	database: drizzleAdapter(db, { provider: "pg", schema }),
	emailAndPassword: { enabled: false },
	trustedOrigins: [
		...floorLanOrigins(),
		...(publicOrigin() ? [publicOrigin() as string] : []),
	],
	account: { accountLinking: { enabled: true } },
	advanced: { useSecureCookies: baseURL.startsWith("https://") },
	plugins,
	logger: { disabled: true },
	user: { deleteUser: { enabled: false } },
});

export async function sessionFromHeaders(headers: Headers) {
	try {
		return await auth.api.getSession({ headers });
	} catch {
		return null;
	}
}
