import { createHmac, timingSafeEqual } from "node:crypto";

// Short-lived signed tokens for playable web builds. The studio shows a build
// in an iframe sandboxed WITHOUT allow-same-origin, so the frame has an
// opaque origin and its requests carry no session cookie. With login on, the
// gate would refuse them. A play token stands in for the session on exactly
// one build's files:
//
//   /api/play/b/<id>/~<token>/<path inside the build>
//
// The token is an HMAC (key derived from the auth secret) over the build id
// and an expiry, checked in constant time. The gate accepts it only for GET
// and HEAD under that exact `/api/play/b/<id>/~<token>/` prefix, after the
// host rules (a token never makes the public host usable while login is off),
// and never for any other path. Mint tokens only in server code that already
// passed the gate (a loader or server function), so with login on a token
// always comes from a signed-in session. The token travels in the path so the
// build's relative URLs (scripts, images, audio) inherit it.

export const PLAY_BUILD_ID = /^[0-9a-f]{16}$/;
export const DEFAULT_PLAY_TTL_SECONDS = 60 * 60;
export const MAX_PLAY_TTL_SECONDS = 6 * 60 * 60;

const TOKEN = /^([0-9a-z]{1,12})\.([A-Za-z0-9_-]{43})$/;
const PLAY_PATH =
	/^\/api\/play\/b\/([0-9a-f]{16})\/~([0-9a-z]{1,12}\.[A-Za-z0-9_-]{43})(\/.*)?$/;

function key(secret: string): Buffer {
	return createHmac("sha256", secret).update("sloppipe play token v1").digest();
}

function mac(secret: string, id: string, expires: number): string {
	return createHmac("sha256", key(secret))
		.update(`${id}\u0000${expires}`)
		.digest("base64url");
}

/** A token for one build, valid for `ttlSeconds` (capped at MAX_PLAY_TTL_SECONDS). */
export function createPlayToken(
	secret: string,
	id: string,
	ttlSeconds = DEFAULT_PLAY_TTL_SECONDS,
	now = Date.now(),
): string {
	if (!PLAY_BUILD_ID.test(id)) throw new Error("Invalid build id");
	if (secret.length < 32) throw new Error("Play tokens need the auth secret");
	const ttl = Math.min(
		Math.max(Math.floor(ttlSeconds), 1),
		MAX_PLAY_TTL_SECONDS,
	);
	const expires = Math.floor(now / 1000) + ttl;
	return `${expires.toString(36)}.${mac(secret, id, expires)}`;
}

/** True when `token` was minted for build `id` with this secret and has not expired. */
export function checkPlayToken(
	secret: string,
	token: string,
	id: string,
	now = Date.now(),
): boolean {
	if (!PLAY_BUILD_ID.test(id) || secret.length < 32) return false;
	const match = TOKEN.exec(token);
	if (!match) return false;
	const expires = Number.parseInt(match[1] as string, 36);
	const seconds = Math.floor(now / 1000);
	if (
		!Number.isSafeInteger(expires) ||
		expires < seconds ||
		expires > seconds + MAX_PLAY_TTL_SECONDS
	)
		return false;
	const expected = Buffer.from(mac(secret, id, expires));
	const given = Buffer.from(match[2] as string);
	return expected.length === given.length && timingSafeEqual(expected, given);
}

/** The URL prefix a sandboxed frame should load: `/api/play/b/<id>/~<token>/`. */
export function playTokenPrefix(id: string, token: string): string {
	return `/api/play/b/${id}/~${token}/`;
}

/**
 * Split a tokenized play path. Returns null for anything that is not exactly
 * `/api/play/b/<16 hex>/~<token>[/rest]` or that carries encoded or dot
 * segments a later layer could reinterpret.
 */
export function parsePlayPath(
	pathname: string,
): { id: string; token: string; rest: string } | null {
	if (/\/\.|%2e|%2f|%5c|\\/i.test(pathname)) return null;
	const match = PLAY_PATH.exec(pathname);
	if (!match) return null;
	return {
		id: match[1] as string,
		token: match[2] as string,
		rest: (match[3] ?? "/").slice(1),
	};
}

/** Gate helper: does this request carry a valid play token for the build its path names? */
export function playGrant(
	request: { method: string; pathname: string },
	secret: string,
	now = Date.now(),
): boolean {
	const method = request.method.toUpperCase();
	if (method !== "GET" && method !== "HEAD") return false;
	const parsed = parsePlayPath(request.pathname);
	return (
		parsed !== null && checkPlayToken(secret, parsed.token, parsed.id, now)
	);
}
