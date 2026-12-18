// Pure parts of the global search (all plans, every game): query words, the
// kinds it covers, where a hit opens, and the snippet with its matches.
import { locate } from "../content/layout";

/** What a search covers: games by title, and the documents a person reads and writes. */
export const SEARCH_KINDS = [
	"game",
	"idea",
	"page",
	"note",
	"proposal",
	"goals",
	"moodboard",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const KIND_LABEL: Record<SearchKind, string> = {
	game: "Game",
	idea: "Idea",
	page: "Page",
	note: "Note",
	proposal: "Proposal",
	goals: "Goals",
	moodboard: "Mood board",
};

const MAX_WORDS = 8;
const MAX_WORD = 40;

/** Lowercase words of letters and digits; everything else separates them. */
export function searchWords(q: string): string[] {
	const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
	return [...new Set(words.map((word) => word.slice(0, MAX_WORD)))].slice(
		0,
		MAX_WORDS,
	);
}

/**
 * A tsquery where every word must match as a prefix ("cra" finds "crab").
 * Built only from searchWords, so it holds no tsquery syntax of the user's.
 */
export function prefixQuery(words: readonly string[]): string {
	return words.map((word) => `${word}:*`).join(" & ");
}

export type HitTarget =
	| { to: "idea"; id: string }
	| { to: "page"; slug: string; pageId: string }
	| { to: "proposal"; slug: string; proposalId: string }
	| { to: "game" | "notes" | "goals" | "moodboard"; slug: string };

/** Where a hit opens, or null for a path the search does not show. */
export function hitTarget(path: string): HitTarget | null {
	const at = locate(path);
	if (at.kind === "idea" && at.id) return { to: "idea", id: at.id };
	if (!at.slug) return null;
	if (at.kind === "page" && at.id)
		return { to: "page", slug: at.slug, pageId: at.id };
	if (at.kind === "proposal" && at.id)
		return { to: "proposal", slug: at.slug, proposalId: at.id };
	// A game is found by its title, which the index reads from settings.json.
	if (at.kind === "settings") return { to: "game", slug: at.slug };
	if (at.kind === "note") return { to: "notes", slug: at.slug };
	if (at.kind === "goals") return { to: "goals", slug: at.slug };
	if (at.kind === "moodboard") return { to: "moodboard", slug: at.slug };
	return null;
}

/** Marks ts_headline puts around a match: control characters no document holds. */
export const HIT_START = "\u0001";
export const HIT_STOP = "\u0002";

export interface SnippetPart {
	text: string;
	hit: boolean;
}

/**
 * A headline as plain text parts (rendered as text, never as HTML). JSON
 * documents lose their punctuation so a goal reads as words.
 */
export function snippetParts(headline: string, json: boolean): SnippetPart[] {
	const parts: SnippetPart[] = [];
	const clean = (text: string) =>
		(json
			? text.replace(/["{}[\],]+/g, " ")
			: text.replace(/^\s*>+/gm, " ").replace(/[#*_`|]+/g, " ")
		)
			.replace(/<!--|-->/g, " ")
			.replace(/\s+/g, " ");
	for (const piece of headline.split(HIT_START)) {
		const stop = piece.indexOf(HIT_STOP);
		if (stop < 0) {
			if (piece) parts.push({ text: clean(piece), hit: false });
			continue;
		}
		parts.push({ text: clean(piece.slice(0, stop)), hit: true });
		const rest = piece.slice(stop + 1);
		if (rest) parts.push({ text: clean(rest), hit: false });
	}
	return parts.filter((part) => part.text !== "");
}
