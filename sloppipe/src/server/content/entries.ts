import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type GameSummary, listGames } from "./builds";
import { SLUG } from "./layout";

// SlopPipe entries (content/games/<slug>/settings.json) joined with kit games
// (games/<slug>/). Stage is derived, never stored (CONTENT.md section 5).

export type AgentMode = "open" | "guided" | "strict";

export interface EntrySettings {
	slug: string;
	title: string;
	mode: AgentMode | null;
	locks: string[];
	summary: string | null;
	protected: boolean;
}

export interface Entry {
	slug: string;
	/** `content/games/<slug>` when a SlopPipe entry exists. */
	entry: string | null;
	stage: "concept" | "game";
	settings: EntrySettings | null;
	kitGame: GameSummary | null;
	error: string | null;
}

async function readSettings(
	root: string,
	slug: string,
): Promise<EntrySettings | { error: string }> {
	try {
		const raw = JSON.parse(
			await readFile(
				join(root, "content/games", slug, "settings.json"),
				"utf8",
			),
		) as Record<string, unknown>;
		const mode = raw.mode;
		return {
			slug,
			title: typeof raw.title === "string" && raw.title ? raw.title : slug,
			mode:
				mode === "open" || mode === "guided" || mode === "strict" ? mode : null,
			locks: Array.isArray(raw.locks)
				? raw.locks.filter((v): v is string => typeof v === "string")
				: [],
			summary: typeof raw.summary === "string" ? raw.summary : null,
			protected: raw.protected === true,
		};
	} catch (error) {
		return {
			error:
				error instanceof Error ? error.message : "unreadable settings.json",
		};
	}
}

export async function listEntries(root: string): Promise<Entry[]> {
	let slugs: string[] = [];
	try {
		slugs = (
			await readdir(join(root, "content/games"), { withFileTypes: true })
		)
			.filter((d) => d.isDirectory() && SLUG.test(d.name))
			.map((d) => d.name);
	} catch {
		slugs = [];
	}
	const games = await listGames(root);
	const bySlug = new Map(games.map((game) => [game.slug, game]));
	const all = [...new Set([...slugs, ...games.map((g) => g.slug)])].sort();
	const entries: Entry[] = [];
	for (const slug of all) {
		const hasEntry = slugs.includes(slug);
		const settings = hasEntry ? await readSettings(root, slug) : null;
		const kitGame = bySlug.get(slug) ?? null;
		entries.push({
			slug,
			entry: hasEntry ? `content/games/${slug}` : null,
			stage: kitGame ? "game" : "concept",
			settings: settings && !("error" in settings) ? settings : null,
			kitGame,
			error: settings && "error" in settings ? settings.error : null,
		});
	}
	return entries;
}
