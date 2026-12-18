import { lstat, readdir, readFile, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { acceptanceValid, evidenceDigest, GATES } from "../goals/digest";
import {
	applyValidated,
	ChangeRefusedError,
	type ChangeStep,
	type FileChange,
	type Validator,
	withContentLock,
} from "./changeset";
import {
	type Baseline,
	type BaselineDocs,
	baselineDocsAfter,
	baselinePath,
	docPath,
	entryHashes,
	entryPath,
	type GameSettingsDoc,
	isDocId,
	isPageId,
	isSlug,
	listPages,
	readBaseline,
	readContentText,
	readGameSettings,
	renderBaseline,
	renderGameSettings,
	TEMPLATE_IDS,
} from "./docs";
import { gitShowFile } from "./git";
import { FEEDBACK_ID, IDEA_ID, PROPOSAL_ID, slugify } from "./layout";
import { contentTypeFor } from "./mime";
import {
	compactDate,
	defaultTitle,
	dumpContentJson,
	isoSeconds,
	parseDocument,
	patchDocument,
	pyDumps,
	renderDocument,
	stripNewlines,
} from "./pyjson";
import { sha256Hex } from "./write";

// Owner writes: everything the SlopPipe UI changes in content/. Each function
// is one owner action: it checks its input, computes every file it touches
// (documents, baseline.json, decisions.jsonl, ideas), applies them under the
// content lock, runs `./gametime validate` and rolls back when the action
// would make the tree invalid, then reindexes and asks the host committer
// for a commit. The resulting bytes match what the reference CLI writes for
// the same action (`concept`, `idea`, `owner save`, `owner decide`); see
// owner.test.ts, which runs both side by side.
//
// Baseline rules (CONTENT.md section 8): saving a page, the goals or the
// mood board records that document; deleting one removes its key; accepting
// a proposal records its target; settings record `settings`, each newly
// locked document, and every document when the mode leaves `open`. The first
// owner save of a game records every document.
//
// The owner-version invariant: baseline.json is written only here, and an
// action may only change a key of it to the hash of bytes the action itself
// wrote or to the exact hash the owner reviewed (`reviewed`). Anything else
// (a document an agent authored or changed that the owner never saw, or one
// that changed after the review) refuses the whole action with
// `needs-review`, checked before any write and again, under the content
// lock, when the baseline bytes are computed. So on a game with no baseline
// yet (an agent may have authored all of it through the CLI), only
// createConcept (the owner wrote every file) or a reviewed record creates
// it; every other owner write is refused until then.

export interface OwnerContext {
	root: string;
	validate: Validator;
	now?: () => Date;
	/**
	 * After a successful write: reindex the paths and request a commit. Must
	 * not throw. `commit: false` means a later action in the same flow
	 * requests the one commit (idea capture); only reindex now.
	 */
	afterWrite?: (
		paths: string[],
		subject: string,
		options?: { commit?: boolean },
	) => Promise<void>;
}

export type OwnerErrorCode =
	| "invalid"
	| "not-found"
	| "conflict"
	| "exists"
	| "refused"
	/** Accepting a proposal whose target changed since it was written (`base` is not the current hash); only `force` accepts it. */
	| "stale"
	/** The action would record documents as the owner's version that the owner has not reviewed (or that changed since). Show the review. */
	| "needs-review";

export class OwnerError extends Error {
	constructor(
		readonly code: OwnerErrorCode,
		message: string,
		readonly currentSha256: string | null = null,
	) {
		super(message);
		this.name = "OwnerError";
	}
}

export interface OwnerResult {
	/** Repo-relative paths written or deleted (empty for a no-op). */
	paths: string[];
	/** Commit subject requested (null for a no-op). */
	subject: string | null;
	/** sha256 of the main file after the write, null when it was deleted. */
	sha256: string | null;
	/** Validation errors elsewhere in the tree that already existed (the write did not add any). */
	preexistingErrors: number;
}

export type AgentMode = "open" | "guided" | "strict";
const MODES: readonly AgentMode[] = ["open", "guided", "strict"];
const URL = /^https?:\/\/\S+$/;
const IDEA_STATUS = ["new", "kept", "promoted", "archived"] as const;
const GOAL_STATUS = ["active", "met", "dropped"];
const MILESTONE_STATUS = ["planned", "active", "done", "dropped"];
const REF_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

function invalid(message: string): never {
	throw new OwnerError("invalid", message);
}

function lf(text: string): string {
	return text.replace(/\r\n?/g, "\n");
}

/** Writers end files with a newline (CONTENT.md section 2). */
function withFinalNewline(text: string): string {
	return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

function checkExpected(
	expected: string | null | undefined,
	current: string | null,
	what: string,
) {
	if (expected === undefined) return;
	if (expected !== current)
		throw new OwnerError(
			"conflict",
			current === null
				? `${what} no longer exists`
				: expected === null
					? `${what} already exists`
					: `${what} changed since you opened it`,
			current,
		);
}

async function sha(root: string, rel: string): Promise<string | null> {
	try {
		return sha256Hex(await readFile(join(root, rel)));
	} catch {
		return null;
	}
}

async function exists(root: string, rel: string): Promise<boolean> {
	return (await lstat(join(root, rel)).catch(() => null)) !== null;
}

async function requireEntry(root: string, slug: unknown) {
	if (!isSlug(slug)) invalid("Invalid game slug");
	const found = await readGameSettings(root, slug);
	if (!found)
		throw new OwnerError(
			"not-found",
			`No valid SlopPipe entry content/games/${slug} (settings.json missing or invalid)`,
		);
	return found;
}

/** What an action records in baseline.json, and what it may record. */
interface Recording {
	slug: string;
	docs: BaselineDocs;
	/** Documents this action writes: id -> sha256 of the bytes written (null: deleted). */
	written: ReadonlyMap<string, string | null>;
	/** Documents the owner reviewed: id -> sha256 shown (null: absent). */
	reviewed?: ReadonlyMap<string, string | null> | undefined;
	now: Date;
}

/** Hashes the owner reviewed, as passed by callers (`{ id: sha256 | null }`). */
export type ReviewedHashes =
	| ReadonlyMap<string, string | null>
	| Readonly<Record<string, string | null>>;

function reviewedMap(
	reviewed: ReviewedHashes | undefined,
): ReadonlyMap<string, string | null> | undefined {
	if (reviewed === undefined || reviewed instanceof Map)
		return reviewed as ReadonlyMap<string, string | null> | undefined;
	return new Map(Object.entries(reviewed));
}

function list(ids: string[]) {
	return ids.join(", ");
}

/** Refuse (`needs-review`) unless every changed key is one the action wrote or the owner reviewed, at that exact hash. */
function guardBaseline(
	rec: Recording,
	before: Baseline | null,
	after: ReadonlyMap<string, string>,
) {
	const unreviewed: string[] = [];
	const moved: string[] = [];
	const keys = new Set([...(before?.docs.keys() ?? []), ...after.keys()]);
	for (const key of [...keys].sort()) {
		const was = before?.docs.get(key) ?? null;
		const next = after.get(key) ?? null;
		if (was === next) continue;
		const allowed = rec.written.has(key)
			? (rec.written.get(key) ?? null)
			: rec.reviewed?.has(key)
				? (rec.reviewed.get(key) ?? null)
				: undefined;
		if (allowed === next) continue;
		(allowed === undefined ? unreviewed : moved).push(key);
	}
	if (moved.length)
		throw new OwnerError(
			"needs-review",
			`${list(moved)} changed since you reviewed ${moved.length === 1 ? "it" : "them"}; review again`,
		);
	if (unreviewed.length)
		throw new OwnerError(
			"needs-review",
			before
				? `Review needed: this would record ${list(unreviewed)} as your version`
				: `${rec.slug} has no owner baseline yet: review its documents and record them as yours first (Settings). Not reviewed: ${list(unreviewed)}`,
		);
}

/**
 * The baseline step of an action. Checks the outcome now (before any file is
 * written, with the action's own writes overlaid) and again when the bytes
 * are computed after the writes, so an agent edit that lands in between is
 * refused instead of recorded.
 */
async function baselineStep(root: string, rec: Recording): Promise<ChangeStep> {
	const before = await readBaseline(root, rec.slug);
	guardBaseline(
		rec,
		before,
		await baselineDocsAfter(root, rec.slug, rec.docs, before, rec.written),
	);
	return async () => {
		const existing = await readBaseline(root, rec.slug);
		const after = await baselineDocsAfter(root, rec.slug, rec.docs, existing);
		guardBaseline(rec, existing, after);
		return [{ path: baselinePath(rec.slug), data: renderBaseline(after) }];
	};
}

function wrote(
	...entries: [string, string | Uint8Array | null][]
): Map<string, string | null> {
	return new Map(
		entries.map(([id, data]) => [id, data === null ? null : sha256Hex(data)]),
	);
}

/**
 * Apply, validate, then reindex and request a commit. `recorded` lists
 * reference files the action recorded but did not write itself (uploads
 * land before the save that lists them): they go into the commit request so
 * the committer attributes them to this save, not to "outside SlopPipe".
 * `defer` writes and reindexes but leaves the commit request to a later
 * action of the same flow.
 */
async function commit(
	ctx: OwnerContext,
	steps: readonly ChangeStep[],
	subject: string,
	mainPath: string | null,
	recorded: readonly string[] = [],
	defer = false,
): Promise<OwnerResult> {
	let applied: Awaited<ReturnType<typeof applyValidated>>;
	try {
		applied = await applyValidated(ctx.root, steps, ctx.validate);
	} catch (error) {
		if (error instanceof ChangeRefusedError)
			throw new OwnerError("refused", error.message);
		throw error;
	}
	await ctx.afterWrite?.(
		[...new Set([...applied.paths, ...recorded])],
		subject,
		defer ? { commit: false } : undefined,
	);
	return {
		paths: applied.paths,
		subject,
		sha256: mainPath ? await sha(ctx.root, mainPath) : null,
		preexistingErrors: applied.preexistingErrors.length,
	};
}

function noop(sha256: string | null): OwnerResult {
	return { paths: [], subject: null, sha256, preexistingErrors: 0 };
}

function owner<T>(
	ctx: OwnerContext,
	task: (now: Date) => Promise<T>,
): Promise<T> {
	return withContentLock(ctx.root, () => task(ctx.now?.() ?? new Date()));
}

/** A JSON object with `keys` first in that order, then any other keys as they were. */
function ordered(value: Record<string, unknown>, keys: readonly string[]) {
	const map = new Map<string, unknown>();
	for (const key of keys)
		if (value[key] !== undefined) map.set(key, value[key]);
	for (const [key, item] of Object.entries(value))
		if (!keys.includes(key) && item !== undefined) map.set(key, item);
	return map;
}

// ---------------------------------------------------------------- templates

async function loadTemplate(root: string, template: string) {
	if (!(TEMPLATE_IDS as readonly string[]).includes(template))
		invalid(`Unknown template ${template}`);
	const read = await readContentText(root, `content/templates/${template}.md`);
	if (!("text" in read))
		invalid(`Template ${template} is missing or unreadable`);
	const parsed = parseDocument(read.text);
	if (!parsed.ok) invalid(`Template ${template}: ${parsed.error}`);
	return parsed;
}

/** The CLI's page order rule: the template's order, or max + 10 for free pages and taken orders. */
async function pageOrder(
	root: string,
	slug: string,
	template: string,
	templateOrder: unknown,
): Promise<number> {
	const pages = await listPages(root, slug);
	const order =
		typeof templateOrder === "number" && Number.isInteger(templateOrder)
			? templateOrder
			: 100;
	if (template === "free" || pages.some((page) => page.order === order))
		return Math.max(0, ...pages.map((page) => page.order)) + 10;
	return order;
}

// ---------------------------------------------------------------- pages

export interface SavePageInput {
	slug: string;
	pageId: string;
	title: string;
	/** Markdown body (every byte after the front matter). */
	body: string;
	/** Template id for a new page (default `free`); kept on update unless given. */
	template?: string | undefined;
	order?: number | undefined;
	/** undefined keeps the current tags; [] removes them. */
	tags?: string[] | undefined;
	/** sha256 the editor loaded, or null for "create; must not exist". */
	expectedSha256?: string | null | undefined;
}

/** Create or update a design page; records it in the baseline. */
export function savePage(
	ctx: OwnerContext,
	input: SavePageInput,
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		if (!isPageId(input.pageId)) invalid("Invalid page id");
		const title = input.title.trim();
		if (!title) invalid("A page needs a title");
		if (input.order !== undefined && !Number.isInteger(input.order))
			invalid("order must be an integer");
		if (
			input.tags &&
			!input.tags.every((tag) => typeof tag === "string" && tag.trim())
		)
			invalid("tags must be non-empty strings");
		if (input.template !== undefined && !REF_ID.test(input.template))
			invalid("Invalid template id");
		const path = docPath(input.slug, input.pageId);
		const current = await readContentText(root, path);
		const currentSha = await sha(root, path);
		checkExpected(input.expectedSha256, currentSha, `Page ${input.pageId}`);
		const body = withFinalNewline(lf(input.body));
		const tags =
			input.tags === undefined
				? undefined
				: input.tags.length
					? input.tags
					: null;
		let next: string;
		const parsed = "text" in current ? parseDocument(current.text) : null;
		if ("text" in current && parsed?.ok) {
			const patch: Record<string, unknown> = { title };
			if (input.template !== undefined) patch.template = input.template;
			if (input.order !== undefined) patch.order = input.order;
			if (tags !== undefined) patch.tags = tags ?? undefined;
			next = patchDocument(current.text, patch, body);
			if (next === current.text) return noop(currentSha);
		} else {
			const template = input.template ?? "free";
			const order =
				input.order ??
				(await pageOrder(
					root,
					input.slug,
					template,
					(
						await loadTemplate(root, template).catch(() => null)
					)?.meta.get("order"),
				));
			next = renderDocument(
				{ title, template, order, ...(tags ? { tags } : {}) },
				body,
			);
		}
		const created = currentSha === null;
		return await commit(
			ctx,
			[
				[{ path, data: next }],
				await baselineStep(root, {
					slug: input.slug,
					docs: [input.pageId],
					written: wrote([input.pageId, next]),
					now,
				}),
			],
			`docs(${input.slug}): ${created ? "add" : "update"} page ${input.pageId}`,
			path,
		);
	});
}

