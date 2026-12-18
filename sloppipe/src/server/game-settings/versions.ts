import { gitHead, gitLog, gitShowFile } from "../content/git";
import { sha256Hex } from "../content/write";

// Find a past version of a content file by its sha256 (the owner baseline and
// proposal `base` record hashes, not revisions). Read-only git only. When no
// revision holds those bytes (an owner save that was never committed, or
// history older than the scan), the answer is null and callers say so rather
// than offer an action that cannot work.

const SCAN_LIMIT = 200;

export interface FoundVersion {
	/** Newest commit whose version of the file has this hash. */
	rev: string;
	subject: string;
	committedAt: string;
	text: string;
}

export async function findVersionByHash(
	root: string,
	path: string,
	hash: string,
): Promise<FoundVersion | null> {
	if (!(await gitHead(root))) return null;
	const commits = await gitLog(root, [path], { limit: SCAN_LIMIT }).catch(
		() => [],
	);
	for (const commit of commits) {
		const text = await gitShowFile(root, commit.sha, path).catch(() => null);
		if (text !== null && sha256Hex(text) === hash)
			return {
				rev: commit.sha,
				subject: commit.subject,
				committedAt: commit.committedAt,
				text,
			};
	}
	return null;
}

/**
 * A revision at which `path` does not exist (to revert an added page by
 * deleting it): HEAD when the file is untracked there, else the parent of the
 * oldest commit that added it.
 */
export async function findAbsentRevision(
	root: string,
	path: string,
): Promise<string | null> {
	const head = await gitHead(root);
	if (!head) return null;
	if ((await gitShowFile(root, head, path).catch(() => "")) === null)
		return head;
	const commits = await gitLog(root, [path], { limit: SCAN_LIMIT }).catch(
		() => [],
	);
	for (const commit of commits) {
		const added = commit.files.some(
			(file) => file.path === path && file.status.startsWith("A"),
		);
		const parent = commit.parents[0];
		if (added && parent) {
			const before = await gitShowFile(root, parent, path).catch(() => "");
			if (before === null) return parent;
		}
	}
	return null;
}

/** Recent commits that touched a file (for history lists). */
export async function fileHistory(root: string, path: string, limit = 5) {
	if (!(await gitHead(root))) return [];
	const commits = await gitLog(root, [path], { limit }).catch(() => []);
	return commits.map((commit) => ({
		sha: commit.sha,
		subject: commit.subject,
		committedAt: commit.committedAt,
		author: commit.authorName,
	}));
}
