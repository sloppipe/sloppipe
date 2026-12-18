import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { defineHandler } from "nitro/h3";
import { db } from "../src/db";
import { env } from "../src/env";
import { playGrant } from "../src/server/access/play-token";
import { decideAccess, forwardedHostsOf, isPlaytestRequest } from "../src/server/access/policy";
import { livePlaytestGrant } from "../src/server/playtest/grant.server";
import { effectiveLanOrigins, loadSettings, publicOrigin } from "../src/server/settings";

// Outer gate. Nitro's own static handler always runs before any user
// middleware, so it is switched off (nitro.config.ts) and this handler serves
// the build's static files itself, after the host and origin rules. No byte
// leaves on an unknown host, or on the public host while auth is off. Session
// checks happen in the app's own gate (src/start.ts); the build assets carry
// no content and the login page needs them, so they need no session.
const PUBLIC_DIR = process.env.SLOPPIPE_PUBLIC_DIR; // set by scripts/start.mjs
// Build output types only; repo files go through /api/file with their own,
// stricter table (no script or stylesheet types there).
const BUILD_TYPES: Record<string, string> = {
	js: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	svg: "image/svg+xml",
	woff2: "font/woff2",
	png: "image/png",
	map: "application/json",
};
const STATIC_PATH = /^\/(?:assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*|favicon\.svg)$/;

export default defineHandler(async (event) => {
	const request = event.req;
	const url = new URL(request.url);
	const settings = await loadSettings(db);
	const decision = decideAccess(
		{
			method: request.method,
			pathname: url.pathname,
			host: request.headers.get("host") ?? url.host,
			forwardedHosts: forwardedHostsOf(request.headers),
			origin: request.headers.get("origin"),
			playGrant: playGrant({ method: request.method, pathname: url.pathname }, env.BETTER_AUTH_SECRET),
			// A playtest link token, checked against its database record (revoked or expired links never pass).
			playtestGrant: isPlaytestRequest(request.method, url.pathname)
				? await livePlaytestGrant({ method: request.method, pathname: url.pathname })
				: false,
		},
		{
			authEnabled: settings.authEnabled,
			lanOrigins: effectiveLanOrigins(settings),
			playtestWithoutSignIn: settings.playtestWithoutSignIn,
		},
		publicOrigin(),
	);
	if (!decision.allow)
		return new Response(`Refused: ${decision.reason}\n`, {
			status: decision.status,
			headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
		});
	if (!PUBLIC_DIR || !STATIC_PATH.test(url.pathname)) return;
	if (request.method !== "GET" && request.method !== "HEAD") return;
	const file = join(PUBLIC_DIR, url.pathname);
	const info = await stat(file).catch(() => null);
	if (!info?.isFile()) return;
	const headers = new Headers({
		"content-type": BUILD_TYPES[file.split(".").pop() ?? ""] ?? "application/octet-stream",
		"content-length": String(info.size),
		"x-content-type-options": "nosniff",
		"cache-control": url.pathname.startsWith("/assets/")
			? "public, max-age=31536000, immutable"
			: "public, max-age=3600",
	});
	if (request.method === "HEAD") return new Response(null, { headers });
	return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers });
});
