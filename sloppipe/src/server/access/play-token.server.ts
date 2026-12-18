import { env } from "#/env";
import {
	checkPlayToken,
	createPlayToken,
	DEFAULT_PLAY_TTL_SECONDS,
	playTokenPrefix,
} from "./play-token";

// Play tokens with the app's auth secret. Call signPlayToken only from server
// code that already passed the access gate (a loader or server function), so
// with login on a token is always minted for a signed-in session.
//
//   const token = signPlayToken(id);                 // 1 hour by default
//   const url = playTokenPrefix(id, token);           // /api/play/b/<id>/~<token>/

export function signPlayToken(
	id: string,
	ttlSeconds = DEFAULT_PLAY_TTL_SECONDS,
): string {
	return createPlayToken(env.BETTER_AUTH_SECRET, id, ttlSeconds);
}

export function verifyPlayToken(token: string, id: string): boolean {
	return checkPlayToken(env.BETTER_AUTH_SECRET, token, id);
}

export { playTokenPrefix };
