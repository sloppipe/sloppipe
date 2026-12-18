// Who may be served. Pure: no I/O, so every branch is unit tested.
//
// Invariants (security; see policy.test.ts and gate.test.ts):
//  1. A request that names the public hostname (Host, X-Forwarded-Host or
//     Forwarded host) is never served without a valid session. With auth off
//     it is refused outright, because there is no way to get a session.
//  2. With auth off, only hosts on the LAN allowlist are served, and every
//     mutation needs an Origin that exactly equals an allowed origin.
//  3. With auth on, everything except the login flow and the health endpoint
//     needs a session (and mutations still need an exact allowed Origin).
//  4. A play token (play-token.ts) stands in for the session only for GET and
//     HEAD under `/api/play/b/<id>/~<token>/`, only after rules 1 and 2 let
//     the host through, and for no other path.
//  5. A playtest link (src/server/playtest/token.ts) stands in for the
//     session only for its own `/api/playtest/~<token>/` page, build files
//     and downloads (GET, HEAD) and its `feedback` POST, only when the link is
//     valid (checked against its database record by the enforcement layers),
//     only after rules 1 and 2 (so never on the public host while auth is off,
//     and the POST still needs an exact same-side Origin), and with auth on
//     only while the owner's "Playtest links work without sign-in" setting is
//     on. No other path ever opens up.

export interface AccessSettings {
	authEnabled: boolean;
	/** Allowed LAN/Tailscale origins, normalised `scheme://host[:port]`. */
	lanOrigins: readonly string[];
	/** "Playtest links work without sign-in" (app Settings). Absent means off. */
	playtestWithoutSignIn?: boolean;
}

export interface AccessRequest {
	method: string;
	pathname: string;
	host: string | null;
	forwardedHosts: readonly string[];
	origin: string | null;
	/**
	 * Set by the enforcement layers when the path carries a valid play token
	 * for the build it names (play-token.ts `playGrant`). Never trusted alone:
	 * the method and path are checked here too.
	 */
	playGrant?: boolean;
	/**
	 * Set by the enforcement layers when the path carries a valid playtest
	 * link token (playtest/token.ts `playtestGrant`). Never trusted alone.
	 */
	playtestGrant?: boolean;
}

export type AccessDecision =
	| { allow: true; needsSession: false; reason: string }
	| { allow: true; needsSession: true; reason: string }
	| { allow: false; status: number; reason: string };

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Paths that make up the login flow. Everything else is app surface. */
export function isLoginFlowPath(pathname: string): boolean {
	// Anything that could be re-interpreted further down (dot segments,
	// encoded slashes or dots, backslashes) is never the login flow.
	if (/\/\.|%2e|%2f|%5c|\\/i.test(pathname)) return false;
	return (
		pathname === "/login" ||
		pathname === "/api/auth" ||
		pathname.startsWith("/api/auth/")
	);
}

/** A tokenized playable-build path (the token itself is checked by playGrant). */
export function isPlayTokenPath(pathname: string): boolean {
	if (/\/\.|%2e|%2f|%5c|\\/i.test(pathname)) return false;
	return /^\/api\/play\/b\/[0-9a-f]{16}\/~[0-9a-z.A-Z_-]+\//.test(pathname);
}

/** A tokenized playtest path of an allowed shape for this method (the token is checked by playtestGrant). */
export function isPlaytestRequest(method: string, pathname: string): boolean {
	if (/\/\.|%2e|%2f|%5c|\\/i.test(pathname)) return false;
	const match =
		/^\/api\/playtest\/~[0-9a-f]{16}\.[A-Za-z0-9_-]{43}\/(.*)$/.exec(pathname);
	if (!match) return false;
	const rest = match[1] as string;
	const m = method.toUpperCase();
	if (m === "POST") return rest === "feedback";
	if (m !== "GET" && m !== "HEAD") return false;
	return (
		rest === "" || rest.startsWith("play/") || /^download\/\d{1,3}$/.test(rest)
	);
}

export function isHealthPath(pathname: string): boolean {
	// Exact match only.
	return pathname === "/api/health";
}

/** `scheme://host[:port]` lower-cased with default ports dropped, or null. */
export function normaliseOrigin(value: string): string | null {
	try {
		const url = new URL(value.trim());
		if (url.protocol !== "http:" && url.protocol !== "https:") return null;
		if (url.username || url.password) return null;
		if (url.pathname !== "/" || url.search || url.hash) return null;
		return url.origin.toLowerCase();
	} catch {
		return null;
	}
}

/** Host header value (`host[:port]`) lower-cased with default ports kept as given. */
export function normaliseHost(value: string | null | undefined): string | null {
	if (!value) return null;
	const host = value.trim().toLowerCase();
	if (!host || /[\s/\\@]/.test(host)) return null;
	return host;
}