/** New page from a template, the way `./gametime page` builds it (owner: no mode check). */
export function createPageFromTemplate(
	ctx: OwnerContext,
	input: { slug: string; template: string; pageId?: string; title?: string },
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const template = await loadTemplate(root, input.template);
		const pageId =
			input.pageId || (input.template === "free" ? null : input.template);
		if (!pageId) invalid("A free page needs an id");
		if (!isPageId(pageId)) invalid("Invalid page id");
		const path = docPath(input.slug, pageId);
		if (await exists(root, path))
			throw new OwnerError("exists", `Page ${pageId} already exists`);
		const order = await pageOrder(
			root,
			input.slug,
			input.template,
			template.meta.get("order"),
		);
		const titleValue =
			input.title?.trim() || template.meta.get("title") || pageId;
		const text = renderDocument(
			{ title: titleValue, template: input.template, order },
			template.body,
		);
		return await commit(
			ctx,
			[
				[{ path, data: text }],
				await baselineStep(root, {
					slug: input.slug,
					docs: [pageId],
					written: wrote([pageId, text]),
					now,
				}),
			],
			`docs(${input.slug}): add page ${pageId}`,
			path,
		);
	});
}

export function deletePage(
	ctx: OwnerContext,
	input: { slug: string; pageId: string; expectedSha256?: string | undefined },
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		if (!isPageId(input.pageId)) invalid("Invalid page id");
		const path = docPath(input.slug, input.pageId);
		const currentSha = await sha(root, path);
		if (currentSha === null)
			throw new OwnerError("not-found", `No page ${input.pageId}`);
		checkExpected(input.expectedSha256, currentSha, `Page ${input.pageId}`);
		return await commit(
			ctx,
			[
				[{ path, data: null }],
				await baselineStep(root, {
					slug: input.slug,
					docs: [input.pageId],
					written: wrote([input.pageId, null]),
					now,
				}),
			],
			`docs(${input.slug}): delete page ${input.pageId}`,
			null,
		);
	});
}

/** Put pages in this order: rewrites `order` (10, 20, ...) in the pages that move. */
export function reorderPages(
	ctx: OwnerContext,
	input: { slug: string; pageIds: string[] },
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const pages = await listPages(root, input.slug);
		const current = new Set(pages.map((page) => page.id));
		if (
			input.pageIds.length !== current.size ||
			new Set(input.pageIds).size !== input.pageIds.length ||
			!input.pageIds.every((id) => current.has(id))
		)
			throw new OwnerError(
				"conflict",
				"The page list changed; reload and try again",
			);
		const changes: FileChange[] = [];
		const moved: string[] = [];
		const written: [string, string][] = [];
		for (const [index, id] of input.pageIds.entries()) {
			const page = pages.find((p) => p.id === id);
			const order = (index + 1) * 10;
			if (!page || page.order === order) continue;
			const read = await readContentText(root, page.path);
			if (!("text" in read)) invalid(`${page.path} is unreadable`);
			const data = patchDocument(read.text, { order });
			changes.push({ path: page.path, data });
			moved.push(id);
			written.push([id, data]);
		}
		if (changes.length === 0) return noop(null);
		return await commit(
			ctx,
			[
				changes,
				await baselineStep(root, {
					slug: input.slug,
					docs: moved,
					written: wrote(...written),
					now,
				}),
			],
			`docs(${input.slug}): reorder pages`,
			null,
		);
	});
}

// ---------------------------------------------------------------- goals

export interface GoalInput {
	id: string;
	title: string;
	status: string;
	detail?: string | undefined;
	[key: string]: unknown;
}

