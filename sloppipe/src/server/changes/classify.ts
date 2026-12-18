import { type ContentKind, locate } from "../content/layout";

// Pure: who made a content commit, what kind of thing a changed path is, and
// the labels the change feed and page history show. No git, no fs.
//
// Who made a commit. The only authorship signal git itself gives is the
// author name and email, and the host-side committer commits as the repo's
// own identity, the same one agents use in the shared checkout. So the
// identity cannot tell them apart. What does: the committer
// (deploy/sloppipe-committer) ends an owner commit with the trailer
// `SlopPipe-Saved: owner`, and nothing else writes it. Only that trailer, in
// the message's last paragraph, makes a commit the owner's. The body text
// "Saved from SlopPipe." is for people and is not trusted on its own any more
// (an agent's message could start with it, review B11), except on commits
// older than OWNER_TRAILER_SINCE: the committer wrote no trailer before then.
// The boundary is a commit date (committer date, %cI): the change landed and
// was deployed before it. Commits without a date (callers that do not pass
// one) get no legacy credit.
//
// The committer commits the paths an owner save named in its request with
// the trailer, and any other dirty content path in a separate commit whose
// body starts "Changed in the checkout, not saved from SlopPipe." (no
// trailer: shown as agent).

export const OWNER_TRAILER = "SlopPipe-Saved: owner";
/** The pre-trailer body marker, trusted only before OWNER_TRAILER_SINCE. */
export const OWNER_MARKER = "Saved from SlopPipe.";
/** Commits dated from here on are the owner's only with OWNER_TRAILER. */
export const OWNER_TRAILER_SINCE = "2026-12-19T00:00:00Z";
const TRAILER_SINCE_MS = Date.parse(OWNER_TRAILER_SINCE);

export type ActorKind = "owner" | "agent";

export interface Actor {
	kind: ActorKind;
	/** `agent:<name>` label when the commit message names one, else null. */
	name: string | null;
}

/** The message's last paragraph holds the committer's trailer line. */
export function hasOwnerTrailer(body: string): boolean {
	const paragraphs = body
		.replace(/\r\n/g, "\n")
		.split(/\n[ \t]*\n/)
		.map((paragraph) => paragraph.trim())
		.filter(Boolean);
	const last = paragraphs.at(-1);
	if (!last) return false;
	return last.split("\n").some((line) => line.trim() === OWNER_TRAILER);
}

function legacyOwner(body: string, committedAt: string | undefined): boolean {
	if (!committedAt) return false;
	const at = Date.parse(committedAt);
	if (!Number.isFinite(at) || at >= TRAILER_SINCE_MS) return false;
	const firstBodyLine = body.split("\n").find((line) => line.trim() !== "");
	return firstBodyLine?.trim() === OWNER_MARKER;
}

export function classifyCommit(input: {
	subject: string;
	body: string;
	/** Committer date (ISO 8601); needed for the pre-trailer marker. */
	committedAt?: string | undefined;
}): Actor {
	if (hasOwnerTrailer(input.body) || legacyOwner(input.body, input.committedAt))
		return { kind: "owner", name: null };
	const named =
		/\bagent:([A-Za-z0-9](?:[A-Za-z0-9._-]{0,58}[A-Za-z0-9])?)/.exec(
			`${input.subject}\n${input.body}`,
		);
	return { kind: "agent", name: named ? `agent:${named[1]}` : null };
}

/** The filter groups of the change feed. */
export type FeedKind =
	| "page"
	| "goals"
	| "moodboard"
	| "settings"
	| "idea"
	| "proposal"
	| "note"
	| "other";

export const FEED_KINDS: readonly { value: FeedKind; label: string }[] = [
	{ value: "page", label: "Pages" },
	{ value: "goals", label: "Goals" },
	{ value: "moodboard", label: "Mood board" },
	{ value: "idea", label: "Ideas" },
	{ value: "settings", label: "Settings" },
	{ value: "proposal", label: "Proposals" },
	{ value: "note", label: "Notes" },
];

export function feedKind(kind: ContentKind): FeedKind {
	switch (kind) {
		case "page":
		case "goals":
		case "settings":
		case "note":
			return kind;
		case "moodboard":
		case "reference":
			return "moodboard";
		case "idea":
		case "attachment":
			return "idea";
		case "proposal":
		case "decisions":
			return "proposal";
		default:
			return "other";
	}
}

export type ChangeStatus = "added" | "modified" | "deleted";

export function changeStatus(code: string): ChangeStatus {
	const letter = code.slice(0, 1);
	return letter === "A" ? "added" : letter === "D" ? "deleted" : "modified";
}

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

export interface PathInfo {
	path: string;
	kind: ContentKind;
	feedKind: FeedKind;
	/** Game slug, or null for the inbox, templates and the content README. */
	slug: string | null;
	/** Document id the owner can revert to a past revision (page, goals, moodboard, settings). */
	docId: string | null;
	/** Reference files and idea attachments: shown as added/removed, never diffed. */
	binary: boolean;
	image: boolean;
	/** Bookkeeping the owner tools write alongside a save (baseline, decision log). */
	minor: boolean;
	label: string;
}

export function describePath(path: string): PathInfo {
	const where = locate(path);
	const file = path.split("/").pop() ?? path;
	const binary = where.kind === "attachment" || where.kind === "reference";
	let docId: string | null = null;
	let label: string;
	switch (where.kind) {
		case "page":
			docId = where.id;
			label = `page ${where.id ?? ""}`;
			break;
		case "goals":
			docId = "goals";
			label = "goals and milestones";
			break;
		case "moodboard":
			docId = "moodboard";
			label = "mood board";
			break;
		case "settings":
			docId = "settings";
			label = "settings";
			break;
		case "reference":
			label = `reference ${file}`;
			break;
		case "attachment":
			label = `attachment ${file}`;
			break;
		case "idea":
			label = `idea ${where.id}`;
			break;
		case "proposal":
			label = `proposal ${where.id}`;
			break;
		case "note":
			label = `note ${where.id}`;
			break;
		case "template":
			label = `template ${where.id}`;
			break;
		case "baseline":
			label = "owner baseline";
			break;
		case "decisions":
			label = "decision log";
			break;
		case "readme":
			label = "content README";
			break;
		default:
			label = path;
	}
	return {
		path,
		kind: where.kind,
		feedKind: feedKind(where.kind),
		slug: where.slug,
		docId,
		binary,
		image: binary && IMAGE.test(file),
		minor: where.kind === "baseline" || where.kind === "decisions",
		label,
	};
}
