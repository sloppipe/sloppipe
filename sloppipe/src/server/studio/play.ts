import { createHash } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { ContentPathError } from "../content/paths";
import { playContentType } from "./mime";
import { studioReadable } from "./paths";

// Serving playable web builds. A build is a folder found by discovery (a
// phaser or playcanvas `dist`/`release`); the route only ever serves files
// whose real path stays inside that folder. The page is meant to run in an
// iframe with `sandbox="allow-scripts allow-pointer-lock"` (opaque origin: no
// cookies, no storage, no access to the app), and the same sandbox is also set
// by CSP so opening a file directly is no different.

export const PLAY_ID = /^[0-9a-f]{16}$/;

/** Stable id of a build folder (repo-relative path). Not a secret. */
export function playId(buildRel: string): string {
	return createHash("sha256").update(buildRel).digest("hex").slice(0, 16);
}

export function playPrefix(id: string): string {
	return `/api/play/b/${id}/`;
}

function within(base: string, candidate: string): boolean {
	return candidate === base || candidate.startsWith(base + sep);
}

function normaliseInner(rest: string): string {
	if (rest === "") return "index.html";
	if (rest.endsWith("/")) return `${rest}index.html`;
	return rest;
}

export interface PlayFile {
	abs: string;
	/** Repo-relative path of the file. */
	rel: string;
	contentType: string;
	bytes: number;
}

/**
 * Resolve `rest` (the path inside the build, `""` for the index) against the
 * build folder `buildRel` of the repo at `root`. Refuses traversal, dot
 * segments, backslashes, control characters, anything that is not a regular
 * file and anything whose real path leaves the real build folder (symlinks) or
 * the studio allowlist.
 */
export async function resolvePlayFile(
	root: string,
	buildRel: string,
	rest: string,
): Promise<PlayFile> {
	const inner = normaliseInner(rest);
	if (inner.length > 1024)
		throw new ContentPathError("invalid", "Path length out of range");
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
	if (/[\u0000-\u001f\u007f\\]/.test(inner))
		throw new ContentPathError("invalid", "Path has forbidden characters");
	const segments = inner.split("/");
	for (const segment of segments) {
		if (segment === "" || segment.startsWith("."))
			throw new ContentPathError("invalid", "Path has an empty or dot segment");
	}
	const realRoot = await realpath(root);
	let realBuild: string;
	try {
		realBuild = await realpath(join(realRoot, buildRel));
	} catch {
		throw new ContentPathError("not-found", "No such build");
	}
	const buildReal = relative(realRoot, realBuild).split(sep).join("/");
	if (!within(realRoot, realBuild) || !studioReadable(`${buildReal}/x`))
		throw new ContentPathError("escape", "Build is outside the studio paths");
	let real: string;
	try {
		real = await realpath(join(realBuild, ...segments));
	} catch {
		throw new ContentPathError("not-found", "No such file");
	}
	if (!within(realBuild, real) || real === realBuild)
		throw new ContentPathError("escape", "Path leaves the build");
	const rel = relative(realRoot, real).split(sep).join("/");
	if (!studioReadable(rel))
		throw new ContentPathError("denied", "Path is not served by the studio");
	const info = await stat(real);
	if (!info.isFile()) throw new ContentPathError("not-file", "Not a file");
	return {
		abs: real,
		rel,
		contentType: playContentType(real),
		bytes: info.size,
	};
}

const HOST = /^[a-z0-9.-]+(?::\d{1,5})?$|^\[[0-9a-f:.]+\](?::\d{1,5})?$/i;

/**
 * `scheme://host[:port]` the page was loaded from, for scoping the CSP to the
 * build's own folder. The host already passed the access gate's allowlist;
 * anything odd falls back to `'self'`.
 */
export function requestOrigin(headers: Headers, url: string): string | null {
	const host = headers.get("host") ?? new URL(url).host;
	if (!HOST.test(host)) return null;
	const forwarded = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
	const scheme =
		forwarded === "https" || forwarded === "http"
			? forwarded
			: new URL(url).protocol.replace(":", "");
	if (scheme !== "http" && scheme !== "https") return null;
	return `${scheme}://${host.toLowerCase()}`;
}

/**
 * The CSP for files of one build. Network access: only the build's own folder.
 * A CSP path source ending in `/` matches every path below it, so this one
 * scope also covers the signed-frame prefix `/api/play/b/<id>/~<token>/`
 * (play-token.ts) without allowing any other build, `f/` files or the app.
 */
export function playCsp(
	id: string,
	origin: string | null,
	/** Path prefix the build is served under, when not `/api/play/b/<id>/` (a playtest link). */
	scope?: string,
): string {
	const own = origin ? `${origin}${scope ?? playPrefix(id)}` : "'self'";
	return [
		"default-src 'none'",
		`script-src ${own} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:`,
		`style-src ${own} 'unsafe-inline'`,
		`img-src ${own} data: blob:`,
		`media-src ${own} data: blob:`,
		`font-src ${own} data:`,
		`connect-src ${own} data: blob:`,
		`worker-src ${own} blob:`,
		"frame-src 'none'",
		"manifest-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'self'",
		"sandbox allow-scripts allow-pointer-lock",
	].join("; ");
}

/** Response headers for one served build file. Never sets a cookie. */
export function playHeaders(input: {
	id: string;
	origin: string | null;
	contentType: string;
	bytes: number;
	scope?: string;
}): Record<string, string> {
	return {
		"content-type": input.contentType,
		"content-length": String(input.bytes),
		"content-security-policy": playCsp(input.id, input.origin, input.scope),
		"x-content-type-options": "nosniff",
		"referrer-policy": "no-referrer",
		"permissions-policy":
			"camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=()",
		// The sandboxed frame has an opaque origin, so module scripts and fetch()
		// are cross-origin and need CORS. Public build files only; no credentials.
		"access-control-allow-origin": "*",
		"cache-control": "private, max-age=30",
		"accept-ranges": "bytes",
	};
}
