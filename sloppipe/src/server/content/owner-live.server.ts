import { db } from "#/db";
import { env } from "#/env";
import { log } from "../log";
import type { ValidationReport } from "./changeset";
import { gametimeJson } from "./cli";
import { requestCommit } from "./commit-request";
import { reindexPath } from "./index-store";
import { type OwnerContext, OwnerError, type OwnerResult } from "./owner";
import { contentRoot } from "./root";

// The running app's owner context: the mounted checkout, the reference
// validator, and after each write a reindex of the touched paths plus a
// commit request for the host committer. Server functions call owner
// actions through runOwner so every area reports errors the same way.

export function liveOwnerContext(): OwnerContext {
	const root = contentRoot();
	return {
		root,
		validate: async (at) =>
			(await gametimeJson<ValidationReport>(at, "validate")).data,
		afterWrite: async (paths, subject, options) => {
			for (const path of paths) {
				await reindexPath(db, root, path).catch((error: unknown) =>
					log({
						event: "index.path_failed",
						path,
						error: String(error).slice(0, 200),
					}),
				);
			}
			if (options?.commit === false) return;
			await requestCommit(env.COMMIT_REQUEST_DIR, { subject, paths }).catch(
				(error: unknown) =>
					log({
						event: "commit.request_failed",
						error: String(error).slice(0, 200),
					}),
			);
			log({ event: "content.saved", subject, paths: paths.length });
		},
	};
}

export type OwnerOutcome<T extends OwnerResult = OwnerResult> =
	| ({ ok: true } & T)
	| {
			ok: false;
			code: OwnerError["code"];
			error: string;
			currentSha256: string | null;
	  };

/** Run an owner action with the live context; expected refusals come back as `{ ok: false }`. */
export async function runOwner<T extends OwnerResult>(
	action: (ctx: OwnerContext) => Promise<T>,
): Promise<OwnerOutcome<T>> {
	try {
		return { ok: true, ...(await action(liveOwnerContext())) };
	} catch (error) {
		if (error instanceof OwnerError)
			return {
				ok: false,
				code: error.code,
				error: error.message,
				currentSha256: error.currentSha256,
			};
		throw error;
	}
}
