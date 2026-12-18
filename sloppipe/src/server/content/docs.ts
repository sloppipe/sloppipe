import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PAGE_ID, RESERVED_IDS, SLUG } from "./layout";
import { dumpContentJson, isoSeconds, parseDocument } from "./pyjson";
import { sha256Hex } from "./write";

// Game documents and the owner baseline, mirroring the reference CLI
// (`scan_entry`, `doc_file`, `write_baseline` in ./gametime). The baseline
// rules are CONTENT.md section 8; owner.ts decides which documents each owner
// write records, this module computes the resulting baseline.json bytes.

export const RESERVED_DOCS = {
	settings: "settings.json",
	goals: "goals.json",
	moodboard: "moodboard/board.json",
} as const;

export type ReservedDoc = keyof typeof RESERVED_DOCS;

export const TEMPLATE_IDS = [
	"pitch",
	"pillars",
	"mechanics",
	"story",
	"levels",
	"art-direction",
	"audio-direction",
	"free",
] as const;

/** Optional production pages (CONTENT.md section 6): offered when adding a page, never "missing". */
export const EXTRA_TEMPLATE_IDS = [
	"tech",
	"scope",
	"risks",
	"ux",
	"playtest-plan",
	"release",
	"devlog",
	"postmortem",
] as const;

/** Every template file that must exist, in the order the CLI lists them. */
export const ALL_TEMPLATE_IDS = [
	...TEMPLATE_IDS.filter((id) => id !== "free"),
	...EXTRA_TEMPLATE_IDS,
	"free",
] as const;

export function isPageId(value: unknown): value is string {
	return (
		typeof value === "string" && PAGE_ID.test(value) && !RESERVED_IDS.has(value)
	);
}

export function isDocId(value: unknown): value is string {
	return (
		typeof value === "string" && (value in RESERVED_DOCS || isPageId(value))
	);
}

export function isSlug(value: unknown): value is string {
	return typeof value === "string" && SLUG.test(value);
}

export function entryPath(slug: string): string {
	return `content/games/${slug}`;
}

/** Repo-relative file of a document (`doc_file`). */
export function docPath(slug: string, docId: string): string {
	const reserved = RESERVED_DOCS[docId as ReservedDoc];
	return `${entryPath(slug)}/${reserved ?? `pages/${docId}.md`}`;
}

export function baselinePath(slug: string): string {
	return `${entryPath(slug)}/baseline.json`;
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The CLI's `read_text`: UTF-8, no CR. Null when missing; error string otherwise. */
export async function readContentText(
	root: string,
	rel: string,
): Promise<
	{ text: string; bytes: Buffer } | { missing: true } | { error: string }
> {
	let bytes: Buffer;
	try {
		bytes = await readFile(join(root, rel));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT")
			return { missing: true };
		return { error: `unreadable: ${(error as Error).message}` };
	}
	let text: string;
	try {
		text = utf8.decode(bytes);
	} catch {
		return { error: "not UTF-8" };
	}
	if (text.includes("\r"))
		return { error: "has CR characters (use LF line endings)" };
	return { text, bytes };
}

async function rawSha(root: string, rel: string): Promise<string | null> {
	try {
		return sha256Hex(await readFile(join(root, rel)));
	} catch {
		return null;
	}
}

/**
 * Hashes of every document the CLI would hash (`scan_entry`'s `hashes`):
 * the reserved documents and `pages/<page-id>.md`, when readable as content text.
 */
export async function entryHashes(
	root: string,
	slug: string,
): Promise<Map<string, string>> {
	const hashes = new Map<string, string>();
	for (const docId of Object.keys(RESERVED_DOCS)) {
		const read = await readContentText(root, docPath(slug, docId));
		if ("text" in read) hashes.set(docId, sha256Hex(read.bytes));
	}
	let names: string[] = [];
	try {
		names = (await readdir(join(root, entryPath(slug), "pages"))).sort();
	} catch {
		names = [];
	}
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : null;
		if (!id || !isPageId(id)) continue;
		const rel = `${entryPath(slug)}/pages/${name}`;
		const info = await lstat(join(root, rel)).catch(() => null);
		if (!info?.isFile()) continue;
		const read = await readContentText(root, rel);
		if ("text" in read) hashes.set(id, sha256Hex(read.bytes));
	}
	return hashes;
}

export interface Baseline {
	/**
	 * When the owner last saved: the file's own `saved` field when an older
	 * writer put one there, else the file's modification time. baseline.json
	 * no longer stores it (a timestamp made every branch merge conflict).
	 */
	saved: string;
	docs: Map<string, string>;
}

const HEX = /^[0-9a-f]{64}$/;
const DATE =
	/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** The current baseline, or null when missing or not valid (the CLI treats both as "none"). */
export async function readBaseline(
	root: string,
	slug: string,
): Promise<Baseline | null> {
	const read = await readContentText(root, baselinePath(slug));
	if (!("text" in read)) return null;
	let data: unknown;
	try {
		data = JSON.parse(read.text);
	} catch {
		return null;
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) return null;
	const record = data as Record<string, unknown>;
	const docs = record.docs;
	if (
		record.contract !== 1 ||
		("saved" in record &&
			(typeof record.saved !== "string" || !DATE.test(record.saved))) ||
		!docs ||
		typeof docs !== "object" ||
		Array.isArray(docs) ||
		Object.keys(record).some(
			(key) => !["contract", "saved", "docs"].includes(key),
		)
	)
		return null;
	const map = new Map<string, string>();
	for (const [key, value] of Object.entries(docs as Record<string, unknown>)) {
		if (!isDocId(key) || typeof value !== "string" || !HEX.test(value))
			return null;
		map.set(key, value);
	}
	const saved =
		typeof record.saved === "string"
			? record.saved
			: isoSeconds(
					(await lstat(join(root, baselinePath(slug))).catch(() => null))
						?.mtime ?? new Date(0),
				);
	return { saved, docs: map };
}

