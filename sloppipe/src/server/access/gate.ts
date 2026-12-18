import { playGrant } from "./play-token";
import {
	type AccessSettings,
	decideAccess,
	forwardedHostsOf,
	isLoginFlowPath,
	isPlaytestRequest,
} from "./policy";

export interface GateDeps {
	settings: () => Promise<AccessSettings>;
	/** True when the request carries a valid session. Only called when one is needed. */
	hasSession: (request: Request) => Promise<boolean>;
	publicOrigin: string | null;
	/** The auth secret, to check play tokens (play-token.ts). Without it no token is accepted. */
	playSecret?: string;
	/**
	 * Does this request carry a valid playtest link token (checked against its
	 * record)? Only asked for playtest-shaped paths. Without it none is accepted.
	 */
	playtestGrant?: (request: {
		method: string;
		pathname: string;
	}) => Promise<boolean>;
	log?: (event: Record<string, unknown>) => void;
}

function wantsHtml(request: Request): boolean {
	return (
		request.method === "GET" &&
		(request.headers.get("accept") ?? "").includes("text/html")
	);
}

/**
 * Runs before every route, server function and SSR render. Returns a refusal
 * Response, or null when the request may continue.
 */
export async function gateRequest(
	request: Request,
	deps: GateDeps,
): Promise<Response | null> {
	const url = new URL(request.url);
	const decision = decideAccess(
		{
			method: request.method,
			pathname: url.pathname,
			host: request.headers.get("host") ?? url.host,
			forwardedHosts: forwardedHostsOf(request.headers),
			origin: request.headers.get("origin"),
			playGrant: deps.playSecret
				? playGrant(
						{ method: request.method, pathname: url.pathname },
						deps.playSecret,
					)
				: false,
			playtestGrant:
				deps.playtestGrant && isPlaytestRequest(request.method, url.pathname)
					? await deps.playtestGrant({
							method: request.method,
							pathname: url.pathname,
						})
					: false,
		},
		await deps.settings(),
		deps.publicOrigin,
	);
	if (!decision.allow) {
		deps.log?.({
			event: "access.refused",
			reason: decision.reason,
			method: request.method,
			path: url.pathname,
		});
		return new Response(`Refused: ${decision.reason}\n`, {
			status: decision.status,
			headers: {
				"content-type": "text/plain; charset=utf-8",
				"cache-control": "no-store",
			},
		});
	}
	if (!decision.needsSession) return null;
	if (await deps.hasSession(request)) return null;
	if (wantsHtml(request) && !isLoginFlowPath(url.pathname)) {
		const target = `${url.pathname}${url.search}`;
		return new Response(null, {
			status: 302,
			headers: {
				location: `/login?redirect=${encodeURIComponent(target)}`,
				"cache-control": "no-store",
			},
		});
	}
	return Response.json(
		{ error: "unauthenticated" },
		{ status: 401, headers: { "cache-control": "no-store" } },
	);
}
