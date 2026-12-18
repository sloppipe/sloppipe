import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Shareable playtest links (the one deliberate exception to "nothing is
// served without a session"; see access/policy.ts invariant 5).
//
//   /api/playtest/~<link id>.<mac>/            the playtest page
//   /api/playtest/~<token>/play/<path>         the web build, sandboxed
//   /api/playtest/~<token>/download/<n>        a ROM or desktop artifact
//   /api/playtest/~<token>/feedback            POST: one feedback entry
//
// The link record (database, schema-p.ts) names one game and one build, an
// expiry and whether it was revoked. The mac is an HMAC (key derived from the
// auth secret) over the link id, slug, build id and expiry, so a token is
// bound to that build of that game and cannot be forged, extended or moved to
// another build. Every request checks the record again: a revoked or expired
// link stops working at once, also after a restart. Pure: no I/O here.

export const LINK_ID = /^[0-9a-f]{16}$/;
const TOKEN = /^([0-9a-f]{16})\.([A-Za-z0-9_-]{43})$/;
const PATH = /^\/api\/playtest\/~([0-9a-f]{16}\.[A-Za-z0-9_-]{43})(\/.*)?$/;

export interface LinkRecord {
	id: string;
	slug: string;
	buildId: string;
	label: string;
	createdAt: Date;
	expiresAt: Date;
	revokedAt: Date | null;
	maxResponses: number | null;
	responses: number;
	lastResponseAt: Date | null;
}

export type LinkState = "active" | "expired" | "revoked" | "full";

function key(secret: string): Buffer {
	return createHmac("sha256", secret)
		.update("sloppipe playtest link v1")
		.digest();
}

function mac(
	secret: string,
	link: Pick<LinkRecord, "id" | "slug" | "buildId" | "expiresAt">,
): string {
	return createHmac("sha256", key(secret))
		.update(
			`${link.id}\u0000${link.slug}\u0000${link.buildId}\u0000${Math.floor(link.expiresAt.getTime() / 1000)}`,
		)
		.digest("base64url");
}

export function newLinkId(): string {
	return randomBytes(8).toString("hex");
}

/** The token for a link record (recomputed, never stored). */
export function linkToken(
	secret: string,
	link: Pick<LinkRecord, "id" | "slug" | "buildId" | "expiresAt">,
): string {
	if (secret.length < 32)
		throw new Error("Playtest links need the auth secret");
	if (!LINK_ID.test(link.id)) throw new Error("Invalid link id");
	return `${link.id}.${mac(secret, link)}`;
}

export function playtestPrefix(token: string): string {
	return `/api/playtest/~${token}/`;
}

/** The link id a well-formed token names (its mac is not checked here). */
export function tokenLinkId(token: string): string | null {
	return TOKEN.exec(token)?.[1] ?? null;
}

/** Does `token` belong to this record? Constant time; says nothing about expiry. */
export function tokenMatches(
	secret: string,
	token: string,
	link: Pick<LinkRecord, "id" | "slug" | "buildId" | "expiresAt">,
): boolean {
	if (secret.length < 32) return false;
	const match = TOKEN.exec(token);
	if (!match || match[1] !== link.id) return false;
	const expected = Buffer.from(mac(secret, link));
	const given = Buffer.from(match[2] as string);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

export function linkState(link: LinkRecord, now = Date.now()): LinkState {
	if (link.revokedAt) return "revoked";
	if (link.expiresAt.getTime() <= now) return "expired";
	if (link.maxResponses !== null && link.responses >= link.maxResponses)
		return "full";
	return "active";
}

/**
 * Split a playtest path. Null for anything that is not exactly
 * `/api/playtest/~<token>[/rest]` or that carries encoded or dot segments a
 * later layer could reinterpret.
 */
export function parsePlaytestPath(
	pathname: string,
): { token: string; rest: string; slash: boolean } | null {
	if (/\/\.|%2e|%2f|%5c|\\/i.test(pathname)) return null;
	const match = PATH.exec(pathname);
	if (!match) return null;
	return {
		token: match[1] as string,
		rest: (match[2] ?? "/").slice(1),
		slash: match[2] !== undefined,
	};
}

/** The only request shapes a playtest token may open (method and path). */
export function playtestRequestAllowed(method: string, rest: string): boolean {
	const m = method.toUpperCase();
	if (m === "POST") return rest === "feedback";
	if (m !== "GET" && m !== "HEAD") return false;
	return (
		rest === "" || /^play\/.*$/.test(rest) || /^download\/\d{1,3}$/.test(rest)
	);
}

/**
 * Gate helper: the link record this request may use, or null. The token must
 * parse, the method and path must be one of the playtest shapes, the record
 * must exist, match the token's mac, and be neither revoked nor expired. (A
 * full link still opens its page; only the feedback POST checks the cap.)
 */
export async function playtestGrant(
	request: { method: string; pathname: string },
	deps: {
		secret: string;
		lookup: (id: string) => Promise<LinkRecord | null>;
		now?: number;
	},
): Promise<LinkRecord | null> {
	const parsed = parsePlaytestPath(request.pathname);
	if (!parsed || !playtestRequestAllowed(request.method, parsed.rest))
		return null;
	const id = tokenLinkId(parsed.token);
	if (!id) return null;
	const link = await deps.lookup(id);
	if (!link || !tokenMatches(deps.secret, parsed.token, link)) return null;
	const state = linkState(link, deps.now ?? Date.now());
	return state === "revoked" || state === "expired" ? null : link;
}
