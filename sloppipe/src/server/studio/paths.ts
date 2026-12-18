import {
	ContentPathError,
	canRead,
	normaliseRelative,
	type ResolvedPath,
	resolveForRead,
} from "../content/paths";

// What the studio may show and serve. The shared read layer (content/paths.ts)
// only keeps secrets and git internals out, so on its own it would serve any
// file in the shared `.cache` (tool installs, SDKs). The studio is stricter:
//
//   .cache/scratch/**   captures, results, build folders of kit selftests
//   games/**            the games themselves, previews, releases
//   platforms/**        kit metadata and READMEs
//   examples/**         the example index
//
// and never a dot-segment, node_modules or a private folder inside those.
// Applied twice: to the requested path and to the real path after symlinks.

const SCRATCH_PREFIX = ".cache/scratch/";
const ROOT_DIRS: ReadonlySet<string> = new Set([
	"games",
	"platforms",
	"examples",
]);
const DENY_SEGMENTS: ReadonlySet<string> = new Set([
	"node_modules",
	"private",
	"__pycache__",
]);

export function studioReadable(rel: string): boolean {
	if (!canRead(rel)) return false;
	const segments = rel.split("/");
	let below: string[];
	if (rel.startsWith(SCRATCH_PREFIX) && segments.length > 2)
		below = segments.slice(2);
	else if (ROOT_DIRS.has(segments[0] as string) && segments.length > 1)
		below = segments.slice(1);
	else return false;
	return below.every(
		(segment) => !segment.startsWith(".") && !DENY_SEGMENTS.has(segment),
	);
}

/**
 * Resolve a repo-relative file for serving. Realpath containment and the
 * shared deny list come from `resolveForRead`; the studio allowlist is checked
 * on the requested path and again on where symlinks lead.
 */
export async function resolveStudioFile(
	root: string,
	input: unknown,
): Promise<ResolvedPath> {
	const rel = normaliseRelative(input);
	if (!studioReadable(rel))
		throw new ContentPathError("denied", "Path is not served by the studio");
	const resolved = await resolveForRead(root, rel);
	if (!studioReadable(resolved.rel))
		throw new ContentPathError("denied", "Path is not served by the studio");
	return resolved;
}

export function studioFileUrl(rel: string, download = false): string {
	const encoded = rel.split("/").map(encodeURIComponent).join("/");
	return `/api/play/f/${encoded}${download ? "?download=1" : ""}`;
}
