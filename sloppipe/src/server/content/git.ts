import { execFile } from "node:child_process";
import { normaliseRelative } from "./paths";

// Read-only git. The ONLY place the app runs git. Subcommands are allowlisted,
// no network transport is permitted, optional locks are off (so `git` never
// rewrites the index as a side effect) and hooks/fsmonitor are disabled. In
// the deployed stack .git is also mounted read-only, so a write would fail
// even if this module had a bug.

const READ_ONLY_SUBCOMMANDS = new Set([
	"log",
	"show",
	"diff",
	"rev-parse",
	"cat-file",
	"ls-files",
	"symbolic-ref",
]);

const MAX_OUTPUT = 16 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export class GitError extends Error {
	constructor(
		message: string,
		readonly stderr = "",
	) {
		super(message);
		this.name = "GitError";
	}
}

/** A commit id or a HEAD-relative name; nothing that git could read as an option. */
const REV_PATTERN = /^(?:[0-9a-f]{4,64}|HEAD(?:[~^][0-9]{0,4})*)$/;

export function assertRev(rev: string): string {
	if (!REV_PATTERN.test(rev)) throw new GitError(`Invalid revision: ${rev}`);
	return rev;
}

export async function runGit(
	root: string,
	args: readonly string[],
): Promise<string> {
	const subcommand = args[0];
	if (!subcommand || !READ_ONLY_SUBCOMMANDS.has(subcommand))
		throw new GitError(`git ${subcommand ?? ""} is not allowed`);
	const fullArgs = [
		"-C",
		root,
		"--no-pager",
		"-c",
		"protocol.allow=never",
		"-c",
		"core.hooksPath=/dev/null",
		"-c",
		"core.fsmonitor=false",
		"-c",
		"core.untrackedCache=false",
		"-c",
		"gc.auto=0",
		"-c",
		"maintenance.auto=false",
		...args,
	];
	return await new Promise((resolve, reject) => {
		execFile(
			"git",
			fullArgs,
			{
				encoding: "utf8",
				maxBuffer: MAX_OUTPUT,
				timeout: TIMEOUT_MS,
				env: {
					PATH: process.env.PATH ?? "/usr/bin:/bin",
					HOME: process.env.HOME ?? "/tmp",
					LANG: "C.UTF-8",
					GIT_OPTIONAL_LOCKS: "0",
					GIT_TERMINAL_PROMPT: "0",
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_NO_REPLACE_OBJECTS: "1",
					GIT_ALLOW_PROTOCOL: "",
					GIT_ADVICE: "0",
				},
			},
			(error, stdout, stderr) => {
				if (error)
					reject(
						new GitError(
							`git ${subcommand} failed: ${String(stderr).trim().slice(0, 500) || error.message}`,
							String(stderr),
						),
					);
				else resolve(String(stdout));
			},
		);
	});
}

export interface GitCommit {
	sha: string;
	parents: string[];
	authorName: string;
	authorEmail: string;
	authoredAt: string;
	committedAt: string;
	subject: string;
	files: { status: string; path: string; oldPath?: string }[];
}

const FIELD = "\u001f";
const RECORD = "\u001e";

/**
 * Pathspecs for git: plain paths are literal (no magic, no wildcards); globs
 * use git's `glob` magic, which matches our glob.ts semantics for `*` and `**`.
 */
export function pathspecs(
	paths: readonly string[],
	globs: readonly string[] = [],
): string[] {
	return [
		...paths.map((path) => `:(literal)${normaliseRelative(path)}`),
		...globs.map((glob) => `:(glob)${normaliseRelative(glob)}`),
	];
}

/** HEAD commit id, or null for an empty repository. */
export async function gitHead(root: string): Promise<string | null> {
	try {
		return (
			await runGit(root, ["rev-parse", "--verify", "--quiet", "HEAD"])
		).trim();
	} catch {
		return null;
	}
}

/** Current branch name, or null when detached. */
export async function gitBranch(root: string): Promise<string | null> {
	try {
		return (
			await runGit(root, ["symbolic-ref", "--quiet", "--short", "HEAD"])
		).trim();
	} catch {
		return null;
	}
}

export interface LogOptions {
	/** Only commits not reachable from this revision (exclusive), e.g. a last-seen marker. */
	since?: string | undefined;
	/** Start point; default HEAD. */
	rev?: string | undefined;
	limit?: number | undefined;
	/** Glob pathspecs (glob.ts syntax), e.g. allowlist.WRITE_GLOBS. */
	globs?: readonly string[] | undefined;
}

/**
 * Commits that touched any of `paths` or `options.globs` (repo-relative;
 * directories allowed; both empty means the whole repo), newest first, with
 * changed files limited to those paths.
 */
export async function gitLog(
	root: string,
	paths: readonly string[],
	options: LogOptions = {},
): Promise<GitCommit[]> {
	const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
	const head = assertRev(options.rev ?? "HEAD");
	const range = options.since ? `${assertRev(options.since)}..${head}` : head;
	if (!(await gitHead(root))) return [];
	const output = await runGit(root, [
		"log",
		`--max-count=${limit}`,
		"--no-color",
		"--no-renames",
		"--name-status",
		`--format=${RECORD}%H${FIELD}%P${FIELD}%an${FIELD}%ae${FIELD}%aI${FIELD}%cI${FIELD}%s`,
		"--end-of-options",
		range,
		"--",
		...pathspecs(paths, options.globs),
	]);
	const commits: GitCommit[] = [];
	for (const chunk of output.split(RECORD)) {
		if (!chunk.trim()) continue;
		const [header = "", ...lines] = chunk.split("\n");
		const [
			sha,
			parents,
			authorName,
			authorEmail,
			authoredAt,
			committedAt,
			subject,
		] = header.split(FIELD);
		if (!sha) continue;
		commits.push({
			sha,
			parents: parents ? parents.split(" ").filter(Boolean) : [],
			authorName: authorName ?? "",
			authorEmail: authorEmail ?? "",
			authoredAt: authoredAt ?? "",
			committedAt: committedAt ?? "",
			subject: subject ?? "",
			files: lines
				.filter((line) => line.trim())
				.map((line) => {
					const [status = "", path = "", newPath] = line.split("\t");
					return newPath
						? { status, path: newPath, oldPath: path }
						: { status, path };
				}),
		});
	}
	return commits;
}

/** A file's bytes at a revision, or null when it does not exist there. */
export async function gitShowFile(
	root: string,
	rev: string,
	path: string,
): Promise<string | null> {
	const rel = normaliseRelative(path);
	try {
		return await runGit(root, [
			"show",
			"--no-color",
			"--end-of-options",
			`${assertRev(rev)}:${rel}`,
		]);
	} catch (error) {
		if (
			error instanceof GitError &&
			/does not exist|exists on disk, but not in/.test(error.stderr)
		)
			return null;
		throw error;
	}
}

/** Unified diff between two revisions, limited to `paths`. */
export async function gitDiff(
	root: string,
	from: string,
	to: string,
	paths: readonly string[] = [],
	globs: readonly string[] = [],
): Promise<string> {
	return await runGit(root, [
		"diff",
		"--no-color",
		"--no-ext-diff",
		"--no-textconv",
		"--end-of-options",
		assertRev(from),
		assertRev(to),
		"--",
		...pathspecs(paths, globs),
	]);
}
