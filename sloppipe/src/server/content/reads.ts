import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Json } from "#/lib/json";
import {
	docPath,
	entryHashes,
	entryPath,
	isDocId,
	readContentText,
} from "./docs";
import { FEEDBACK_ID, IDEA_ID, PROPOSAL_ID } from "./layout";
import { parseDocument } from "./pyjson";
import { sha256Hex } from "./write";

// Read-only views of content files that several areas show (lists, counts,
// the overview). Plain JSON results, safe to return from server functions.
// Each never throws on bad content: what cannot be read is reported.

export interface TextDoc {
	path: string;
	text: string;
	sha256: string;
}

/** A document's file as text, or null when missing; `error` when present but not content text. */
export async function readDoc(
	root: string,
	slug: string,
	docId: string,
): Promise<
	(TextDoc & { error: null }) | { path: string; error: string } | null
> {
	const path = docPath(slug, docId);
	const read = await readContentText(root, path);
	if ("missing" in read) return null;
	if ("error" in read) return { path, error: read.error };
	return { path, text: read.text, sha256: sha256Hex(read.bytes), error: null };
}

function parseJson<T>(text: string): T | null {
	try {
		return JSON.parse(text) as T;
	} catch {
		return null;
	}
}

export interface Goal {
	id: string;
	title: string;
	status: string;
	detail?: string;
}

export interface Milestone {
	id: string;
	title: string;
	status: string;
	detail?: string;
	goals?: string[];
	items?: string[];
	gate?: string | null;
	/** Repo paths, or recorded kit results `{path, kind: "result", sha256, ok, scenarios, ...}`. */
	evidence?: Json[];
	due?: string | null;
	done?: string | null;
	accepted?: { by: string; at: string; evidence: string } | null;
}

export async function readGoals(root: string, slug: string) {
	const doc = await readDoc(root, slug, "goals");
	if (!doc)
		return {
			path: docPath(slug, "goals"),
			sha256: null,
			goals: [],
			milestones: [],
			error: null,
		};
	if (doc.error !== null)
		return {
			path: doc.path,
			sha256: null,
			goals: [],
			milestones: [],
			error: doc.error,
		};
	const data = parseJson<{ goals?: Goal[]; milestones?: Milestone[] }>(
		doc.text,
	);
	return {
		path: doc.path,
		sha256: doc.sha256,
		goals: Array.isArray(data?.goals) ? data.goals : [],
		milestones: Array.isArray(data?.milestones) ? data.milestones : [],
		error: data ? null : "goals.json is not valid JSON",
	};
}

export interface Reference {
	id: string;
	kind: "file" | "link";
	title: string;
	note: string;
	take: string;
	source: string;
	added: string;
	file?: string;
	sha256?: string;
	bytes?: number;
	media_type?: string;
	url?: string;
	tags?: string[];
}

export async function readBoard(root: string, slug: string) {
	const doc = await readDoc(root, slug, "moodboard");
	const filesDir = `${entryPath(slug)}/moodboard/files`;
	let files: string[] = [];
	try {
		files = (await readdir(join(root, filesDir), { withFileTypes: true }))
			.filter((entry) => entry.isFile())
			.map((entry) => `${filesDir}/${entry.name}`)
			.sort();
	} catch {
		files = [];
	}
	if (!doc || doc.error !== null)
		return {
			path: docPath(slug, "moodboard"),
			sha256: null,
			references: [] as Reference[],
			unlisted: files,
			error: doc?.error ?? null,
		};
	const data = parseJson<{ references?: Reference[] }>(doc.text);
	const references = Array.isArray(data?.references) ? data.references : [];
	const listed = new Set(references.map((ref) => ref.file));
	return {
		path: doc.path,
		sha256: doc.sha256,
		references,
		unlisted: files.filter((file) => !listed.has(file)),
		error: data ? null : "board.json is not valid JSON",
	};
}

export interface ProposalSummary {
	id: string;
	path: string;
	target: string;
	base: string | null;
	author: string;
	summary: string;
	created: string;
	/** The target changed since the proposal was written. */
	stale: boolean;
	error: string | null;
}

/** Ids an agent withdrew (`decision: "withdrawn"` in decisions.jsonl); their files stay on disk. */
export async function withdrawnProposalIds(
	root: string,
	slug: string,
): Promise<Set<string>> {
	const text = await readFile(
		join(root, entryPath(slug), "proposals/decisions.jsonl"),
		"utf8",
	).catch(() => "");
	const ids = new Set<string>();
	for (const line of text.split("\n")) {
		try {
			const row = line.trim() ? (JSON.parse(line) as unknown) : null;
			if (
				row &&
				typeof row === "object" &&
				(row as { decision?: unknown }).decision === "withdrawn" &&
				typeof (row as { id?: unknown }).id === "string"
			)
				ids.add((row as { id: string }).id);
		} catch {
			// not JSON: ./gametime validate reports it
		}
	}
	return ids;
}

