import { opendir } from "node:fs/promises";
import { join } from "node:path";

export interface WalkOptions {
	/** Directory names never entered, anywhere. */
	skipDirs?: ReadonlySet<string>;
	/** Repo-relative directory paths never entered. */
	skipPaths?: ReadonlySet<string>;
	/** Stop after visiting this many entries (files + dirs). */
	maxEntries?: number;
	maxDepth?: number;
}

export const DEFAULT_SKIP_DIRS: ReadonlySet<string> = new Set([
	".git",
	"node_modules",
	".sloppipe-tmp",
]);

/**
 * Yield repo-relative POSIX paths of regular files under `start` (itself
 * repo-relative, "" for the root). Symlinks are never followed or yielded.
 */
export async function* walkFiles(
	root: string,
	start: string,
	options: WalkOptions = {},
): AsyncGenerator<string> {
	const skipDirs = options.skipDirs ?? DEFAULT_SKIP_DIRS;
	const maxEntries = options.maxEntries ?? 100_000;
	const maxDepth = options.maxDepth ?? 32;
	let seen = 0;
	const stack: { rel: string; depth: number }[] = [{ rel: start, depth: 0 }];
	while (stack.length > 0) {
		const { rel, depth } = stack.pop() as { rel: string; depth: number };
		let dir: Awaited<ReturnType<typeof opendir>>;
		try {
			dir = await opendir(rel ? join(root, rel) : root);
		} catch {
			continue;
		}
		const children: string[] = [];
		for await (const entry of dir) {
			seen += 1;
			if (seen > maxEntries) return;
			const childRel = rel ? `${rel}/${entry.name}` : entry.name;
			if (entry.isSymbolicLink()) continue;
			if (entry.isDirectory()) {
				if (skipDirs.has(entry.name) || options.skipPaths?.has(childRel))
					continue;
				if (depth + 1 <= maxDepth) children.push(childRel);
			} else if (entry.isFile()) {
				yield childRel;
			}
		}
		children.sort().reverse();
		for (const child of children) stack.push({ rel: child, depth: depth + 1 });
	}
}

/** The literal directory prefix of a glob (`games/*\/x/**` → `games`). */
export function staticPrefix(glob: string): string {
	const parts: string[] = [];
	for (const segment of glob.split("/")) {
		if (/[*?]/.test(segment)) break;
		parts.push(segment);
	}
	// A glob with no wildcard names a file; walk its parent.
	if (parts.length === glob.split("/").length) parts.pop();
	return parts.join("/");
}
