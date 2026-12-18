import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { deleteContentFile, sha256Hex, writeContentFile } from "./write";

// Apply a set of content file writes as one owner action: snapshot, write,
// run the reference validator, and put every touched file back when the
// write introduced a validation error. One action at a time per content root
// (in this process; agents and the CLI are not locked out, so a rollback
// never overwrites a file someone else changed in the meantime).

export interface FileChange {
	path: string;
	/** New bytes, or null to delete. */
	data: string | Uint8Array | null;
}

export interface ValidationIssue {
	path: string;
	detail: string;
}

export interface ValidationReport {
	ok: boolean;
	errors: ValidationIssue[];
	warnings?: ValidationIssue[];
}

export type Validator = (root: string) => Promise<ValidationReport>;

export class ChangeRefusedError extends Error {
	constructor(
		message: string,
		readonly errors: ValidationIssue[],
	) {
		super(message);
		this.name = "ChangeRefusedError";
	}
}

const queues = new Map<string, Promise<unknown>>();

/** Run `task` after every earlier task for the same root has settled. */
export function withContentLock<T>(
	root: string,
	task: () => Promise<T>,
): Promise<T> {
	const previous = queues.get(root) ?? Promise.resolve();
	const run = previous.catch(() => undefined).then(task);
	const tail = run.catch(() => undefined);
	queues.set(root, tail);
	void tail.then(() => {
		if (queues.get(root) === tail) queues.delete(root);
	});
	return run;
}

async function readOrNull(root: string, rel: string): Promise<Buffer | null> {
	try {
		return await readFile(join(root, rel));
	} catch {
		return null;
	}
}

/** One batch of writes, or a function that computes it after the earlier batches ran. */
export type ChangeStep =
	| readonly FileChange[]
	| (() => Promise<readonly FileChange[]>);

async function apply(
	root: string,
	steps: readonly ChangeStep[],
	snapshot: Map<string, Buffer | null>,
	written: Map<string, string | null>,
) {
	for (const step of steps) {
		const changes = typeof step === "function" ? await step() : step;
		for (const change of changes) {
			if (!snapshot.has(change.path))
				snapshot.set(change.path, await readOrNull(root, change.path));
			if (change.data === null) {
				await deleteContentFile(root, change.path);
				written.set(change.path, null);
			} else {
				const result = await writeContentFile(root, change.path, change.data);
				written.set(change.path, result.sha256);
			}
		}
	}
}

async function restore(
	root: string,
	snapshot: Map<string, Buffer | null>,
	written: Map<string, string | null>,
) {
	for (const [path, before] of [...snapshot.entries()].reverse()) {
		const now = await readOrNull(root, path);
		const nowSha = now ? sha256Hex(now) : null;
		// Someone else touched it after our write: leave their version alone.
		if (written.has(path) && nowSha !== written.get(path)) continue;
		if (nowSha === (before ? sha256Hex(before) : null)) continue;
		if (before === null) await deleteContentFile(root, path);
		else await writeContentFile(root, path, before);
	}
}

function key(issue: ValidationIssue) {
	return `${issue.path}\u0000${issue.detail}`;
}

export interface ApplyResult {
	/** Every path written or deleted. */
	paths: string[];
	/** Validation errors that existed before this write and still exist (elsewhere in the tree). */
	preexistingErrors: ValidationIssue[];
}

/**
 * Apply `steps` (in order; each file write is atomic) and validate. When
 * validation fails, the files are restored; if every remaining error already
 * existed before the write, the write is re-applied (it does not make the
 * tree worse) and the old errors are reported; otherwise it is refused with
 * the new errors. Call inside withContentLock.
 */
export async function applyValidated(
	root: string,
	steps: readonly ChangeStep[],
	validate: Validator,
): Promise<ApplyResult> {
	const snapshot = new Map<string, Buffer | null>();
	const written = new Map<string, string | null>();
	try {
		await apply(root, steps, snapshot, written);
	} catch (error) {
		await restore(root, snapshot, written);
		throw error;
	}
	const after = await validate(root).catch(async (error: unknown) => {
		await restore(root, snapshot, written);
		throw error;
	});
	const paths = [...snapshot.keys()];
	if (after.ok) return { paths, preexistingErrors: [] };
	await restore(root, snapshot, written);
	const before = await validate(root);
	const old = new Set(before.errors.map(key));
	const introduced = after.errors.filter((issue) => !old.has(key(issue)));
	if (introduced.length > 0)
		throw new ChangeRefusedError(
			`Refused: the change does not validate (${introduced
				.slice(0, 3)
				.map((issue) => `${issue.path}: ${issue.detail}`)
				.join("; ")})`,
			introduced,
		);
	const again = new Map<string, Buffer | null>();
	const rewritten = new Map<string, string | null>();
	try {
		await apply(root, steps, again, rewritten);
	} catch (error) {
		await restore(root, again, rewritten);
		throw error;
	}
	return { paths, preexistingErrors: before.errors };
}
