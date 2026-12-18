import { getRequest } from "@tanstack/react-start/server";
import { sessionFromHeaders } from "#/lib/auth";
import { LAN_VIEWER } from "./content/seen";

/** Who is looking: the signed-in user, or the shared LAN viewer when auth is off. */
export async function viewer() {
	const session = await sessionFromHeaders(getRequest().headers);
	return {
		key: session?.user.id ?? LAN_VIEWER,
		user: session
			? {
					id: session.user.id,
					name: session.user.name,
					email: session.user.email,
				}
			: null,
	};
}
