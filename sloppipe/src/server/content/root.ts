import { access, constants, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { env } from "#/env";
import { WRITE_DENY_GLOBS, WRITE_GLOBS } from "./allowlist";
import { pendingCommitRequest } from "./commit-request";
import { gitBranch, gitHead } from "./git";

/** The configured content root (the mounted repo checkout). */
export function contentRoot(): string {
	return env.CONTENT_ROOT;
}

export interface ContentRootStatus {
	path: string;
	exists: boolean;
	realPath: string | null;
	isGitCheckout: boolean;
	/** content/ is writable (the only read-write mount in the deployed stack). */
	writable: boolean;
	head: string | null;
	branch: string | null;
	kits: number;
	writeGlobs: readonly string[];
	denyGlobs: readonly string[];
	commitRequestDir: string;
	pendingCommit: { requestedAt: string; paths: number } | null;
}

export async function contentRootStatus(
	root = contentRoot(),
): Promise<ContentRootStatus> {
	const status: ContentRootStatus = {
		path: root,
		exists: false,
		realPath: null,
		isGitCheckout: false,
		writable: false,
		head: null,
		branch: null,
		kits: 0,
		writeGlobs: WRITE_GLOBS,
		denyGlobs: WRITE_DENY_GLOBS,
		commitRequestDir: env.COMMIT_REQUEST_DIR,
		pendingCommit: null,
	};
	try {
		status.realPath = await realpath(root);
		status.exists = (await stat(status.realPath)).isDirectory();
	} catch {
		return status;
	}
	status.isGitCheckout = await stat(join(root, ".git"))
		.then(() => true)
		.catch(() => false);
	status.writable = await access(join(root, "content"), constants.W_OK)
		.then(() => true)
		.catch(() => false);
	if (status.isGitCheckout) {
		status.head = await gitHead(root);
		status.branch = await gitBranch(root);
	}
	const { listKits } = await import("./builds");
	status.kits = (await listKits(root)).length;
	const pending = await pendingCommitRequest(env.COMMIT_REQUEST_DIR);
	status.pendingCommit = pending
		? { requestedAt: pending.requestedAt, paths: pending.paths.length }
		: null;
	return status;
}
