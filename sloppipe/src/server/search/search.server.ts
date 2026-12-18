import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import * as schema from "#/db/schema";
import type { Db } from "../content/index-store";
import {
	HIT_START,
	HIT_STOP,
	type HitTarget,
	hitTarget,
	prefixQuery,
	SEARCH_KINDS,
	type SearchKind,
	type SnippetPart,
	searchWords,
	snippetParts,
} from "./search";

// Global search over the rebuildable content index (ideas, pages, notes,
// proposals, goals and mood boards of every game). Read-only.

export interface SearchHit {
	path: string;
	kind: SearchKind;
	title: string;
	slug: string | null;
	target: HitTarget;
	snippet: SnippetPart[];
	modifiedAt: string;
}

const LIMIT = 60;
const HEADLINE = `StartSel=${HIT_START},StopSel=${HIT_STOP},MaxFragments=2,MaxWords=14,MinWords=5,FragmentDelimiter= … `;

export async function searchIndex(
	db: Db,
	input: { q?: string | undefined; kind?: SearchKind | undefined },
): Promise<{ hits: SearchHit[]; more: boolean }> {
	const words = searchWords(input.q ?? "");
	if (!words.length) return { hits: [], more: false };
	const t = schema.contentIndex;
	const query = sql`to_tsquery('simple', ${prefixQuery(words)})`;
	const kinds = (input.kind ? [input.kind] : [...SEARCH_KINDS]).filter(
		(kind) => kind !== "game",
	);
	const inTitle = sql`to_tsvector('simple', ${t.title}) @@ ${query}`;
	// Documents match on title and body; a game matches on its title only
	// (the rest of settings.json is the owner's settings, not text to find).
	const documents = kinds.length
		? and(inArray(t.kind, kinds), sql`${t.search} @@ ${query}`)
		: undefined;
	const games =
		!input.kind || input.kind === "game"
			? and(eq(t.kind, "settings"), inTitle)
			: undefined;
	const rows = await db
		.select({
			path: t.path,
			kind: t.kind,
			title: t.title,
			modifiedAt: t.modifiedAt,
			headline: sql<string>`ts_headline('simple', left(${t.body}, 20000), ${query}, ${HEADLINE})`,
		})
		.from(t)
		.where(or(documents, games))
		.orderBy(
			desc(inTitle),
			desc(sql`ts_rank(${t.search}, ${query})`),
			desc(t.modifiedAt),
			t.path,
		)
		.limit(LIMIT + 1);
	const hits: SearchHit[] = [];
	for (const row of rows.slice(0, LIMIT)) {
		const target = hitTarget(row.path);
		if (!target) continue;
		hits.push({
			path: row.path,
			kind: target.to === "game" ? "game" : (row.kind as SearchKind),
			title: row.title,
			slug: "slug" in target ? target.slug : null,
			target,
			snippet:
				target.to === "game"
					? []
					: snippetParts(row.headline ?? "", row.path.endsWith(".json")),
			modifiedAt: row.modifiedAt.toISOString(),
		});
	}
	return { hits, more: rows.length > LIMIT };
}

/** The search screen: hits, or `available: false` when the index cannot be read. */
export async function searchView(input: {
	q?: string | undefined;
	kind?: SearchKind | undefined;
}) {
	const q = (input.q ?? "").trim();
	try {
		const [{ db }, { syncIndex }, { contentRoot }] = await Promise.all([
			import("#/db"),
			import("../content/index-sync"),
			import("../content/root"),
		]);
		// Agents and git change files without telling the app: catch up first.
		if (q) await syncIndex(db, contentRoot()).catch(() => null);
		return { q, available: true as const, ...(await searchIndex(db, input)) };
	} catch {
		return { q, available: false as const, hits: [], more: false };
	}
}