/** Pending proposals (withdrawn ones only with `includeWithdrawn`). */
export async function listProposals(
	root: string,
	slug: string,
	options: { includeWithdrawn?: boolean } = {},
): Promise<ProposalSummary[]> {
	const dir = `${entryPath(slug)}/proposals`;
	let names: string[] = [];
	try {
		names = (await readdir(join(root, dir))).sort();
	} catch {
		return [];
	}
	const hashes = await entryHashes(root, slug);
	const withdrawn = options.includeWithdrawn
		? new Set<string>()
		: await withdrawnProposalIds(root, slug);
	const out: ProposalSummary[] = [];
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : "";
		if (!PROPOSAL_ID.test(id) || withdrawn.has(id)) continue;
		const path = `${dir}/${name}`;
		const read = await readContentText(root, path);
		const parsed = "text" in read ? parseDocument(read.text) : null;
		const meta = parsed?.ok ? parsed.meta : new Map<string, unknown>();
		const target = String(meta.get("target") ?? "");
		const base = (meta.get("base") as string | null | undefined) ?? null;
		out.push({
			id,
			path,
			target,
			base,
			author: String(meta.get("author") ?? ""),
			summary: String(meta.get("summary") ?? ""),
			created: String(meta.get("created") ?? ""),
			stale: isDocId(target) ? base !== (hashes.get(target) ?? null) : false,
			error: parsed?.ok
				? isDocId(target) && target !== "settings"
					? null
					: "invalid target"
				: "error" in read
					? read.error
					: parsed && !parsed.ok
						? parsed.error
						: "unreadable",
		});
	}
	return out;
}

export interface NoteSummary {
	path: string;
	title: string;
	author: string | null;
	created: string | null;
	page: string | null;
}