export interface MilestoneInput {
	id: string;
	title: string;
	status: string;
	detail?: string | undefined;
	goals?: string[] | undefined;
	items?: string[] | undefined;
	gate?: string | null | undefined;
	/** Paths, or recorded kit results (CONTENT.md section 5); kept as given. */
	evidence?: unknown[] | undefined;
	due?: string | null | undefined;
	done?: string | null | undefined;
	accepted?: unknown;
	[key: string]: unknown;
}

const MILESTONE_KEYS = [
	"id",
	"title",
	"detail",
	"status",
	"gate",
	"goals",
	"items",
	"evidence",
	"due",
	"done",
	"accepted",
] as const;
const EVIDENCE_KEYS = [
	"path",
	"kind",
	"sha256",
	"ok",
	"scenarios",
	"target",
	"source",
	"recorded",
	"by",
] as const;

function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** goals.json bytes in the contract's key order: the CLI's `render_goals`, byte for byte. */
export function renderGoals(
	goals: GoalInput[],
	milestones: MilestoneInput[],
): string {
	return dumpContentJson(
		new Map<string, unknown>([
			["contract", 1],
			[
				"goals",
				goals.map((goal) => ordered(goal, ["id", "title", "detail", "status"])),
			],
			[
				"milestones",
				milestones.map((milestone) => {
					const out = ordered(milestone, MILESTONE_KEYS);
					const evidence = out.get("evidence");
					if (Array.isArray(evidence))
						out.set(
							"evidence",
							evidence.map((entry) =>
								isObject(entry) ? ordered(entry, EVIDENCE_KEYS) : entry,
							),
						);
					const mark = out.get("accepted");
					if (isObject(mark))
						out.set("accepted", ordered(mark, ["by", "at", "evidence"]));
					return out;
				}),
			],
		]),
	);
}

/** Replace goals.json; records `goals` in the baseline. */
export function saveGoals(
	ctx: OwnerContext,
	input: {
		slug: string;
		goals: GoalInput[];
		milestones: MilestoneInput[];
		expectedSha256?: string | null | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		for (const goal of input.goals) {
			if (!REF_ID.test(goal.id)) invalid(`Invalid goal id ${goal.id}`);
			if (!GOAL_STATUS.includes(goal.status))
				invalid(`Invalid goal status ${goal.status}`);
		}
		for (const milestone of input.milestones) {
			if (!REF_ID.test(milestone.id))
				invalid(`Invalid milestone id ${milestone.id}`);
			if (!MILESTONE_STATUS.includes(milestone.status))
				invalid(`Invalid milestone status ${milestone.status}`);
			if (
				milestone.gate !== undefined &&
				milestone.gate !== null &&
				!(GATES as readonly string[]).includes(milestone.gate)
			)
				invalid(`Invalid gate ${milestone.gate}`);
		}
		const path = docPath(input.slug, "goals");
		const currentSha = await sha(root, path);
		checkExpected(input.expectedSha256, currentSha, "Goals");
		const milestones = await keepAcceptances(
			root,
			input.slug,
			input.milestones,
		);
		const text = renderGoals(input.goals, milestones);
		if (currentSha === sha256Hex(text)) return noop(currentSha);
		return await commit(
			ctx,
			[
				[{ path, data: text }],
				await baselineStep(root, {
					slug: input.slug,
					docs: ["goals"],
					written: wrote(["goals", text]),
					now,
				}),
			],
			`docs(${input.slug}): update goals and milestones`,
			path,
		);
	});
}

// ---------------------------------------------------------------- mood board

export interface ReferenceInput {
	id: string;
	kind: "file" | "link";
	title: string;
	note: string;
	take: string;
	source: string;
	added: string;
	/** kind file: repo path inside a content files/ folder (sha256, bytes are recomputed). */
	file?: string | undefined;
	media_type?: string | undefined;
	/** kind link. */
	url?: string | undefined;
	tags?: string[] | undefined;
	[key: string]: unknown;
}

/** Metadata for a stored reference file, computed from the bytes on disk. */
export async function storedFileMeta(root: string, file: string) {
	if (
		!/^content\/(?:[^/]+\/)*files\/(?:[^/]+\/)*[^/]+$/.test(file) ||
		file.split("/").includes("..")
	)
		invalid(`${file} is not inside a content files/ folder`);
	const info = await lstat(join(root, file)).catch(() => null);
	if (!info?.isFile())
		throw new OwnerError("not-found", `${file} is not on disk`);
	const bytes = await readFile(join(root, file));
	return {
		file,
		sha256: sha256Hex(bytes),
		bytes: bytes.byteLength,
		media_type: contentTypeFor(file).split(";")[0] as string,
	};
}

/** Replace board.json; records `moodboard`. `removeFiles` deletes unreferenced board files in the same action. */
export function saveMoodboard(
	ctx: OwnerContext,
	input: {
		slug: string;
		references: ReferenceInput[];
		removeFiles?: string[] | undefined;
		expectedSha256?: string | null | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const filesDir = `${entryPath(input.slug)}/moodboard/files/`;
		const refs: Map<string, unknown>[] = [];
		for (const ref of input.references) {
			if (!REF_ID.test(ref.id)) invalid(`Invalid reference id ${ref.id}`);
			const value: Record<string, unknown> = { ...ref };
			if (ref.kind === "file") {
				if (!ref.file) invalid(`Reference ${ref.id} needs a file`);
				const meta = await storedFileMeta(root, ref.file);
				value.sha256 = meta.sha256;
				value.bytes = meta.bytes;
				value.media_type =
					typeof ref.media_type === "string" &&
					/^[a-z]+\/[a-z0-9.+-]+$/i.test(ref.media_type)
						? ref.media_type
						: meta.media_type;
				delete value.url;
			} else if (ref.kind === "link") {
				if (!ref.url || !URL.test(ref.url))
					invalid(`Reference ${ref.id} needs an http(s) URL`);
				for (const key of ["file", "sha256", "bytes", "media_type"])
					delete value[key];
			} else invalid("kind must be file or link");
			refs.push(
				ordered(value, [
					"id",
					"kind",
					"title",
					"note",
					"take",
					"source",
					"added",
					"file",
					"sha256",
					"bytes",
					"media_type",
					"url",
					"tags",
				]),
			);
		}
		const referenced = new Set(
			input.references.map((ref) => ref.file).filter(Boolean),
		);
		const removals: FileChange[] = [];
		for (const file of input.removeFiles ?? []) {
			if (
				!file.startsWith(filesDir) ||
				file.slice(filesDir.length).includes("/")
			)
				invalid(`${file} is not a file of this mood board`);
			if (referenced.has(file)) invalid(`${file} is still referenced`);
			if (await exists(root, file)) removals.push({ path: file, data: null });
		}
		const path = docPath(input.slug, "moodboard");
		const currentSha = await sha(root, path);
		checkExpected(input.expectedSha256, currentSha, "The mood board");
		const text = dumpContentJson(
			new Map<string, unknown>([
				["contract", 1],
				["references", refs],
			]),
		);
		if (currentSha === sha256Hex(text) && removals.length === 0)
			return noop(currentSha);
		return await commit(
			ctx,
			[
				[{ path, data: text }, ...removals],
				await baselineStep(root, {
					slug: input.slug,
					docs: ["moodboard"],
					written: wrote(["moodboard", text]),
					now,
				}),
			],
			`docs(${input.slug}): update mood board`,
			path,
			[...referenced].filter((file): file is string => !!file),
		);
	});
}

// ---------------------------------------------------------------- settings

export interface GameSettingsPatch {
	title?: string | undefined;
	/** null removes the summary. */
	summary?: string | null | undefined;
	mode?: AgentMode | undefined;
	locks?: string[] | undefined;
	/** `release_needs_gates` (CONTENT.md section 5, "Gates"); false removes the key (the default). */
	releaseNeedsGates?: boolean | undefined;
	/** `start`, the owner's start request (CONTENT.md section 5, "Start request"); null withdraws it. */
	start?: StartInput | null | undefined;
}

/** What the owner picks for a start request; null target or recipe means the kit's default. */
export interface StartInput {
	kit: string;
	target: string | null;
	recipe: string | null;
}

/** settings.json `start` as written: key order kit, target, recipe, requested (like `owner start`). */
export interface StartRequest extends StartInput {
	requested: string;
}

const KIT_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

/** Shape check only; whether the kits offer it is the caller's (the server checks the kit list). */
function checkStart(start: StartInput): StartInput {
	if (!KIT_ID.test(start.kit)) invalid("Invalid kit id");
	for (const value of [start.target, start.recipe])
		if (value !== null && !REF_ID.test(value))
			invalid("Invalid target or recipe id");
	return { kit: start.kit, target: start.target, recipe: start.recipe };
}

