import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { IDEA_ID } from "../content/layout";
import {
	type AgentMode,
	createIdea,
	deleteIdea,
	type IdeaPatch,
	promoteIdea,
	type StartInput,
	updateIdea,
} from "../content/owner";
import { liveOwnerContext, runOwner } from "../content/owner-live.server";
import { readIdea } from "../content/reads";
import { contentRoot } from "../content/root";
import { assertStartable } from "../game-settings/game-settings.server";
import { type BulkOp, bulkEditIdeas } from "./bulk";
import {
	filterIdeas,
	type IdeaRow,
	parseAttachments,
	type StatusView,
	shapeIdea,
	suggestSlug,
	tagCounts,
} from "./shape";

// Area A: the idea inbox, read straight from content/inbox/ (not the index,
// so a new idea shows without a rebuild). Search asks the index store and
// also matches the text in memory, so an idea an agent just wrote is found.

async function loadRows(root: string): Promise<IdeaRow[]> {
	let names: string[] = [];
	try {
		names = await readdir(join(root, "content/inbox"));
	} catch {
		return [];
	}
	const rows: IdeaRow[] = [];
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : "";
		if (!IDEA_ID.test(id)) continue;
		const idea = await readIdea(root, id);
		if (idea) rows.push(shapeIdea(idea));
	}
	return rows;
}

async function indexedIds(q: string): Promise<Set<string> | null> {
	try {
		const [{ db }, { queryIndex }, { syncIndex }] = await Promise.all([
			import("#/db"),
			import("../content/index-store"),
			import("../content/index-sync"),
		]);
		// Ideas captured with the CLI are not indexed by the app: catch up first.
		await syncIndex(db, contentRoot()).catch(() => null);
		const hits = await queryIndex(db, {
			kind: "idea",
			prefix: "content/inbox/",
			q,
			limit: 1000,
		});
		return new Set(
			hits.map((hit) =>
				hit.path.replace(/^content\/inbox\//, "").replace(/\.md$/, ""),
			),
		);
	} catch {
		return null;
	}
}

export async function inboxView(
	input: { q?: string; tag?: string; show?: StatusView } = {},
) {
	const rows = await loadRows(contentRoot());
	const q = input.q?.trim() ?? "";
	const show = input.show ?? "active";
	const indexed = q ? await indexedIds(q) : null;
	const ideas = filterIdeas(rows, { q, tag: input.tag, show, indexed });
	return {
		ideas,
		tags: tagCounts(rows, show),
		totals: {
			all: rows.length,
			active: rows.filter((row) => row.idea.status !== "archived").length,
			archived: rows.filter((row) => row.idea.status === "archived").length,
		},
	};
}

export async function ideaView(id: string) {
	const root = contentRoot();
	const idea = await readIdea(root, id);
	if (!idea) return { found: false as const, id };
	const row = shapeIdea(idea);
	let taken = new Set<string>();
	try {
		taken = new Set(await readdir(join(root, "content/games")));
	} catch {
		taken = new Set();
	}
	return {
		found: true as const,
		...idea,
		idea: row.idea,
		attachments: parseAttachments(idea.meta),
		suggestedSlug: suggestSlug(row.idea.title, taken),
	};
}

export function addIdea(input: {
	text: string;
	title?: string | undefined;
	tags?: string[] | undefined;
	links?: string[] | undefined;
	deferCommit?: boolean | undefined;
}) {
	return runOwner((ctx) => createIdea(ctx, input));
}

export function editIdea(input: {
	id: string;
	patch: IdeaPatch;
	expectedSha256?: string | undefined;
	capture?: boolean | undefined;
}) {
	return runOwner((ctx) => updateIdea(ctx, input));
}

export function removeIdea(input: {
	id: string;
	expectedSha256?: string | undefined;
}) {
	return runOwner((ctx) => deleteIdea(ctx, input));
}

export function promote(input: {
	ideaId: string;
	slug: string;
	title?: string | undefined;
	mode?: AgentMode | undefined;
	start?: StartInput | undefined;
}) {
	return runOwner(async (ctx) => {
		if (input.start) await assertStartable(ctx.root, input.slug, input.start);
		return await promoteIdea(ctx, input);
	});
}

export function bulkEdit(input: { ids: string[]; op: BulkOp }) {
	return bulkEditIdeas(liveOwnerContext(), input.ids, input.op);
}
