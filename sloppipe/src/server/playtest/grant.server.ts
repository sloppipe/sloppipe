import { db } from "#/db";
import { env } from "#/env";
import { getLink } from "./store";
import { playtestGrant } from "./token";

// The access gate's playtest check (both layers): a valid token for a link
// record that is neither revoked nor expired. Small on purpose: the outer
// nitro middleware imports it.
export async function livePlaytestGrant(request: {
	method: string;
	pathname: string;
}): Promise<boolean> {
	const link = await playtestGrant(request, {
		secret: env.BETTER_AUTH_SECRET,
		lookup: (id) => getLink(db, id),
	});
	return link !== null;
}
