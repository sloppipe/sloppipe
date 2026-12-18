// How a content path maps to a kind of thing (docs/sloppipe/CONTENT.md
// section 1). Pure. The CLI (`./gametime`) is the reference implementation:
// if they disagree, the CLI wins.

export type ContentKind =
	| "idea"
	| "attachment"
	| "template"
	| "settings"
	| "baseline"
	| "page"
	| "goals"
	| "moodboard"
	| "reference"
	| "proposal"
	| "decisions"
	| "note"
	| "feedback"
	| "feedback-file"
	| "readme"
	| "other";

export const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
export const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
export const IDEA_ID = /^\d{8}-[a-z0-9][a-z0-9-]{0,40}$/;
export const PROPOSAL_ID = /^\d{8}-\d{6}-[a-z0-9][a-z0-9-]{0,60}$/;
/** Playtest feedback entry id (CONTENT.md section 9b). */
export const FEEDBACK_ID = /^\d{8}-\d{6}-[a-z0-9][a-z0-9-]{0,40}$/;
export const RESERVED_IDS: ReadonlySet<string> = new Set([
	"settings",
	"goals",
	"moodboard",
	"notes",
	"proposals",
	"baseline",
	"pages",
	"files",
]);

export interface ContentLocation {
	kind: ContentKind;
	/** Game slug for paths under content/games/<slug>/. */
	slug: string | null;
	/** Page, idea, proposal, template or reference file id/name where it applies. */
	id: string | null;
}

/**
 * Dot-directories directly under content/ (the app's `.sloppipe-tmp/`, ...)
 * are not content: validate, the plan check, context packs and the index
 * ignore them (CONTENT.md section 1).
 */
export function isIgnoredContentPath(rel: string): boolean {
	const parts = rel.split("/");
	return (
		parts[0] === "content" && parts.length > 2 && !!parts[1]?.startsWith(".")
	);
}

export function locate(rel: string): ContentLocation {
	const parts = rel.split("/");
	const none = { slug: null, id: null };
	if (parts[0] !== "content") return { kind: "other", ...none };
	if (parts.length === 2 && parts[1] === "README.md")
		return { kind: "readme", ...none };
	if (parts[1] === "templates" && parts.length === 3 && rel.endsWith(".md"))
		return {
			kind: "template",
			slug: null,
			id: (parts[2] as string).slice(0, -3),
		};
	if (parts[1] === "inbox") {
		if (parts[2] === "files")
			return { kind: "attachment", slug: null, id: parts[3] ?? null };
		if (parts.length === 3 && rel.endsWith(".md"))
			return {
				kind: "idea",
				slug: null,
				id: (parts[2] as string).slice(0, -3),
			};
		return { kind: "other", ...none };
	}
	if (parts[1] === "games" && parts.length >= 4) {
		const slug = parts[2] as string;
		const rest = parts.slice(3);
		const at = (kind: ContentKind, id: string | null = null) => ({
			kind,
			slug,
			id,
		});
		if (rest.length === 1) {
			if (rest[0] === "settings.json") return at("settings");
			if (rest[0] === "baseline.json") return at("baseline");
			if (rest[0] === "goals.json") return at("goals");
		}
		if (rest[0] === "pages" && rest.length === 2 && rest[1]?.endsWith(".md"))
			return at("page", (rest[1] as string).slice(0, -3));
		if (rest[0] === "moodboard") {
			if (rest.length === 2 && rest[1] === "board.json") return at("moodboard");
			if (rest[1] === "files" && rest.length === 3)
				return at("reference", rest[2] ?? null);
		}
		if (rest[0] === "proposals" && rest.length === 2) {
			if (rest[1] === "decisions.jsonl") return at("decisions");
			if (rest[1]?.endsWith(".md"))
				return at("proposal", (rest[1] as string).slice(0, -3));
		}
		if (rest[0] === "notes" && rel.endsWith(".md"))
			return at("note", rest.slice(1).join("/"));
		if (rest[0] === "feedback") {
			if (rest.length === 2 && rest[1]?.endsWith(".md"))
				return at("feedback", (rest[1] as string).slice(0, -3));
			if (rest[1] === "files" && rest.length === 4)
				return at("feedback-file", rest[2] ?? null);
		}
	}
	return { kind: "other", ...none };
}

export function kindOf(rel: string): ContentKind {
	return locate(rel).kind;
}

/** Fallback title: the file name without extension, dashes as spaces. */
export function titleFromPath(rel: string): string {
	const base = rel.split("/").pop() ?? rel;
	return (
		base
			.replace(/\.[^.]+$/, "")
			.replace(/[-_]+/g, " ")
			.trim() || base
	);
}

/** CONTENT.md section 2 slugify. */
export function slugify(text: string, limit: number): string {
	const trim = (value: string) => value.replace(/^-+|-+$/g, "");
	const slug = trim(
		trim(text.toLowerCase().replace(/[^a-z0-9]+/g, "-")).slice(0, limit),
	);
	return slug || "untitled";
}