/** The `start` value of a settings document, when it has a usable one. */
export function startOf(settings: GameSettingsDoc): StartRequest | null {
	const raw = settings.extra.find(([key]) => key === "start")?.[1];
	if (!isObject(raw)) return null;
	const { kit, target, recipe, requested } = raw;
	const id = (value: unknown) =>
		value === null || value === undefined
			? null
			: typeof value === "string" && REF_ID.test(value)
				? value
				: undefined;
	const t = id(target);
	const r = id(recipe);
	if (
		typeof kit !== "string" ||
		!KIT_ID.test(kit) ||
		t === undefined ||
		r === undefined ||
		typeof requested !== "string"
	)
		return null;
	return { kit, target: t, recipe: r, requested };
}

/** `extra` with `start` set in place (or appended), or removed for null, as Python's dict does. */
function withStart(
	extra: [string, unknown][],
	start: StartRequest | null,
): [string, unknown][] {
	if (start === null) return extra.filter(([key]) => key !== "start");
	const value = {
		kit: start.kit,
		target: start.target,
		recipe: start.recipe,
		requested: start.requested,
	};
	const at = extra.findIndex(([key]) => key === "start");
	if (at < 0) return [...extra, ["start", value]];
	return extra.map((entry, index) => (index === at ? ["start", value] : entry));
}

function startLabel(start: StartInput): string {
	return [start.kit, start.target, start.recipe]
		.filter((value): value is string => !!value)
		.join("/");
}

function settingsBaselineDocs(
	before: GameSettingsDoc | null,
	after: GameSettingsDoc,
): BaselineDocs {
	if (before?.mode === "open" && after.mode !== "open") return "all";
	const old = new Set(before?.locks ?? []);
	return ["settings", ...after.locks.filter((lock) => !old.has(lock))];
}

/** Change title, summary, agent mode or locks; baseline per CONTENT.md section 8. */
export function saveGameSettings(
	ctx: OwnerContext,
	input: {
		slug: string;
		patch: GameSettingsPatch;
		expectedSha256?: string | undefined;
		/** Documents the owner reviewed before this save (`{ id: sha256 | null }`): what leaving open, a new lock or the first save may record. */
		reviewed?: ReviewedHashes | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		const found = await requireEntry(root, input.slug);
		checkExpected(input.expectedSha256, found.sha256, "Settings");
		const { patch } = input;
		const next: GameSettingsDoc = {
			...found.settings,
			extra: [...found.settings.extra],
		};
		if (patch.title !== undefined) {
			if (!patch.title.trim()) invalid("A title is required");
			next.title = patch.title.trim();
		}
		if (patch.summary !== undefined) {
			if (patch.summary === null || !patch.summary.trim()) delete next.summary;
			else next.summary = patch.summary.trim();
		}
		if (patch.mode !== undefined) {
			if (!MODES.includes(patch.mode)) invalid("Invalid mode");
			next.mode = patch.mode;
		}
		if (patch.locks !== undefined) {
			const locks = [...new Set(patch.locks)];
			if (!locks.every((lock) => isDocId(lock) && lock !== "settings"))
				invalid("Locks must be page ids, goals or moodboard");
			next.locks = locks;
		}
		if (patch.releaseNeedsGates !== undefined) {
			next.extra = next.extra.filter(([key]) => key !== "release_needs_gates");
			if (patch.releaseNeedsGates)
				next.extra.push(["release_needs_gates", true]);
		}
		const startBefore = startOf(found.settings);
		let startChange: string | null = null;
		if (patch.start === null) {
			if (found.settings.extra.some(([key]) => key === "start")) {
				next.extra = withStart(next.extra, null);
				startChange = "start withdrawn";
			}
		} else if (patch.start !== undefined) {
			const pick = checkStart(patch.start);
			const same =
				startBefore !== null &&
				startBefore.kit === pick.kit &&
				startBefore.target === pick.target &&
				startBefore.recipe === pick.recipe;
			if (!same) {
				next.extra = withStart(next.extra, {
					...pick,
					requested: isoSeconds(now),
				});
				startChange = `start ${startLabel(pick)}`;
			}
		}
		const gatesBefore = found.settings.extra.some(
			([key, value]) => key === "release_needs_gates" && value === true,
		);
		const text = renderGameSettings(next);
		const path = docPath(input.slug, "settings");
		if (text === found.text) return noop(found.sha256);
		const changes = [
			next.mode !== found.settings.mode ? `mode ${next.mode}` : null,
			pyDumps(next.locks) !== pyDumps(found.settings.locks) ? "locks" : null,
			next.title !== found.settings.title ? "title" : null,
			next.summary !== found.settings.summary ? "summary" : null,
			patch.releaseNeedsGates !== undefined &&
			patch.releaseNeedsGates !== gatesBefore
				? "release needs gates"
				: null,
			startChange,
		].filter(Boolean);
		return await commit(
			ctx,
			[
				[{ path, data: text }],
				await baselineStep(root, {
					slug: input.slug,
					docs: settingsBaselineDocs(found.settings, next),
					written: wrote(["settings", text]),
					reviewed: reviewedMap(input.reviewed),
					now,
				}),
			],
			`docs(${input.slug}): update settings (${changes.join(", ") || "format"})`,
			path,
		);
	});
}

// ---------------------------------------------------------------- record the owner's version

/**
 * Record the current bytes of documents as the owner's version without
 * changing them: `./gametime owner save <slug> --doc <id> ...` byte for byte
 * (`docs: "all"` is a plain `owner save`; like the CLI, a game with no
 * baseline yet records every document whatever `docs` lists). Every key this
 * changes must be in `reviewed` at the hash the owner was shown, so it never
 * records something the owner did not see or that changed since
 * (`needs-review`). The single writer behind "accept current" and the first
 * reviewed save.
 */
export function recordBaseline(
	ctx: OwnerContext,
	input: { slug: string; docs: BaselineDocs; reviewed: ReviewedHashes },
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		if (input.docs !== "all") {
			if (input.docs.length === 0) invalid("No documents to record");
			if (!input.docs.every((doc) => isDocId(doc)))
				invalid("Invalid document id");
		}
		const before = await readBaseline(root, input.slug);
		const after = await baselineDocsAfter(root, input.slug, input.docs, before);
		const single =
			input.docs !== "all" && input.docs.length === 1
				? (after.get(input.docs[0] as string) ?? null)
				: null;
		if (
			before &&
			before.docs.size === after.size &&
			[...after].every(([doc, hash]) => before.docs.get(doc) === hash)
		)
			return noop(single);
		// `owner save` refuses an entry that does not validate.
		const prefix = `${entryPath(input.slug)}/`;
		const report = await ctx.validate(root);
		const broken = report.errors.filter((issue) =>
			issue.path.startsWith(prefix),
		);
		if (broken.length)
			throw new OwnerError(
				"refused",
				`content/games/${input.slug} is invalid; fix it first (${broken
					.slice(0, 2)
					.map((issue) => `${issue.path}: ${issue.detail}`)
					.join("; ")})`,
			);
		const subject =
			input.docs !== "all" && input.docs.length === 1
				? `docs(${input.slug}): record ${input.docs[0]} as the owner's version`
				: `docs(${input.slug}): record the owner's version of ${input.docs === "all" ? "every document" : list([...input.docs])}`;
		const result = await commit(
			ctx,
			[
				await baselineStep(root, {
					slug: input.slug,
					docs: input.docs,
					written: new Map(),
					reviewed: reviewedMap(input.reviewed),
					now,
				}),
			],
			subject,
			null,
		);
		return { ...result, sha256: single };
	});
}

// ---------------------------------------------------------------- raw documents and revert

async function settingsFromText(text: string): Promise<GameSettingsDoc | null> {
	try {
		const data = JSON.parse(text) as Record<string, unknown>;
		const mode = data.mode;
		if (mode !== "open" && mode !== "guided" && mode !== "strict") return null;
		return {
			slug: String(data.slug),
			title: String(data.title),
			mode,
			locks: Array.isArray(data.locks) ? data.locks.map(String) : [],
			extra: [],
		};
	} catch {
		return null;
	}
}

async function documentTextPlan(
	root: string,
	slug: string,
	docId: string,
	text: string | null,
	now: Date,
): Promise<ChangeStep[]> {
	const path = docPath(slug, docId);
	let docs: BaselineDocs = [docId];
	if (docId === "settings") {
		if (text === null) invalid("settings.json cannot be deleted");
		const before = (await readGameSettings(root, slug))?.settings ?? null;
		const after = await settingsFromText(text);
		if (after) docs = settingsBaselineDocs(before, after);
	}
	return [
		[{ path, data: text }],
		await baselineStep(root, {
			slug,
			docs,
			written: wrote([docId, text]),
			now,
		}),
	];
}

/**
 * Write a document's full text as the owner (a page file, goals.json,
 * board.json or settings.json), byte for byte. Used by revert; validation
 * refuses text that is not a valid document.
 */
export function saveDocumentText(
	ctx: OwnerContext,
	input: {
		slug: string;
		docId: string;
		text: string;
		expectedSha256?: string | null | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		await requireEntry(ctx.root, input.slug);
		if (!isDocId(input.docId)) invalid("Invalid document id");
		const path = docPath(input.slug, input.docId);
		const currentSha = await sha(ctx.root, path);
		checkExpected(input.expectedSha256, currentSha, `Document ${input.docId}`);
		if (currentSha === sha256Hex(input.text)) return noop(currentSha);
		return await commit(
			ctx,
			await documentTextPlan(
				ctx.root,
				input.slug,
				input.docId,
				input.text,
				now,
			),
			`docs(${input.slug}): update ${input.docId}`,
			path,
		);
	});
}

