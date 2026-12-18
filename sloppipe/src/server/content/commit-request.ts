import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

// The app never runs a git write. After a save it drops a request file here;
// the host-side committer (deploy/sloppipe-committer, systemd .path unit)
// commits the content paths and pushes. The file is advisory: the committer
// also runs on a timer and always looks at the real working tree.
//
// The committer claims a request by renaming it to
// `commit-request.claimed.<time>.<pid>` and makes up to two commits: the
// paths named here (the owner's saves, trailer `SlopPipe-Saved: owner`) and
// any other dirty content path (no trailer: shown as made outside SlopPipe).
// So `paths` must list every file a save wrote or recorded (uploaded
// reference files included); anything missing is attributed to "outside
// SlopPipe".
//
// Subjects: `subjects` lists every distinct subject the merged saves gave;
// `mixed` is true once two saves disagree (different subjects, or a save with
// no valid subject next to one with a subject) and stays true until the
// committer claims the file. `subject` is the single subject when not mixed
// (older committers read only that key).

export const COMMIT_REQUEST_FILE = "commit-request";
const CLAIMED_PREFIX = `${COMMIT_REQUEST_FILE}.claimed.`;
/** Paths kept per request; the committer treats a path it does not list as made outside SlopPipe. */
const MAX_PATHS = 2000;
/** Distinct subjects kept per request (the commit body lists them). */
const MAX_SUBJECTS = 50;

/** One Conventional Commit subject line. */
const SUBJECT =
	/^(?:feat|fix|docs|chore|refactor|style|test)(?:\([a-z0-9-]+\))?!?: .{1,90}$/u;
/** Control characters (a newline above all) are refused outright (review B7). */
const CONTROL = /\p{Cc}/u;

export function validSubject(value: unknown): value is string {
	return (
		typeof value === "string" && !CONTROL.test(value) && SUBJECT.test(value)
	);
}

export interface CommitRequest {
	requestedAt: string;
	/** The one subject of every merged save; null when none or mixed. */
	subject: string | null;
	/** Every distinct valid subject, in save order. */
	subjects: string[];
	/** The merged saves did not all share one subject. */
	mixed: boolean;
	paths: string[];
}

/** Subjects a request file carries (`subjects`, else the single `subject`). */
function subjectsOf(request: Partial<CommitRequest>): string[] {
	const list = Array.isArray(request.subjects)
		? request.subjects
		: [request.subject];
	return list.filter(validSubject);
}

/** Merge request files (or saves) into one view of their subjects. */
function mergeSubjects(requests: readonly Partial<CommitRequest>[]): {
	subject: string | null;
	subjects: string[];
	mixed: boolean;
} {
	const subjects: string[] = [];
	let unnamed = false;
	let mixed = false;
	for (const request of requests) {
		if (request.mixed === true) mixed = true;
		const own = subjectsOf(request);
		if (own.length === 0) unnamed = true;
		for (const subject of own)
			if (!subjects.includes(subject)) subjects.push(subject);
	}
	if (subjects.length > 1 || (unnamed && subjects.length > 0)) mixed = true;
	return {
		subject: !mixed && subjects.length === 1 ? (subjects[0] ?? null) : null,
		subjects: subjects.slice(0, MAX_SUBJECTS),
		mixed,
	};
}

/** Ask the host committer to run. Merges with a pending request. */
export async function requestCommit(
	dir: string,
	input: { subject?: string | undefined; paths?: readonly string[] } = {},
): Promise<CommitRequest> {
	await mkdir(dir, { recursive: true });
	const file = join(dir, COMMIT_REQUEST_FILE);
	const pending = await readRequest(file);
	const save: Partial<CommitRequest> = {
		subject: validSubject(input.subject) ? input.subject : null,
	};
	const paths = [
		...new Set([
			...(Array.isArray(pending?.paths) ? pending.paths : []),
			...(input.paths ?? []),
		]),
	]
		.filter((path) => typeof path === "string")
		.slice(0, MAX_PATHS);
	const request: CommitRequest = {
		requestedAt: new Date().toISOString(),
		...mergeSubjects(pending ? [pending, save] : [save]),
		paths,
	};
	const temp = join(
		dir,
		`.${COMMIT_REQUEST_FILE}.${randomBytes(6).toString("hex")}`,
	);
	await writeFile(temp, `${JSON.stringify(request)}\n`, { mode: 0o644 });
	await rename(temp, file);
	return request;
}

async function readRequest(
	file: string,
): Promise<Partial<CommitRequest> | null> {
	try {
		const data = JSON.parse(await readFile(file, "utf8")) as unknown;
		return data && typeof data === "object"
			? (data as Partial<CommitRequest>)
			: null;
	} catch {
		return null;
	}
}

/**
 * What the committer still has to commit for the app: the pending request
 * merged with any request a committer run claimed but has not finished (for
 * example one refused by validation). Null when there is none.
 */
export async function pendingCommitRequest(
	dir: string,
): Promise<CommitRequest | null> {
	let names: string[] = [];
	try {
		names = (await readdir(dir)).filter(
			(name) => name === COMMIT_REQUEST_FILE || name.startsWith(CLAIMED_PREFIX),
		);
	} catch {
		return null;
	}
	const requests = (
		await Promise.all(names.map((name) => readRequest(join(dir, name))))
	).filter((request): request is Partial<CommitRequest> => request !== null);
	if (requests.length === 0) return null;
	const times = requests
		.map((request) => request.requestedAt)
		.filter((value): value is string => typeof value === "string")
		.sort();
	return {
		requestedAt: times[0] ?? new Date(0).toISOString(),
		...mergeSubjects(requests),
		paths: [
			...new Set(
				requests.flatMap((request) =>
					Array.isArray(request.paths)
						? request.paths.filter((path) => typeof path === "string")
						: [],
				),
			),
		],
	};
}
