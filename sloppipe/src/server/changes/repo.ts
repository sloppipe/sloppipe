import { BINARY_GLOBS, WRITE_GLOBS } from "../content/allowlist";
import { pendingCommitRequest } from "../content/commit-request";
import { readContentText } from "../content/docs";
import { assertRev, gitHead, gitShowFile, runGit } from "../content/git";
import { matchesAny } from "../content/glob";
import { normaliseRelative } from "../content/paths";
import { sha256Hex } from "../content/write";
import { type Actor, type ChangeStatus, classifyCommit } from "./classify";

// Read-only git helpers for the change feed and page history, on top of the
// shared read-only layer (content/git.ts): commit message bodies (the
// committer's trailer tells owner saves from agent commits), uncommitted
// content changes, and one file's before/after text for a diff.

const FIELD = "\u001f";
const RECORD = "\u001e";

export interface CommitMessage {
	parents: string[];
	body: string;
	/** Committer date, ISO 8601 (classify.ts needs it for pre-trailer commits). */
	committedAt: string;
}

/** Message bodies (everything after the subject), parents and committer dates of the given commits. */
export async function commitMessages(
	root: string,
	shas: readonly string[],
): Promise<Map<string, CommitMessage>> {
	const out = new Map<string, CommitMessage>();
	if (shas.length === 0) return out;
	const output = await runGit(root, [
		"log",
		"--no-walk=unsorted",
		"--no-color",
		`--format=${RECORD}%H${FIELD}%P${FIELD}%cI${FIELD}%B`,
		"--end-of-options",
		...shas.map(assertRev),
	]);
	for (const chunk of output.split(RECORD)) {
		if (!chunk) continue;
		const [sha = "", parents = "", committedAt = "", ...rest] =
			chunk.split(FIELD);
		const raw = rest.join(FIELD);
		const lines = raw.split("\n");
		out.set(sha, {
			parents: parents.split(" ").filter(Boolean),
			body: lines.slice(1).join("\n"),
			committedAt,
		});
	}
	return out;
}

export async function actorsFor(
	root: string,
	commits: readonly { sha: string; subject: string; committedAt?: string }[],
): Promise<Map<string, Actor>> {
	const messages = await commitMessages(
		root,
		commits.map((c) => c.sha),
	).catch(() => new Map<string, CommitMessage>());
	return new Map(
		commits.map((commit) => [
			commit.sha,
			classifyCommit({
				subject: commit.subject,
				body: messages.get(commit.sha)?.body ?? "",
				committedAt:
					messages.get(commit.sha)?.committedAt ?? commit.committedAt,
			}),
		]),
	);
}

export interface PendingFile {
	path: string;
	status: ChangeStatus;
	/** The app asked the committer to commit this path (an owner save waiting for it). */
	requested: boolean;
}

/**
 * Content files that differ from HEAD in the working tree (staged, unstaged
 * or untracked) and that the committer has not committed yet. Reference
 * files (`files/**`) are stored in Git LFS: the checkout holds the real bytes
 * while HEAD holds a pointer, and the app's git has no git-lfs, so `git diff`
 * calls every such file "modified" whenever it rehashes it. For those, the
 * pointer's `oid sha256:` is compared with the working file's sha256 instead
 * (exact, no git-lfs needed). A file HEAD stores raw (not LFS) keeps git's
 * verdict.
 */
