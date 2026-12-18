import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import {
	lstat,
	mkdir,
	open,
	readFile,
	realpath,
	rename,
	rmdir,
	unlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { ContentPathError, resolveForWrite } from "./paths";

/**
 * Temp files live in `content/.sloppipe-tmp/`. The deployed container mounts
 * the checkout read-only and only `content/` read-write, so the temp dir must
 * sit inside `content/` for the final rename to stay on one mount (atomic).
 * A dot-directory directly under `content/` is never content: the app's
 * allowlist (paths.ts `isAppInternal`), the index, `./gametime validate`, the
 * committer's pathspecs and the repo's .gitignore all skip it, so a
 * half-written file is never read, indexed or committed.
 */
export const TEMP_DIR_NAME = ".sloppipe-tmp";
/** Repo-relative temp dir. */
export const TEMP_DIR = `content/${TEMP_DIR_NAME}`;

export class ContentConflictError extends Error {
	constructor(
		readonly path: string,
		readonly currentSha256: string | null,
	) {
		super("The file changed since it was read");
		this.name = "ContentConflictError";
	}
}

export function sha256Hex(data: Uint8Array | string): string {
	return createHash("sha256").update(data).digest("hex");
}

export interface WriteOptions {
	/**
	 * Optimistic concurrency: the sha256 the caller last read, or null for "must
	 * not exist yet". Omit to overwrite unconditionally.
	 */
	expectedSha256?: string | null;
	/** Largest accepted payload. */
	maxBytes?: number;
}

export interface WriteResult {
	rel: string;
	sha256: string;
	bytes: number;
	created: boolean;
}

async function currentSha(abs: string): Promise<string | null> {
	try {
		return sha256Hex(await readFile(abs));
	} catch {
		return null;
	}
}

async function fsyncDir(path: string): Promise<void> {
	const handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY);
	try {
		await handle.sync();
	} finally {
		await handle.close();
	}
}

/** Create missing parent directories one at a time, refusing symlinks. */
async function ensureParents(realRoot: string, abs: string): Promise<void> {
	const parent = dirname(abs);
	const rel = parent.slice(realRoot.length + 1);
	if (!rel) return;
	let current = realRoot;
	for (const segment of rel.split("/")) {
		current = join(current, segment);
		try {
			await mkdir(current);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const stats = await lstat(current);
		if (stats.isSymbolicLink() || !stats.isDirectory())
			throw new ContentPathError("symlink", "A parent is not a real directory");
	}
}

/** The temp dir, created when missing; it and `content/` must be real directories. */
async function ensureTempDir(realRoot: string): Promise<string> {
	const content = join(realRoot, "content");
	const tempDir = join(content, TEMP_DIR_NAME);
	for (const dir of [content, tempDir]) {
		try {
			await mkdir(dir);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
		const stats = await lstat(dir);
		if (stats.isSymbolicLink() || !stats.isDirectory())
			throw new ContentPathError(
				"symlink",
				"The temp dir is not a real directory",
			);
	}
	return tempDir;
}

/**
 * A fresh temp file (O_EXCL). The temp dir is removed again once empty (see
 * removeTempDir), so a concurrent write may remove it between our mkdir and
 * open: go round again on ENOENT.
 */
async function openTemp(realRoot: string) {
	for (let attempt = 0; ; attempt += 1) {
		try {
			const tempDir = await ensureTempDir(realRoot);
			const temp = join(tempDir, `${randomBytes(12).toString("hex")}.tmp`);
			const handle = await open(
				temp,
				constants.O_WRONLY |
					constants.O_CREAT |
					constants.O_EXCL |
					constants.O_NOFOLLOW,
				0o644,
			);
			return { temp, handle, tempDir };
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT" || attempt >= 5)
				throw error;
		}
	}
}

/**
 * Remove the temp dir when it is empty, so no leftover directory sits in
 * `content/` between writes (a `./gametime` that predates the dot-directory
 * rule would call it an unexpected entry). Another write's temp file keeps
 * it (ENOTEMPTY): that write removes it when done.
 */
async function removeTempDir(tempDir: string): Promise<void> {
	await rmdir(tempDir).catch(() => {});
}

/**
 * Write a content file atomically: temp file (O_EXCL) in the temp dir, fsync,
 * rename over the target, fsync the directory. Readers see the old or the new
 * file, never a partial one.
 */
export async function writeContentFile(
	root: string,
	path: unknown,
	data: Uint8Array | string,
	options: WriteOptions = {},
): Promise<WriteResult> {
	const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
	if (options.maxBytes !== undefined && bytes.byteLength > options.maxBytes)
		throw new ContentPathError("invalid", "File is too large");
	const target = await resolveForWrite(root, path);
	if (options.expectedSha256 !== undefined) {
		const current = target.exists ? await currentSha(target.abs) : null;
		if (current !== options.expectedSha256)
			throw new ContentConflictError(target.rel, current);
	}
	const realRoot = await realpath(root);
	await ensureParents(realRoot, target.abs);
	const { temp, handle, tempDir } = await openTemp(realRoot);
	try {
		await handle.writeFile(bytes);
		await handle.sync();
	} catch (error) {
		await handle.close();
		await unlink(temp).catch(() => {});
		await removeTempDir(tempDir);
		throw error;
	}
	await handle.close();
	// Re-check right before the rename: a symlink swapped in meanwhile is refused.
	try {
		await resolveForWrite(root, target.rel);
		await rename(temp, target.abs);
	} catch (error) {
		await unlink(temp).catch(() => {});
		await removeTempDir(tempDir);
		throw error;
	}
	await removeTempDir(tempDir);
	await fsyncDir(dirname(target.abs));
	return {
		rel: target.rel,
		sha256: sha256Hex(bytes),
		bytes: bytes.byteLength,
		created: !target.exists,
	};
}

/** Delete a content file (same allowlist and concurrency rules as a write). */
export async function deleteContentFile(
	root: string,
	path: unknown,
	options: Pick<WriteOptions, "expectedSha256"> = {},
): Promise<{ rel: string; deleted: boolean }> {
	const target = await resolveForWrite(root, path);
	if (!target.exists) return { rel: target.rel, deleted: false };
	if (options.expectedSha256 !== undefined) {
		const current = await currentSha(target.abs);
		if (current !== options.expectedSha256)
			throw new ContentConflictError(target.rel, current);
	}
	await unlink(target.abs);
	await fsyncDir(dirname(target.abs));
	return { rel: target.rel, deleted: true };
}