/**
 * Put a document back to its content at a past revision (read with the
 * read-only git layer) as a normal owner save. A page that did not exist at
 * that revision is deleted.
 */
export function revertDocument(
	ctx: OwnerContext,
	input: {
		slug: string;
		docId: string;
		rev: string;
		expectedSha256?: string | null | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		await requireEntry(ctx.root, input.slug);
		if (!isDocId(input.docId)) invalid("Invalid document id");
		const path = docPath(input.slug, input.docId);
		const old = await gitShowFile(ctx.root, input.rev, path).catch(() => {
			throw new OwnerError("not-found", `Revision ${input.rev} not found`);
		});
		if (old === null && !isPageId(input.docId))
			throw new OwnerError(
				"not-found",
				`${input.docId} did not exist at ${input.rev}`,
			);
		const currentSha = await sha(ctx.root, path);
		checkExpected(input.expectedSha256, currentSha, `Document ${input.docId}`);
		if (currentSha === (old === null ? null : sha256Hex(old)))
			return noop(currentSha);
		return await commit(
			ctx,
			await documentTextPlan(ctx.root, input.slug, input.docId, old, now),
			`docs(${input.slug}): revert ${input.docId} to ${input.rev.slice(0, 10)}`,
			old === null ? null : path,
		);
	});
}

// ---------------------------------------------------------------- ideas and concepts

function ideaPath(id: string) {
	return `content/inbox/${id}.md`;
}

async function uniqueId(
	base: string,
	taken: (candidate: string) => Promise<boolean>,
) {
	let candidate = base;
	for (let n = 2; await taken(candidate); n += 1) candidate = `${base}-${n}`;
	return candidate;
}

function checkTags(tags: unknown): string[] {
	if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string"))
		invalid("tags must be a list of strings");
	return tags as string[];
}

function checkLinks(links: unknown): string[] {
	if (
		!Array.isArray(links) ||
		!links.every((link) => typeof link === "string" && URL.test(link))
	)
		invalid("links must be http(s) URLs");
	return links as string[];
}

/**
 * New inbox idea, as `./gametime idea` writes it (author `owner`). Attach
 * files afterwards. Capture with files passes `deferCommit`: the idea is
 * written but not yet requested; the capture's closing `updateIdea` (with
 * `capture: true`) requests one commit for the idea and its attachments.
 */
export function createIdea(
	ctx: OwnerContext,
	input: {
		text: string;
		title?: string | undefined;
		tags?: string[] | undefined;
		links?: string[] | undefined;
		deferCommit?: boolean | undefined;
	},
): Promise<OwnerResult & { id: string }> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		const text = stripNewlines(lf(input.text));
		if (!text.trim()) invalid("The idea text is empty");
		const title = Array.from(input.title || defaultTitle(text))
			.slice(0, 80)
			.join("")
			.trim();
		if (!title) invalid("The idea needs a title");
		const tags = checkTags(input.tags ?? []);
		const links = checkLinks(input.links ?? []);
		const id = await uniqueId(
			`${compactDate(now)}-${slugify(title, 40)}`,
			async (candidate) =>
				(await exists(root, ideaPath(candidate))) ||
				(await exists(root, `content/inbox/files/${candidate}`)),
		);
		const path = ideaPath(id);
		const doc = renderDocument(
			{
				title,
				created: isoSeconds(now),
				status: "new",
				author: "owner",
				tags,
				links,
				attachments: [],
				concept: null,
			},
			`${text}\n`,
		);
		const result = await commit(
			ctx,
			[[{ path, data: doc }]],
			`docs(inbox): add idea ${id}`,
			path,
			[],
			input.deferCommit === true,
		);
		return { ...result, id };
	});
}

export interface IdeaPatch {
	title?: string | undefined;
	body?: string | undefined;
	tags?: string[] | undefined;
	links?: string[] | undefined;
	/** new, kept or archived; promotion goes through promoteIdea. */
	status?: "new" | "kept" | "archived" | undefined;
	/** Repo paths under content/inbox/files/<id>/ (metadata is computed from the files). */
	attachments?: string[] | undefined;
	/**
	 * Attachment files to delete from disk in the same action: only files in
	 * this idea's own `files/` folder that neither the idea (after the patch)
	 * nor any mood board references.
	 */
	removeFiles?: string[] | undefined;
}

/** Which games' mood boards point at each of these files (path -> slugs). */
async function boardUsers(root: string): Promise<Map<string, string[]>> {
	const users = new Map<string, string[]>();
	let slugs: string[] = [];
	try {
		slugs = (
			await readdir(join(root, "content/games"), { withFileTypes: true })
		)
			.filter((entry) => entry.isDirectory() && isSlug(entry.name))
			.map((entry) => entry.name);
	} catch {
		return users;
	}
	for (const slug of slugs) {
		const read = await readContentText(root, docPath(slug, "moodboard"));
		if (!("text" in read)) continue;
		try {
			const board = JSON.parse(read.text) as { references?: unknown };
			if (!Array.isArray(board.references)) continue;
			for (const ref of board.references)
				if (ref && typeof ref === "object" && typeof ref.file === "string")
					users.set(ref.file, [...(users.get(ref.file) ?? []), slug]);
		} catch {
			// Unreadable boards protect nothing; validate reports them.
		}
	}
	return users;
}

/** Edit, keep, archive or (re)attach files to an idea. */
export function updateIdea(
	ctx: OwnerContext,
	input: {
		id: string;
		patch: IdeaPatch;
		expectedSha256?: string | undefined;
		/** Closes a capture whose idea was created with `deferCommit`: one commit request with subject "add idea", even when nothing else changes. */
		capture?: boolean | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async () => {
		const { root } = ctx;
		if (!IDEA_ID.test(input.id)) invalid("Invalid idea id");
		const path = ideaPath(input.id);
		const read = await readContentText(root, path);
		if (!("text" in read))
			throw new OwnerError("not-found", `No idea ${input.id}`);
		checkExpected(
			input.expectedSha256,
			sha256Hex(read.bytes),
			`Idea ${input.id}`,
		);
		const parsed = parseDocument(read.text);
		if (!parsed.ok) invalid(`${path}: ${parsed.error}`);
		const { patch } = input;
		const changes: Record<string, unknown> = {};
		if (patch.title !== undefined) {
			if (!patch.title.trim()) invalid("The idea needs a title");
			changes.title = patch.title.trim();
		}
		if (patch.tags !== undefined) changes.tags = checkTags(patch.tags);
		if (patch.links !== undefined) changes.links = checkLinks(patch.links);
		if (patch.status !== undefined) {
			if (
				!IDEA_STATUS.includes(patch.status) ||
				(patch.status as string) === "promoted"
			)
				invalid("status must be new, kept or archived");
			if (
				parsed.meta.get("status") === "promoted" &&
				patch.status !== "archived"
			)
				invalid("A promoted idea can only be archived");
			changes.status = patch.status;
		}
		if (patch.attachments !== undefined) {
			const prefix = `content/inbox/files/${input.id}/`;
			const metas = [];
			for (const file of patch.attachments) {
				if (!file.startsWith(prefix) || file.slice(prefix.length).includes("/"))
					invalid(`${file} is not an attachment of this idea`);
				const meta = await storedFileMeta(root, file);
				metas.push(ordered(meta, ["file", "sha256", "bytes", "media_type"]));
			}
			changes.attachments = metas;
		}
		const prefix = `content/inbox/files/${input.id}/`;
		const attached = new Set(
			patch.attachments ??
				(Array.isArray(parsed.meta.get("attachments"))
					? (parsed.meta.get("attachments") as unknown[])
							.map((item) =>
								item && typeof item === "object"
									? (item as { file?: unknown }).file
									: null,
							)
							.filter((file): file is string => typeof file === "string")
					: []),
		);
		const removals: FileChange[] = [];
		if (patch.removeFiles?.length) {
			const onBoards = new Set((await boardUsers(root)).keys());
			for (const file of new Set(patch.removeFiles)) {
				if (
					!file.startsWith(prefix) ||
					file.slice(prefix.length).includes("/") ||
					file.split("/").includes("..")
				)
					invalid(`${file} is not an attachment file of this idea`);
				if (attached.has(file)) invalid(`${file} is still attached`);
				if (onBoards.has(file))
					invalid(`${file} is used on a mood board; remove it there first`);
				const info = await lstat(join(root, file)).catch(() => null);
				if (info?.isFile()) removals.push({ path: file, data: null });
			}
		}
		const body =
			patch.body === undefined ? undefined : withFinalNewline(lf(patch.body));
		const next = patchDocument(read.text, changes, body);
		if (next === read.text && removals.length === 0) {
			if (!input.capture) return noop(sha256Hex(read.bytes));
			const subject = `docs(inbox): add idea ${input.id}`;
			await ctx.afterWrite?.([path, ...attached], subject);
			return {
				paths: [path],
				subject,
				sha256: sha256Hex(read.bytes),
				preexistingErrors: 0,
			};
		}
		const verb = input.capture
			? "add"
			: patch.status === "archived"
				? "archive"
				: patch.status === "kept"
					? "keep"
					: "update";
		return await commit(
			ctx,
			[[...(next === read.text ? [] : [{ path, data: next }]), ...removals]],
			`docs(inbox): ${verb} idea ${input.id}`,
			path,
			[...attached],
		);
	});
}