export async function pendingChanges(
	root: string,
	requestDir: string | null,
): Promise<PendingFile[]> {
	if (!(await gitHead(root))) return [];
	const spec = `:(glob)${WRITE_GLOBS[0] ?? "content/**"}`;
	const [tracked, untracked, request] = await Promise.all([
		runGit(root, [
			"diff",
			"--name-status",
			"--no-renames",
			"--no-color",
			"--no-ext-diff",
			"--no-textconv",
			"-z",
			"HEAD",
			"--",
			spec,
		]),
		runGit(root, [
			"ls-files",
			"--others",
			"--exclude-standard",
			"-z",
			"--",
			spec,
		]),
		requestDir ? pendingCommitRequest(requestDir) : Promise.resolve(null),
	]);
	const requested = new Set(request?.paths ?? []);
	const files = new Map<string, PendingFile>();
	const parts = tracked.split("\0");
	for (let i = 0; i + 1 < parts.length; i += 2) {
		const code = parts[i] ?? "";
		const path = parts[i + 1] ?? "";
		if (!code || !path) continue;
		const status: ChangeStatus =
			code[0] === "A" ? "added" : code[0] === "D" ? "deleted" : "modified";
		if (
			status === "modified" &&
			matchesAny(path, BINARY_GLOBS) &&
			!(await binaryChanged(root, path))
		)
			continue;
		files.set(path, { path, status, requested: requested.has(path) });
	}
	for (const path of untracked.split("\0")) {
		if (path && !files.has(path))
			files.set(path, {
				path,
				status: "added",
				requested: requested.has(path),
			});
	}
	return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

const LFS_POINTER =
	/^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize (\d+)\n/;
/** LFS pointers are under 200 bytes; anything bigger in HEAD is a raw blob. */
const MAX_POINTER_BYTES = 1024;

/**
 * Whether a reference file differs from HEAD. HEAD holds an LFS pointer:
 * compare its oid with the working bytes. HEAD holds the raw file (no LFS)
 * or cannot be read: trust git, which already compared the raw bytes.
 */
export async function binaryChanged(
	root: string,
	path: string,
): Promise<boolean> {
	try {
		const size = Number(
			(await runGit(root, ["cat-file", "-s", `HEAD:${path}`])).trim(),
		);
		if (!Number.isFinite(size) || size > MAX_POINTER_BYTES) return true;
		const head = await gitShowFile(root, "HEAD", path);
		const pointer = head ? LFS_POINTER.exec(head) : null;
		if (!pointer) return true;
		const { readFile } = await import("node:fs/promises");
		const { join } = await import("node:path");
		const bytes = await readFile(join(root, path));
		return (
			bytes.byteLength !== Number(pointer[2]) || sha256Hex(bytes) !== pointer[1]
		);
	} catch {
		return true;
	}
}

export interface FileVersions {
	before: string | null;
	after: string | null;
	binary: boolean;
	tooLarge: boolean;
	/** sha256 of the working-tree file for a "pending" comparison. */
	afterSha256: string | null;
}

const MAX_DIFF_BYTES = 512 * 1024;

/**
 * One file's text before and after a change: a commit (parent versus commit)
 * or "pending" (HEAD versus the working tree). Binary files are never read.
 */
export async function fileVersions(
	root: string,
	rev: string,
	path: string,
): Promise<FileVersions> {
	const rel = normaliseRelative(path);
	if (!rel.startsWith("content/")) throw new Error("Not a content path");
	if (matchesAny(rel, BINARY_GLOBS))
		return {
			before: null,
			after: null,
			binary: true,
			tooLarge: false,
			afterSha256: null,
		};
	let before: string | null;
	let after: string | null;
	let afterSha256: string | null = null;
	if (rev === "pending") {
		before = (await gitHead(root))
			? await gitShowFile(root, "HEAD", rel)
			: null;
		const read = await readContentText(root, rel);
		after = "text" in read ? read.text : null;
		afterSha256 = "text" in read ? sha256Hex(read.bytes) : null;
	} else {
		const full = await resolveSha(root, rev);
		if (!full) throw new Error(`Unknown revision ${rev}`);
		const message = (await commitMessages(root, [full])).get(full);
		const parent = message?.parents[0] ?? null;
		before = parent ? await gitShowFile(root, parent, rel) : null;
		after = await gitShowFile(root, full, rel);
	}
	const tooLarge =
		(before?.length ?? 0) > MAX_DIFF_BYTES ||
		(after?.length ?? 0) > MAX_DIFF_BYTES;
	return {
		before: tooLarge ? null : before,
		after: tooLarge ? null : after,
		binary: false,
		tooLarge,
		afterSha256,
	};
}

/** Full sha of an abbreviated revision (git log prints full ones). */
async function resolveSha(root: string, rev: string): Promise<string | null> {
	try {
		return (
			await runGit(root, [
				"rev-parse",
				"--verify",
				"--quiet",
				`${assertRev(rev)}^{commit}`,
			])
		).trim();
	} catch {
		return null;
	}
}
