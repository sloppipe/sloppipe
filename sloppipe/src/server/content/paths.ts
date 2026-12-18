import { lstat, realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import {
	CACHE_READ_GLOBS,
	READ_DENY_GLOBS,
	WRITE_DENY_GLOBS,
	WRITE_GLOBS,
} from "./allowlist";
import { matchesAny } from "./glob";

export type ContentPathErrorCode =
	| "invalid"
	| "denied"
	| "escape"
	| "symlink"
	| "not-found"
	| "not-file";

export class ContentPathError extends Error {
	constructor(
		readonly code: ContentPathErrorCode,
		message: string,
	) {
		super(message);
		this.name = "ContentPathError";
	}
}

/**
 * Validate a repo-relative POSIX path and return it unchanged. No absolute
 * paths, no `.`/`..`/empty segments, no backslashes or control characters.
 */
export function normaliseRelative(input: unknown): string {
	if (typeof input !== "string")
		throw new ContentPathError("invalid", "Path must be a string");
	if (input.length === 0 || input.length > 1024)
		throw new ContentPathError("invalid", "Path length out of range");
	// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
	if (/[\u0000-\u001f\u007f\\]/.test(input))
		throw new ContentPathError("invalid", "Path has forbidden characters");
	if (input.startsWith("/"))
		throw new ContentPathError("invalid", "Path must be relative");
	for (const segment of input.split("/")) {
		if (segment === "" || segment === "." || segment === "..")
			throw new ContentPathError("invalid", "Path has an empty or dot segment");
	}
	return input;
}

function within(root: string, candidate: string): boolean {
	return candidate === root || candidate.startsWith(root + sep);
}

/**
 * A dot-directory directly under `content/` (`content/.sloppipe-tmp/`, the
 * atomic-write temp dir) belongs to the app, not to the content: never read,
 * indexed, served or written through the content API, and skipped by
 * `./gametime validate` and the committer.
 */
export function isAppInternal(rel: string): boolean {
	return /^content\/\.[^/]+(?:\/|$)/.test(rel);
}

export function canWrite(rel: string): boolean {
	if (isAppInternal(rel)) return false;
	return matchesAny(rel, WRITE_GLOBS) && !matchesAny(rel, WRITE_DENY_GLOBS);
}

export function canRead(rel: string): boolean {
	if (isAppInternal(rel)) return false;
	if (matchesAny(rel, READ_DENY_GLOBS)) return false;
	if (rel === ".cache" || rel.startsWith(".cache/"))
		return matchesAny(rel, CACHE_READ_GLOBS);
	return true;
}

export interface ResolvedPath {
	/** Repo-relative POSIX path. */
	rel: string;
	/** Absolute path on disk (inside the real content root). */
	abs: string;
}

/**
 * Resolve a path for reading. The file must exist, be a regular file, and its
 * real location (after following any symlink) must stay inside the root and
 * outside the read denylist.
 */
export async function resolveForRead(
	root: string,
	input: unknown,
): Promise<ResolvedPath> {
	const rel = normaliseRelative(input);
	if (!canRead(rel))
		throw new ContentPathError("denied", "Path is not readable");
	const realRoot = await realpath(root);
	let real: string;
	try {
		real = await realpath(join(realRoot, rel));
	} catch {
		throw new ContentPathError("not-found", "No such file");
	}
	if (!within(realRoot, real))
		throw new ContentPathError("escape", "Path leaves the content root");
	const realRel = relative(realRoot, real).split(sep).join("/");
	if (!canRead(realRel))
		throw new ContentPathError("denied", "Path is not readable");
	const stats = await lstat(real);
	if (!stats.isFile()) throw new ContentPathError("not-file", "Not a file");
	return { rel: realRel, abs: real };
}

/**
 * Resolve a path for writing. The path must match the write allowlist, and no
 * existing component under the root may be a symlink (so a symlinked directory
 * cannot redirect a write). An existing target must be a regular file.
 */
export async function resolveForWrite(
	root: string,
	input: unknown,
): Promise<ResolvedPath & { exists: boolean }> {
	const rel = normaliseRelative(input);
	if (!canWrite(rel))
		throw new ContentPathError("denied", "Path is not a writable content path");
	const realRoot = await realpath(root);
	const segments = rel.split("/");
	let current = realRoot;
	let exists = true;
	for (let index = 0; index < segments.length; index += 1) {
		current = join(current, segments[index] as string);
		let stats: Awaited<ReturnType<typeof lstat>>;
		try {
			stats = await lstat(current);
		} catch {
			exists = false;
			break;
		}
		if (stats.isSymbolicLink())
			throw new ContentPathError("symlink", "Path goes through a symlink");
		const last = index === segments.length - 1;
		if (!last && !stats.isDirectory())
			throw new ContentPathError("not-file", "A parent is not a directory");
		if (last && !stats.isFile())
			throw new ContentPathError("not-file", "Target is not a regular file");
	}
	const abs = join(realRoot, ...segments);
	if (!within(realRoot, abs))
		throw new ContentPathError("escape", "Path leaves the content root");
	return { rel, abs, exists };
}
