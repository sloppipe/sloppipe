import { db } from "#/db";
import { env } from "#/env";
import { sessionFromHeaders } from "#/lib/auth";
import { gateRequest } from "./access/gate";
import { log } from "./log";
import { effectiveLanOrigins, loadSettings, publicOrigin } from "./settings";

export async function gate(request: Request): Promise<Response | null> {
	return await gateRequest(request, {
		publicOrigin: publicOrigin(),
		playSecret: env.BETTER_AUTH_SECRET,
		playtestGrant: async (req) =>
			(await import("./playtest/grant.server")).livePlaytestGrant(req),
		settings: async () => {
			const settings = await loadSettings(db);
			return {
				authEnabled: settings.authEnabled,
				lanOrigins: effectiveLanOrigins(settings),
				playtestWithoutSignIn: settings.playtestWithoutSignIn,
			};
		},
		hasSession: async (req) => Boolean(await sessionFromHeaders(req.headers)),
		log,
	});
}