/**
 * Delete an idea: its file and its own `content/inbox/files/<id>/` folder.
 * Refused (nothing written) when the idea is promoted and its concept still
 * exists (the concept's pitch cites it and the contract keeps the idea as
 * the concept's provenance), or when a mood board still references one of
 * the idea's files. `./gametime validate` runs after, like every action.
 */
export function deleteIdea(
	ctx: OwnerContext,
	input: { id: string; expectedSha256?: string | undefined },
): Promise<OwnerResult> {
	return owner(ctx, async () => {
		const { root } = ctx;
		if (!IDEA_ID.test(input.id)) invalid("Invalid idea id");
		const path = ideaPath(input.id);
		const read = await readContentText(root, path);
		if (!("text" in read))
			throw new OwnerError("not-found", `No idea ${input.id}`);
		checkExpected(
			input.expectedSha256,
			sha256Hex(read.bytes),
			`Idea ${input.id}`,
		);
		const parsed = parseDocument(read.text);
		if (parsed.ok && parsed.meta.get("status") === "promoted") {
			const concept = parsed.meta.get("concept");
			if (
				typeof concept === "string" &&
				isSlug(concept) &&
				(await exists(root, entryPath(concept)))
			)
				throw new OwnerError(
					"refused",
					`Promoted to ${concept}, whose pitch cites this idea; archive it instead`,
				);
		}
		const dir = `content/inbox/files/${input.id}`;
		const names = await readdir(join(root, dir), { withFileTypes: true }).catch(
			() => [],
		);
		const files = names
			.filter((entry) => entry.isFile())
			.map((entry) => `${dir}/${entry.name}`);
		if (files.length) {
			const users = await boardUsers(root);
			for (const file of files) {
				const games = users.get(file);
				if (games?.length)
					throw new OwnerError(
						"refused",
						`${file.slice(dir.length + 1)} is on the mood board of ${games.join(", ")}; remove it there first`,
					);
			}
		}
		const result = await commit(
			ctx,
			[
				[
					{ path, data: null },
					...files.map((file) => ({ path: file, data: null })),
				],
			],
			`docs(inbox): delete idea ${input.id}`,
			null,
		);
		await rmdir(join(root, dir)).catch(() => {});
		return result;
	});
}

/** New concept (`./gametime concept`), optionally promoting an idea, plus the first owner save. */
export function createConcept(
	ctx: OwnerContext,
	input: {
		slug: string;
		title?: string | undefined;
		mode?: AgentMode | undefined;
		fromIdea?: string | undefined;
		/** Also record the owner's start request (`./gametime owner start`) in the same action. */
		start?: StartInput | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		if (!isSlug(input.slug))
			invalid("Slug: 2-41 characters of a-z, 0-9 and '-'");
		const start = input.start ? checkStart(input.start) : null;
		const mode = input.mode ?? "open";
		if (!MODES.includes(mode)) invalid("Invalid mode");
		if (await exists(root, entryPath(input.slug)))
			throw new OwnerError(
				"exists",
				`content/games/${input.slug} already exists`,
			);
		let idea: {
			meta: Map<string, unknown>;
			body: string;
			path: string;
		} | null = null;
		if (input.fromIdea) {
			if (!IDEA_ID.test(input.fromIdea)) invalid("Invalid idea id");
			const path = ideaPath(input.fromIdea);
			const read = await readContentText(root, path);
			const parsed = "text" in read ? parseDocument(read.text) : null;
			if (!parsed?.ok)
				throw new OwnerError(
					"not-found",
					`Idea ${input.fromIdea} is missing or invalid`,
				);
			if (parsed.meta.get("status") === "promoted")
				throw new OwnerError(
					"exists",
					`Idea ${input.fromIdea} was already promoted to ${String(parsed.meta.get("concept"))}`,
				);
			idea = { meta: new Map(parsed.meta), body: parsed.body, path };
		}
		const ideaTitle = idea?.meta.get("title");
		const title =
			input.title ||
			(idea && typeof ideaTitle === "string" ? ideaTitle : input.slug);
		const template = await loadTemplate(root, "pitch");
		const body = idea
			? `From idea ${input.fromIdea} (content/inbox/${input.fromIdea}.md):\n\n${stripNewlines(idea.body)}\n\n${template.body}`
			: template.body;
		const settings: GameSettingsDoc = {
			slug: input.slug,
			title,
			mode,
			locks: [],
			extra: start
				? withStart([], { ...start, requested: isoSeconds(now) })
				: [],
		};
		const settingsText = renderGameSettings(settings);
		const pitchText = renderDocument(
			{
				title: template.meta.get("title") ?? "Pitch",
				template: "pitch",
				order: template.meta.get("order") ?? 10,
			},
			body,
		);
		const changes: FileChange[] = [
			{ path: docPath(input.slug, "settings"), data: settingsText },
			{ path: docPath(input.slug, "pitch"), data: pitchText },
		];
		if (idea) {
			idea.meta.set("status", "promoted");
			idea.meta.set("concept", input.slug);
			changes.push({
				path: idea.path,
				data: renderDocument(idea.meta, idea.body),
			});
		}
		return await commit(
			ctx,
			[
				changes,
				await baselineStep(root, {
					slug: input.slug,
					docs: "all",
					written: wrote(["settings", settingsText], ["pitch", pitchText]),
					now,
				}),
			],
			`docs(${input.slug}): add concept${idea ? ` from idea ${input.fromIdea}` : ""}${start ? `, start ${startLabel(start)}` : ""}`,
			docPath(input.slug, "settings"),
		);
	});
}

/** Promote an inbox idea to a new concept (the idea file stays, marked promoted). */
export function promoteIdea(
	ctx: OwnerContext,
	input: {
		ideaId: string;
		slug: string;
		title?: string | undefined;
		mode?: AgentMode | undefined;
		/** "Make it a game": the start request goes into the same owner action and commit. */
		start?: StartInput | undefined;
	},
): Promise<OwnerResult> {
	return createConcept(ctx, {
		slug: input.slug,
		title: input.title,
		mode: input.mode,
		fromIdea: input.ideaId,
		start: input.start,
	});
}

// ---------------------------------------------------------------- proposals

/** The decisions.jsonl row of a proposal id, if it was decided or withdrawn (first line wins, as in `./gametime validate`). */
export async function decisionRow(
	root: string,
	slug: string,
	proposalId: string,
): Promise<Record<string, unknown> | null> {
	const text = await readFile(
		join(root, entryPath(slug), "proposals/decisions.jsonl"),
		"utf8",
	).catch(() => "");
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as unknown;
			if (
				row &&
				typeof row === "object" &&
				(row as { id?: unknown }).id === proposalId
			)
				return row as Record<string, unknown>;
		} catch {
			// not JSON: ./gametime validate reports it
		}
	}
	return null;
}

/**
 * Accept or reject a pending proposal (`./gametime owner decide`). A stale
 * proposal (its target changed since the agent wrote it) is refused with
 * `stale` unless `force` (`owner decide --force`): accepting it would replace
 * changes the agent never saw. A withdrawn proposal (an agent superseded it)
 * is refused for both decisions.
 */