export async function listNotes(
	root: string,
	slug: string,
): Promise<NoteSummary[]> {
	const base = `${entryPath(slug)}/notes`;
	const out: NoteSummary[] = [];
	const walk = async (rel: string, depth: number) => {
		if (depth > 8) return;
		let entries: import("node:fs").Dirent[] = [];
		try {
			entries = await readdir(join(root, rel), { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const child = `${rel}/${entry.name}`;
			if (entry.isDirectory()) await walk(child, depth + 1);
			else if (entry.isFile() && entry.name.endsWith(".md")) {
				const read = await readContentText(root, child);
				const parsed = "text" in read ? parseDocument(read.text) : null;
				const meta = parsed?.ok ? parsed.meta : new Map<string, unknown>();
				const str = (key: string) => {
					const value = meta.get(key);
					return typeof value === "string" ? value : null;
				};
				out.push({
					path: child,
					title: str("title") ?? entry.name.slice(0, -3),
					author: str("author"),
					created: str("created"),
					page: str("page"),
				});
			}
		}
	};
	await walk(base, 0);
	return out.sort((a, b) => (a.path < b.path ? 1 : -1));
}

export interface IdeaSummary {
	id: string;
	path: string;
	title: string;
	status: string;
	created: string;
	author: string;
	tags: string[];
	attachments: number;
	links: number;
	concept: string | null;
	error: string | null;
}

export async function readIdea(root: string, id: string) {
	if (!IDEA_ID.test(id)) return null;
	const path = `content/inbox/${id}.md`;
	const read = await readContentText(root, path);
	if ("missing" in read) return null;
	if ("error" in read)
		return {
			id,
			path,
			error: read.error,
			meta: {} as Record<string, Json>,
			body: "",
			text: "",
			sha256: null,
		};
	const parsed = parseDocument(read.text);
	return {
		id,
		path,
		error: parsed.ok ? null : parsed.error,
		meta: (parsed.ok ? Object.fromEntries(parsed.meta) : {}) as Record<
			string,
			Json
		>,
		body: parsed.ok ? parsed.body : read.text,
		text: read.text,
		sha256: sha256Hex(read.bytes),
	};
}

export async function listIdeas(root: string): Promise<IdeaSummary[]> {
	let names: string[] = [];
	try {
		names = await readdir(join(root, "content/inbox"));
	} catch {
		return [];
	}
	const out: IdeaSummary[] = [];
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : "";
		if (!IDEA_ID.test(id)) continue;
		const idea = await readIdea(root, id);
		if (!idea) continue;
		const meta = idea.meta as Record<string, unknown>;
		const list = (key: string) =>
			Array.isArray(meta[key]) ? (meta[key] as unknown[]) : [];
		out.push({
			id,
			path: idea.path,
			title: typeof meta.title === "string" ? meta.title : id,
			status: typeof meta.status === "string" ? meta.status : "new",
			created: typeof meta.created === "string" ? meta.created : "",
			author: typeof meta.author === "string" ? meta.author : "",
			tags: list("tags").filter(
				(tag): tag is string => typeof tag === "string",
			),
			attachments: list("attachments").length,
			links: list("links").length,
			concept: typeof meta.concept === "string" ? meta.concept : null,
			error: idea.error,
		});
	}
	return out.sort((a, b) =>
		a.created < b.created
			? 1
			: a.created > b.created
				? -1
				: a.id < b.id
					? 1
					: -1,
	);
}

export interface FeedbackAttachment {
	file: string;
	sha256: string;
	bytes: number;
	media_type: string;
}

export interface FeedbackEntry {
	id: string;
	path: string;
	sha256: string;
	who: string;
	source: string;
	created: string;
	status: string;
	rating: number | null;
	tags: string[];
	build: string | null;
	target: string | null;
	link: string | null;
	milestone: string | null;
	item: string | null;
	resolution: string | null;
	resolvedBy: string | null;
	resolved: string | null;
	attachments: FeedbackAttachment[];
	/** Plain text as given (render it as text, never as HTML). */
	text: string;
	error: string | null;
}

function feedbackFrom(
	id: string,
	path: string,
	text: string,
	sha256: string,
): FeedbackEntry {
	const parsed = parseDocument(text);
	const meta = parsed.ok ? parsed.meta : new Map<string, unknown>();
	const str = (key: string) => {
		const value = meta.get(key);
		return typeof value === "string" ? value : null;
	};
	const rating = meta.get("rating");
	const tags = meta.get("tags");
	const attachments = meta.get("attachments");
	return {
		id,
		path,
		sha256,
		who: str("who") ?? "",
		source: str("source") ?? "",
		created: str("created") ?? "",
		status: str("status") ?? "open",
		rating: typeof rating === "number" ? rating : null,
		tags: Array.isArray(tags)
			? tags.filter((tag): tag is string => typeof tag === "string")
			: [],
		build: str("build"),
		target: str("target"),
		link: str("link"),
		milestone: str("milestone"),
		item: str("item"),
		resolution: str("resolution"),
		resolvedBy: str("resolved_by"),
		resolved: str("resolved"),
		attachments: Array.isArray(attachments)
			? (attachments.filter(
					(a) => a && typeof a === "object" && typeof a.file === "string",
				) as FeedbackAttachment[])
			: [],
		text: parsed.ok ? parsed.body.replace(/\n+$/, "") : text,
		error: parsed.ok ? null : parsed.error,
	};
}

/** One feedback entry (CONTENT.md section 9b), or null when missing. */
export async function readFeedback(
	root: string,
	slug: string,
	id: string,
): Promise<FeedbackEntry | null> {
	if (!FEEDBACK_ID.test(id)) return null;
	const path = `${entryPath(slug)}/feedback/${id}.md`;
	const read = await readContentText(root, path);
	if (!("text" in read)) return null;
	return feedbackFrom(id, path, read.text, sha256Hex(read.bytes));
}

/** Every feedback entry of a game, newest first. */
export async function listFeedback(
	root: string,
	slug: string,
): Promise<FeedbackEntry[]> {
	let names: string[] = [];
	try {
		names = await readdir(join(root, entryPath(slug), "feedback"));
	} catch {
		return [];
	}
	const out: FeedbackEntry[] = [];
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : "";
		if (!FEEDBACK_ID.test(id)) continue;
		const entry = await readFeedback(root, slug, id);
		if (entry) out.push(entry);
	}
	return out.sort((a, b) =>
		a.created < b.created
			? 1
			: a.created > b.created
				? -1
				: a.id < b.id
					? 1
					: -1,
	);
}

/** Feedback counts per status; `open` counts open and triaged (what still needs work). */
export function feedbackCounts(entries: readonly FeedbackEntry[]) {
	const by: Record<string, number> = {
		open: 0,
		triaged: 0,
		addressed: 0,
		closed: 0,
		dismissed: 0,
	};
	for (const entry of entries) by[entry.status] = (by[entry.status] ?? 0) + 1;
	return {
		byStatus: by,
		open: (by.open ?? 0) + (by.triaged ?? 0),
		total: entries.length,
	};
}
