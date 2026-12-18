import {
	deleteIdea,
	type IdeaPatch,
	type OwnerContext,
	OwnerError,
	updateIdea,
} from "../content/owner";
import { readIdea } from "../content/reads";

// Area A: bulk edits over several ideas (archive, unarchive, add or remove
// tags, delete). One owner action per idea, in order, so every idea gets its own
// validated write and commit request; a failure on one never blocks the rest.

export type BulkOp =
	| { kind: "archive" }
	| { kind: "unarchive" }
	| { kind: "delete" }
	| { kind: "tag"; tags: string[] }
	| { kind: "untag"; tags: string[] };

export interface BulkOutcome {
	changed: string[];
	unchanged: string[];
	skipped: { id: string; reason: string }[];
	failed: { id: string; error: string }[];
}

function patchFor(
	op: BulkOp,
	current: { status: string; tags: string[] },
): IdeaPatch | { skip: string } | null {
	switch (op.kind) {
		case "archive":
			if (current.status === "promoted")
				return { skip: "Promoted ideas stay with their concept" };
			return current.status === "archived" ? null : { status: "archived" };
		case "unarchive":
			return current.status === "archived" ? { status: "kept" } : null;
		case "delete":
			return null;
		case "tag": {
			const next = [...current.tags];
			for (const tag of op.tags) if (!next.includes(tag)) next.push(tag);
			return next.length === current.tags.length ? null : { tags: next };
		}
		case "untag": {
			const next = current.tags.filter((tag) => !op.tags.includes(tag));
			return next.length === current.tags.length ? null : { tags: next };
		}
	}
}

export async function bulkEditIdeas(
	ctx: OwnerContext,
	ids: readonly string[],
	op: BulkOp,
): Promise<BulkOutcome> {
	const out: BulkOutcome = {
		changed: [],
		unchanged: [],
		skipped: [],
		failed: [],
	};
	for (const id of new Set(ids)) {
		try {
			const idea = await readIdea(ctx.root, id);
			if (!idea || idea.sha256 === null || idea.error) {
				out.failed.push({ id, error: idea?.error ?? "No such idea" });
				continue;
			}
			if (op.kind === "delete") {
				await deleteIdea(ctx, { id, expectedSha256: idea.sha256 });
				out.changed.push(id);
				continue;
			}
			const meta = idea.meta as Record<string, unknown>;
			const patch = patchFor(op, {
				status: typeof meta.status === "string" ? meta.status : "new",
				tags: Array.isArray(meta.tags)
					? meta.tags.filter((tag): tag is string => typeof tag === "string")
					: [],
			});
			if (patch === null) {
				out.unchanged.push(id);
				continue;
			}
			if ("skip" in patch) {
				out.skipped.push({ id, reason: patch.skip });
				continue;
			}
			await updateIdea(ctx, { id, patch, expectedSha256: idea.sha256 });
			out.changed.push(id);
		} catch (error) {
			if (!(error instanceof OwnerError)) throw error;
			out.failed.push({ id, error: error.message });
		}
	}
	return out;
}