export function decideProposal(
	ctx: OwnerContext,
	input: {
		slug: string;
		proposalId: string;
		decision: "accept" | "reject";
		/** Accept only while the target still has this sha256 (null: absent); checked under the content lock. */
		expectedCurrentSha256?: string | null | undefined;
		/** Accept even when stale. */
		force?: boolean | undefined;
	},
): Promise<OwnerResult & { target: string; stale: boolean }> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		if (!PROPOSAL_ID.test(input.proposalId)) invalid("Invalid proposal id");
		if (input.decision !== "accept" && input.decision !== "reject")
			invalid("decision must be accept or reject");
		const path = `${entryPath(input.slug)}/proposals/${input.proposalId}.md`;
		const read = await readContentText(root, path);
		const parsed = "text" in read ? parseDocument(read.text) : null;
		const target = parsed?.ok ? parsed.meta.get("target") : null;
		if (!parsed?.ok || !isDocId(target) || target === "settings")
			throw new OwnerError(
				"not-found",
				`No valid proposal ${input.proposalId}`,
			);
		const withdrawn = await decisionRow(root, input.slug, input.proposalId);
		if (withdrawn?.decision === "withdrawn")
			throw new OwnerError(
				"refused",
				`Proposal ${input.proposalId} was withdrawn${typeof withdrawn.superseded_by === "string" ? ` (superseded by ${withdrawn.superseded_by})` : ""}; nothing to decide`,
			);
		const hashes = await entryHashes(root, input.slug);
		const current =
			hashes.get(target) ?? (await sha(root, docPath(input.slug, target)));
		const base = parsed.meta.get("base") ?? null;
		const stale = base !== current;
		const accept = input.decision === "accept";
		if (accept)
			checkExpected(input.expectedCurrentSha256, current ?? null, target);
		if (accept && stale && input.force !== true)
			throw new OwnerError(
				"stale",
				`${target} changed since this was proposed: accepting would replace those changes. Reject it as stale, or accept anyway`,
				current ?? null,
			);
		const steps: ChangeStep[] = [];
		const result = accept ? sha256Hex(parsed.body) : null;
		if (accept) {
			steps.push([{ path: docPath(input.slug, target), data: parsed.body }]);
			steps.push(
				await baselineStep(root, {
					slug: input.slug,
					docs: [target],
					written: wrote([target, parsed.body]),
					now,
				}),
			);
		}
		const logPath = `${entryPath(input.slug)}/proposals/decisions.jsonl`;
		const row = new Map<string, unknown>([
			["id", input.proposalId],
			["target", target],
			["decision", accept ? "accepted" : "rejected"],
			["at", isoSeconds(now)],
			["by", "owner"],
			["author", parsed.meta.get("author") ?? null],
			["summary", parsed.meta.get("summary") ?? null],
			["base", base],
			["stale", stale],
			["result", result],
		]);
		const log = await readFile(join(root, logPath), "utf8").catch(() => "");
		steps.push([
			{ path, data: null },
			{ path: logPath, data: `${log}${pyDumps(row)}\n` },
		]);
		const outcome = await commit(
			ctx,
			steps,
			`docs(${input.slug}): ${accept ? "accept" : "reject"} proposal ${input.proposalId}`,
			accept ? docPath(input.slug, target) : null,
		);
		return { ...outcome, target, stale };
	});
}

/** Files under a content files/ folder, for listings (names only). */
export async function listFilesDir(
	root: string,
	rel: string,
): Promise<string[]> {
	try {
		const entries = await readdir(join(root, rel), { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile())
			.map((entry) => `${rel}/${entry.name}`)
			.sort();
	} catch {
		return [];
	}
}

// ---------------------------------------------------------------- milestone acceptance

async function readGoalsDoc(root: string, slug: string) {
	const path = docPath(slug, "goals");
	const read = await readContentText(root, path);
	if (!("text" in read))
		throw new OwnerError("not-found", `${slug} has no goals.json`);
	let data: { goals?: unknown; milestones?: unknown };
	try {
		data = JSON.parse(read.text) as typeof data;
	} catch {
		invalid("goals.json is not valid JSON; fix it first");
	}
	if (!Array.isArray(data.goals) || !Array.isArray(data.milestones))
		invalid("goals.json has no goals and milestones lists");
	return {
		path,
		sha256: sha256Hex(read.bytes),
		goals: data.goals as GoalInput[],
		milestones: data.milestones as MilestoneInput[],
	};
}

/**
 * The owner's acceptance of a done milestone (CONTENT.md section 5): writes
 * `accepted: {by: "owner", at, evidence: <digest>}` bound to the milestone's
 * evidence as it is now, or (`withdraw`) removes it; `reopen` also sets the
 * status back to active. Only SlopPipe writes this mark; records `goals` in
 * the baseline like any goals save. Allowed when goals are locked: it is the
 * owner's decision, not a plan edit.
 */
export function setMilestoneAcceptance(
	ctx: OwnerContext,
	input: {
		slug: string;
		id: string;
		action: "accept" | "withdraw" | "reopen";
		expectedSha256?: string | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		if (!REF_ID.test(input.id)) invalid("Invalid milestone id");
		const doc = await readGoalsDoc(root, input.slug);
		checkExpected(input.expectedSha256, doc.sha256, "Goals");
		const milestone = doc.milestones.find((m) => m?.id === input.id);
		if (!milestone)
			throw new OwnerError("not-found", `No milestone ${input.id}`);
		let verb: string;
		if (input.action === "accept") {
			if (milestone.status !== "done")
				throw new OwnerError(
					"refused",
					`Milestone ${input.id} is ${milestone.status}: only a done milestone can be accepted`,
				);
			if (acceptanceValid(milestone)) return noop(doc.sha256);
			milestone.accepted = {
				by: "owner",
				at: isoSeconds(now),
				evidence: evidenceDigest(milestone.evidence),
			};
			verb = "accept";
		} else {
			if (milestone.accepted === undefined && input.action === "withdraw")
				return noop(doc.sha256);
			delete milestone.accepted;
			verb = "withdraw acceptance of";
			if (input.action === "reopen") {
				milestone.status = "active";
				delete milestone.done;
				verb = "reopen";
			}
		}
		const text = renderGoals(doc.goals, doc.milestones);
		if (text === (await readFile(join(root, doc.path), "utf8")))
			return noop(doc.sha256);
		return await commit(
			ctx,
			[
				[{ path: doc.path, data: text }],
				await baselineStep(root, {
					slug: input.slug,
					docs: ["goals"],
					written: wrote(["goals", text]),
					now,
				}),
			],
			`docs(${input.slug}): ${verb} milestone ${input.id}`,
			doc.path,
		);
	});
}

/**
 * Owner goals saves keep every acceptance exactly as it is on disk (only the
 * accept action writes one), and drop the mark of a milestone that is no
 * longer done: reopening in the grid withdraws the acceptance.
 */
export async function keepAcceptances(
	root: string,
	slug: string,
	milestones: MilestoneInput[],
): Promise<MilestoneInput[]> {
	const read = await readContentText(root, docPath(slug, "goals"));
	const marks = new Map<string, unknown>();
	if ("text" in read) {
		try {
			const data = JSON.parse(read.text) as { milestones?: unknown };
			if (Array.isArray(data.milestones))
				for (const m of data.milestones)
					if (isObject(m) && typeof m.id === "string" && m.accepted)
						marks.set(m.id, m.accepted);
		} catch {
			// invalid goals: nothing to keep
		}
	}
	return milestones.map((milestone) => {
		const { accepted: _ignored, ...rest } = milestone;
		const mark = marks.get(milestone.id);
		return mark !== undefined && milestone.status === "done"
			? { ...rest, accepted: mark }
			: rest;
	});
}

// ---------------------------------------------------------------- playtest feedback

export const FEEDBACK_STATUS = [
	"open",
	"triaged",
	"addressed",
	"closed",
	"dismissed",
] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUS)[number];
const FEEDBACK_KEYS = [
	"who",
	"source",
	"created",
	"status",
	"rating",
	"tags",
	"build",
	"target",
	"link",
	"milestone",
	"item",
	"attachments",
	"resolution",
	"resolved_by",
	"resolved",
] as const;
/** CONTENT.md section 9b: the longest feedback text. */
export const FEEDBACK_TEXT_MAX = 20_000;
const BUILD_ID = /^[0-9a-f]{12}$/;
const TARGET = /^[a-z0-9][a-z0-9-]{0,40}$/;
const ITEM_ID = /^[a-z][a-z0-9]*-[a-z0-9]+(\.[0-9]+)*$/;
// Python's str.splitlines() separators (the CLI names the id from the first line).
// biome-ignore lint/suspicious/noControlCharactersInRegex: the separators Python splits on
const PY_LINES = /\r\n|[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/;

export function feedbackPath(slug: string, id: string): string {
	return `${entryPath(slug)}/feedback/${id}.md`;
}

function feedbackFilesDir(slug: string, id: string): string {
	return `${entryPath(slug)}/feedback/files/${id}`;
}

function isLabel(value: unknown): value is string {
	return (
		typeof value === "string" &&
		value.trim() !== "" &&
		Array.from(value).length <= 80 &&
		!value.includes("\n")
	);
}

function feedbackTags(tags: unknown): string[] {
	const list = checkTags(tags).map((tag) => tag.trim());
	if (!list.every((tag) => tag && Array.from(tag).length <= 80))
		invalid("Tags are short one-line labels");
	return [...new Set(list)];
}

function utcStamp(date: Date): string {
	return `${compactDate(date)}-${date.toISOString().slice(11, 19).replace(/:/g, "")}`;
}

export interface FeedbackInput {
	slug: string;
	text: string;
	/** Free label: a name, `anonymous`, `owner`. */
	who: string;
	source: "owner" | "link";
	rating?: number | null | undefined;
	tags?: string[] | undefined;
	build?: string | null | undefined;
	target?: string | null | undefined;
	/** The playtest link's label (source link only). */
	link?: string | null | undefined;
	milestone?: string | null | undefined;
	/** Write now, request the commit with the closing updateFeedback (`capture: true`) after uploads. */
	deferCommit?: boolean | undefined;
}

/** A new feedback entry, as `./gametime feedback <slug> add` writes it. Writes only content/games/<slug>/feedback/<new id>.md. */
export function createFeedback(
	ctx: OwnerContext,
	input: FeedbackInput,
): Promise<OwnerResult & { id: string }> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const text = stripNewlines(lf(input.text));
		if (!text.trim()) invalid("The feedback text is empty");
		if (text.length > FEEDBACK_TEXT_MAX)
			invalid(`Feedback is at most ${FEEDBACK_TEXT_MAX} characters`);
		const who = input.who.trim();
		if (!isLabel(who)) invalid("Who: one line, at most 80 characters");
		if (input.source !== "owner" && input.source !== "link")
			invalid("Invalid source");
		const meta = new Map<string, unknown>([
			["who", who],
			["source", input.source],
			["created", isoSeconds(now)],
			["status", "open"],
		]);
		if (input.rating !== undefined && input.rating !== null) {
			if (
				!Number.isInteger(input.rating) ||
				input.rating < 1 ||
				input.rating > 5
			)
				invalid("Rating is 1 to 5");
			meta.set("rating", input.rating);
		}
		const tags = feedbackTags(input.tags ?? []);
		if (tags.length) meta.set("tags", tags);
		if (input.build) {
			if (!BUILD_ID.test(input.build)) invalid("Invalid build id");
			meta.set("build", input.build);
		}
		if (input.target) {
			if (!TARGET.test(input.target)) invalid("Invalid target");
			meta.set("target", input.target);
		}
		if (input.link) {
			if (input.source !== "link" || !isLabel(input.link))
				invalid("Invalid link label");
			meta.set("link", input.link);
		}
		if (input.milestone) {
			if (!REF_ID.test(input.milestone)) invalid("Invalid milestone id");
			meta.set("milestone", input.milestone);
		}
		const first = text.trim().split(PY_LINES)[0] ?? "";
		const dir = `${entryPath(input.slug)}/feedback`;
		const id = await uniqueId(
			`${utcStamp(now)}-${slugify(first, 30)}`,
			async (candidate) =>
				(await exists(root, `${dir}/${candidate}.md`)) ||
				(await exists(root, `${dir}/files/${candidate}`)),
		);
		const path = feedbackPath(input.slug, id);
		const result = await commit(
			ctx,
			[[{ path, data: renderDocument(meta, `${text}\n`) }]],
			`docs(${input.slug}): add feedback ${id}${input.source === "link" ? " from a playtest link" : ""}`,
			path,
			[],
			input.deferCommit === true,
		);
		return { ...result, id };
	});
}