/** Which documents an owner write records: a list, or every document. */
export type BaselineDocs = readonly string[] | "all";

/**
 * The `docs` map of baseline.json after an owner save (`write_baseline`):
 * with no valid baseline yet (`existing` null), every document is recorded
 * whatever `docs` says; a listed document missing on disk loses its key.
 * `overlay` stands in for files the action writes (id -> sha256 of the new
 * bytes, null when deleted), so the outcome can be checked before any write.
 */
export async function baselineDocsAfter(
	root: string,
	slug: string,
	docs: BaselineDocs,
	existing: Baseline | null,
	overlay: ReadonlyMap<string, string | null> = new Map(),
): Promise<Map<string, string>> {
	const hashes = await entryHashes(root, slug);
	const base = new Map(existing?.docs ?? []);
	const list =
		existing && docs !== "all"
			? [...docs]
			: [
					...new Set([...hashes.keys(), ...base.keys(), ...overlay.keys()]),
				].sort();
	for (const docId of list) {
		const hash = overlay.has(docId)
			? (overlay.get(docId) ?? null)
			: (hashes.get(docId) ?? (await rawSha(root, docPath(slug, docId))));
		if (hash) base.set(docId, hash);
		else base.delete(docId);
	}
	return new Map(
		[...base.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
	);
}

/** baseline.json bytes for a `docs` map (keys already sorted); no timestamp, like `owner save`. */
export function renderBaseline(docs: Map<string, string>): string {
	return dumpContentJson(
		new Map<string, unknown>([
			["contract", 1],
			["docs", docs],
		]),
	);
}

/**
 * The bytes of baseline.json after an owner save, from the files on disk.
 * Only `owner.ts` writes baseline.json (its guard decides what may be recorded).
 */
export async function computeBaseline(
	root: string,
	slug: string,
	docs: BaselineDocs,
): Promise<string> {
	return renderBaseline(
		await baselineDocsAfter(root, slug, docs, await readBaseline(root, slug)),
	);
}

export interface PageSummary {
	id: string;
	title: string;
	template: string;
	order: number;
	tags: string[];
	path: string;
	sha256: string;
}

/** Pages of an entry in display order (order, then id), like the CLI. Bad files are skipped. */
export async function listPages(
	root: string,
	slug: string,
): Promise<PageSummary[]> {
	let names: string[] = [];
	try {
		names = await readdir(join(root, entryPath(slug), "pages"));
	} catch {
		return [];
	}
	const pages: PageSummary[] = [];
	for (const name of names) {
		const id = name.endsWith(".md") ? name.slice(0, -3) : null;
		if (!id || !isPageId(id)) continue;
		const path = `${entryPath(slug)}/pages/${name}`;
		const read = await readContentText(root, path);
		if (!("text" in read)) continue;
		const parsed = parseDocument(read.text);
		if (!parsed.ok) continue;
		const order = parsed.meta.get("order");
		const tags = parsed.meta.get("tags");
		pages.push({
			id,
			title: String(parsed.meta.get("title") ?? id),
			template: String(parsed.meta.get("template") ?? "free"),
			order: typeof order === "number" && Number.isInteger(order) ? order : 0,
			tags: Array.isArray(tags)
				? tags.filter((t): t is string => typeof t === "string")
				: [],
			path,
			sha256: sha256Hex(read.bytes),
		});
	}
	return pages.sort(
		(a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
	);
}

export interface GameSettingsDoc {
	slug: string;
	title: string;
	mode: "open" | "guided" | "strict";
	locks: string[];
	summary?: string;
	protected?: boolean;
	/** Keys the contract does not know, kept as they are. */
	extra: [string, unknown][];
}

/** Parse settings.json; null when missing or unusable. */
export async function readGameSettings(
	root: string,
	slug: string,
): Promise<{ settings: GameSettingsDoc; sha256: string; text: string } | null> {
	const read = await readContentText(root, docPath(slug, "settings"));
	if (!("text" in read)) return null;
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(read.text) as Record<string, unknown>;
	} catch {
		return null;
	}
	if (!data || typeof data !== "object") return null;
	const mode = data.mode;
	if (mode !== "open" && mode !== "guided" && mode !== "strict") return null;
	const known = new Set([
		"contract",
		"slug",
		"title",
		"mode",
		"locks",
		"summary",
		"protected",
	]);
	const settings: GameSettingsDoc = {
		slug,
		title: typeof data.title === "string" ? data.title : slug,
		mode,
		locks: Array.isArray(data.locks)
			? data.locks.filter((v): v is string => typeof v === "string")
			: [],
		extra: Object.entries(data).filter(([key]) => !known.has(key)),
	};
	if (typeof data.summary === "string") settings.summary = data.summary;
	if (typeof data.protected === "boolean") settings.protected = data.protected;
	return { settings, sha256: sha256Hex(read.bytes), text: read.text };
}

/** settings.json bytes in the contract's key order. */
export function renderGameSettings(settings: GameSettingsDoc): string {
	const map = new Map<string, unknown>([
		["contract", 1],
		["slug", settings.slug],
		["title", settings.title],
		["mode", settings.mode],
		["locks", settings.locks],
	]);
	if (settings.summary !== undefined) map.set("summary", settings.summary);
	if (settings.protected !== undefined)
		map.set("protected", settings.protected);
	for (const [key, value] of settings.extra) map.set(key, value);
	return dumpContentJson(map);
}