/** Bare hostname (no port, no brackets) of a host header value. */
export function hostnameOf(host: string): string {
	if (host.startsWith("[")) {
		const end = host.indexOf("]");
		return end > 0 ? host.slice(1, end) : host;
	}
	const colon = host.lastIndexOf(":");
	return colon > 0 && !host.slice(0, colon).includes(":")
		? host.slice(0, colon)
		: host;
}

function hostOfOrigin(origin: string): string {
	return new URL(origin).host.toLowerCase();
}

export function decideAccess(
	request: AccessRequest,
	settings: AccessSettings,
	publicOrigin: string | null,
): AccessDecision {
	const method = request.method.toUpperCase();
	const host = normaliseHost(request.host);
	if (!host) return { allow: false, status: 400, reason: "missing host" };

	const publicHostname = publicOrigin
		? hostnameOf(hostOfOrigin(publicOrigin))
		: null;
	const named = [host, ...request.forwardedHosts]
		.map((value) => normaliseHost(value))
		.filter((value): value is string => value !== null);
	const viaPublic =
		publicHostname !== null &&
		named.some((value) => hostnameOf(value) === publicHostname);

	const lanOrigins = settings.lanOrigins
		.map((value) => normaliseOrigin(value))
		.filter((value): value is string => value !== null);
	const lanHosts = new Set(lanOrigins.map(hostOfOrigin));
	const allowedOrigins = new Set(lanOrigins);
	if (publicOrigin) allowedOrigins.add(publicOrigin.toLowerCase());

	// A forwarded host that is neither ours nor on the LAN list means someone
	// else's proxy is relaying to us: treat it like an unknown Host.
	const unknownForward = request.forwardedHosts.some((value) => {
		const forwarded = normaliseHost(value);
		return (
			!forwarded ||
			(!lanHosts.has(forwarded) &&
				!(publicHostname && hostnameOf(forwarded) === publicHostname))
		);
	});

	if (viaPublic) {
		if (!settings.authEnabled)
			return {
				allow: false,
				status: 403,
				reason: "public hostname while auth is off",
			};
	} else if (!lanHosts.has(host) || unknownForward) {
		return { allow: false, status: 403, reason: "host not on the allowlist" };
	}

	if (!SAFE_METHODS.has(method)) {
		const origin = request.origin ? normaliseOrigin(request.origin) : null;
		if (!origin || !allowedOrigins.has(origin))
			return {
				allow: false,
				status: 403,
				reason: "mutation without an exact allowed Origin",
			};
		// The Origin must also belong to the same side as the Host: a LAN page
		// cannot post to the public host and vice versa.
		const originHost = hostOfOrigin(origin);
		const sameSide = viaPublic
			? publicHostname !== null && hostnameOf(originHost) === publicHostname
			: lanHosts.has(originHost);
		if (!sameSide)
			return { allow: false, status: 403, reason: "cross-host mutation" };
	}

	if (isHealthPath(request.pathname))
		return { allow: true, needsSession: false, reason: "health" };

	if (
		request.playGrant === true &&
		(method === "GET" || method === "HEAD") &&
		isPlayTokenPath(request.pathname)
	)
		return { allow: true, needsSession: false, reason: "play token" };

	if (
		request.playtestGrant === true &&
		isPlaytestRequest(method, request.pathname) &&
		(!(viaPublic || settings.authEnabled) ||
			settings.playtestWithoutSignIn === true)
	)
		return { allow: true, needsSession: false, reason: "playtest link" };

	if (viaPublic || settings.authEnabled) {
		if (isLoginFlowPath(request.pathname))
			return { allow: true, needsSession: false, reason: "login flow" };
		return { allow: true, needsSession: true, reason: "session required" };
	}

	return { allow: true, needsSession: false, reason: "lan, auth off" };
}

/** Parse the host part out of `Forwarded: for=..;host=..` and `X-Forwarded-Host`. */
export function forwardedHostsOf(headers: Headers): string[] {
	const hosts: string[] = [];
	const xfh = headers.get("x-forwarded-host");
	if (xfh) for (const part of xfh.split(",")) hosts.push(part.trim());
	const forwarded = headers.get("forwarded");
	if (forwarded) {
		for (const element of forwarded.split(",")) {
			for (const pair of element.split(";")) {
				const [key, raw] = pair.split("=", 2);
				if (key?.trim().toLowerCase() === "host" && raw)
					hosts.push(raw.trim().replace(/^"|"$/g, ""));
			}
		}
	}
	return hosts.filter((value) => value.length > 0);
}