export interface FeedbackPatch {
	status?: FeedbackStatus | undefined;
	/** null removes. */
	milestone?: string | null | undefined;
	tags?: string[] | undefined;
	addTags?: string[] | undefined;
	item?: string | null | undefined;
	rating?: number | null | undefined;
	/** What changed; null removes it with resolved_by / resolved. */
	resolution?: string | null | undefined;
	/** Repo paths under feedback/files/<id>/ (metadata computed from the files). */
	attachments?: string[] | undefined;
}

async function feedbackChange(
	root: string,
	slug: string,
	id: string,
	patch: FeedbackPatch,
	now: Date,
	expected?: string | undefined,
): Promise<{ path: string; before: string; next: string; attached: string[] }> {
	if (!FEEDBACK_ID.test(id)) invalid("Invalid feedback id");
	const path = feedbackPath(slug, id);
	const read = await readContentText(root, path);
	if (!("text" in read)) throw new OwnerError("not-found", `No feedback ${id}`);
	checkExpected(expected, sha256Hex(read.bytes), `Feedback ${id}`);
	const parsed = parseDocument(read.text);
	if (!parsed.ok) invalid(`${path}: ${parsed.error}`);
	const changes: Record<string, unknown> = {};
	if (patch.status !== undefined) {
		if (!FEEDBACK_STATUS.includes(patch.status)) invalid("Invalid status");
		changes.status = patch.status;
	}
	if (patch.milestone !== undefined) {
		if (patch.milestone !== null && !REF_ID.test(patch.milestone))
			invalid("Invalid milestone id");
		changes.milestone = patch.milestone ?? undefined;
	}
	if (patch.item !== undefined) {
		if (patch.item !== null && !ITEM_ID.test(patch.item))
			invalid("Invalid tracker item id");
		changes.item = patch.item ?? undefined;
	}
	if (patch.rating !== undefined) {
		if (
			patch.rating !== null &&
			(!Number.isInteger(patch.rating) || patch.rating < 1 || patch.rating > 5)
		)
			invalid("Rating is 1 to 5");
		changes.rating = patch.rating ?? undefined;
	}
	if (patch.tags !== undefined || patch.addTags !== undefined) {
		const have = Array.isArray(parsed.meta.get("tags"))
			? (parsed.meta.get("tags") as unknown[]).filter(
					(tag): tag is string => typeof tag === "string",
				)
			: [];
		const tags = feedbackTags([
			...(patch.tags ?? have),
			...(patch.addTags ?? []),
		]);
		changes.tags = tags.length ? tags : undefined;
	}
	if (patch.resolution !== undefined) {
		const note = patch.resolution === null ? "" : lf(patch.resolution).trim();
		if (note.length > 4000)
			invalid("The resolution is at most 4000 characters");
		changes.resolution = note || undefined;
		changes.resolved_by = note ? "owner" : undefined;
		changes.resolved = note ? isoSeconds(now) : undefined;
	}
	const prefix = `${feedbackFilesDir(slug, id)}/`;
	if (patch.attachments !== undefined) {
		const metas = [];
		for (const file of patch.attachments) {
			if (!file.startsWith(prefix) || file.slice(prefix.length).includes("/"))
				invalid(`${file} is not an attachment of this feedback`);
			metas.push(
				ordered(await storedFileMeta(root, file), [
					"file",
					"sha256",
					"bytes",
					"media_type",
				]),
			);
		}
		changes.attachments = metas.length ? metas : undefined;
	}
	// Keep the contract's key order when a key is added (patchDocument appends new keys).
	const merged = new Map(parsed.meta);
	for (const [key, value] of Object.entries(changes)) {
		if (value === undefined) merged.delete(key);
		else merged.set(key, value);
	}
	const orderedMeta = ordered(Object.fromEntries(merged), FEEDBACK_KEYS);
	const rendered = renderDocument(orderedMeta, parsed.body);
	const next =
		patchDocument(read.text, changes) === read.text ? read.text : rendered;
	const attached = (
		Array.isArray(orderedMeta.get("attachments"))
			? (orderedMeta.get("attachments") as unknown[])
			: []
	)
		.map((a) => (isObject(a) ? a.file : null))
		.filter((file): file is string => typeof file === "string");
	return { path, before: read.text, next, attached };
}

/** Triage or edit one entry (status, milestone, tags, item, rating, resolution, attachments). Only the owner closes or dismisses. */
export function updateFeedback(
	ctx: OwnerContext,
	input: {
		slug: string;
		id: string;
		patch: FeedbackPatch;
		expectedSha256?: string | undefined;
		/** Closes a capture whose entry was created with `deferCommit` (one commit request with its files). */
		capture?: boolean | undefined;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const change = await feedbackChange(
			root,
			input.slug,
			input.id,
			input.patch,
			now,
			input.expectedSha256,
		);
		const subject = input.capture
			? `docs(${input.slug}): add feedback ${input.id}`
			: `docs(${input.slug}): ${input.patch.status ? `mark feedback ${input.id} ${input.patch.status}` : `triage feedback ${input.id}`}`;
		if (change.next === change.before) {
			if (!input.capture) return noop(sha256Hex(change.before));
			await ctx.afterWrite?.([change.path, ...change.attached], subject);
			return {
				paths: [change.path],
				subject,
				sha256: sha256Hex(change.before),
				preexistingErrors: 0,
			};
		}
		return await commit(
			ctx,
			[[{ path: change.path, data: change.next }]],
			subject,
			change.path,
			change.attached,
		);
	});
}

/** One patch for several entries, one commit request (bulk triage). */
export function bulkUpdateFeedback(
	ctx: OwnerContext,
	input: {
		slug: string;
		ids: string[];
		patch: Pick<FeedbackPatch, "status" | "milestone" | "addTags">;
	},
): Promise<OwnerResult> {
	return owner(ctx, async (now) => {
		const { root } = ctx;
		await requireEntry(root, input.slug);
		const ids = [...new Set(input.ids)];
		if (!ids.length) invalid("Select at least one entry");
		if (ids.length > 500) invalid("At most 500 entries at once");
		const writes: FileChange[] = [];
		for (const id of ids) {
			const change = await feedbackChange(
				root,
				input.slug,
				id,
				input.patch,
				now,
			);
			if (change.next !== change.before)
				writes.push({ path: change.path, data: change.next });
		}
		if (!writes.length) return noop(null);
		const what = input.patch.status
			? `mark ${writes.length} feedback ${writes.length === 1 ? "entry" : "entries"} ${input.patch.status}`
			: `triage ${writes.length} feedback ${writes.length === 1 ? "entry" : "entries"}`;
		return await commit(ctx, [writes], `docs(${input.slug}): ${what}`, null);
	});
}
