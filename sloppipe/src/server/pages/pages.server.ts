import { env } from "#/env";
import { changeStatus } from "../changes/classify";
import { actorsFor, pendingChanges } from "../changes/repo";
import {
	ALL_TEMPLATE_IDS,
	docPath,
	EXTRA_TEMPLATE_IDS,
	isPageId,
	listPages,
	readContentText,
	readGameSettings,
} from "../content/docs";
import { gitLog } from "../content/git";
import {
	createPageFromTemplate,
	deletePage,
	reorderPages,
	revertDocument,
	type SavePageInput,
	savePage,
} from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import { parseDocument } from "../content/pyjson";
import { readDoc } from "../content/reads";
import { contentRoot } from "../content/root";
import { missingSections, type TemplateInfo } from "./sections";

// Area B: design pages, their history and revert.

async function readTemplates(root: string): Promise<TemplateInfo[]> {
	const out: TemplateInfo[] = [];
	for (const id of ALL_TEMPLATE_IDS) {
		const read = await readContentText(root, `content/templates/${id}.md`);
		const parsed = "text" in read ? parseDocument(read.text) : null;
		const order = parsed?.ok ? parsed.meta.get("order") : null;
		out.push({
			id,
			title: parsed?.ok ? String(parsed.meta.get("title") ?? id) : id,
			order: typeof order === "number" && Number.isInteger(order) ? order : 100,
		});
	}
	// Picker order: design sections, then production pages, the free page last.
	return out.sort(
		(a, b) =>
			Number(a.id === "free") - Number(b.id === "free") || a.order - b.order,
	);
}

const EXTRA_TEMPLATES = new Set<string>(EXTRA_TEMPLATE_IDS);

export async function pagesView(slug: string) {
	const root = contentRoot();
	const [pages, settings, templates] = await Promise.all([
		listPages(root, slug),
		readGameSettings(root, slug),
		readTemplates(root),
	]);
	const locks = new Set(settings?.settings.locks ?? []);
	return {
		pages: pages.map((page) => ({ ...page, locked: locks.has(page.id) })),
		templates,
		missing: missingSections(
			pages,
			templates.filter((template) => !EXTRA_TEMPLATES.has(template.id)),
		),
		mode: settings?.settings.mode ?? null,
	};
}

/** One page: raw text (for byte-exact editing), parsed front matter and body, sha256. */
export async function pageDocView(slug: string, pageId: string) {
	if (!isPageId(pageId)) return { found: false as const, pageId };
	const doc = await readDoc(contentRoot(), slug, pageId);
	if (!doc) return { found: false as const, pageId };
	if (doc.error !== null)
		return {
			found: true as const,
			pageId,
			path: doc.path,
			error: doc.error,
			text: "",
			sha256: null,
			title: pageId,
			template: "free",
			order: 0,
			tags: [] as string[],
			body: "",
		};
	const parsed = parseDocument(doc.text);
	const meta = parsed.ok ? parsed.meta : new Map<string, unknown>();
	const tags = meta.get("tags");
	return {
		found: true as const,
		pageId,
		path: doc.path,
		error: parsed.ok ? null : parsed.error,
		text: doc.text,
		sha256: doc.sha256,
		title: String(meta.get("title") ?? pageId),
		template: String(meta.get("template") ?? "free"),
		order: Number(meta.get("order") ?? 0),
		tags: Array.isArray(tags) ? tags.map(String) : [],
		body: parsed.ok ? parsed.body : doc.text,
	};
}

/**
 * The page's git history, newest first, plus a "pending commit" entry when
 * the working tree differs from HEAD. Who made each commit comes from the
 * committer's message marker (changes/classify.ts); pending changes are an
 * owner save waiting for the committer when the app asked for a commit of
 * this path, otherwise an edit made directly in the checkout.
 */
export async function pageHistory(slug: string, pageId: string) {
	if (!isPageId(pageId))
		return { path: null, entries: [], pending: null, error: null };
	const root = contentRoot();
	const path = docPath(slug, pageId);
	let error: string | null = null;
	let commits: Awaited<ReturnType<typeof gitLog>> = [];
	try {
		commits = await gitLog(root, [path], { limit: 50 });
	} catch (caught) {
		error = caught instanceof Error ? caught.message : "git failed";
	}
	const actors = await actorsFor(root, commits);
	const entries = commits.map((commit) => ({
		sha: commit.sha,
		parent: commit.parents[0] ?? null,
		subject: commit.subject,
		authorName: commit.authorName,
		committedAt: commit.committedAt,
		status: changeStatus(
			commit.files.find((f) => f.path === path)?.status ?? "M",
		),
		actor: actors.get(commit.sha) ?? { kind: "agent" as const, name: null },
	}));
	let pending: {
		requested: boolean;
		status: "added" | "modified" | "deleted";
	} | null = null;
	try {
		const found = (await pendingChanges(root, env.COMMIT_REQUEST_DIR)).find(
			(file) => file.path === path,
		);
		if (found) pending = { requested: found.requested, status: found.status };
	} catch {
		pending = null;
	}
	return { path, entries, pending, error };
}

export const save = (input: SavePageInput) =>
	runOwner((ctx) => savePage(ctx, input));
export const create = (input: {
	slug: string;
	template: string;
	pageId?: string;
	title?: string;
}) => runOwner((ctx) => createPageFromTemplate(ctx, input));
export const remove = (input: {
	slug: string;
	pageId: string;
	expectedSha256?: string | undefined;
}) => runOwner((ctx) => deletePage(ctx, input));
export const reorder = (input: { slug: string; pageIds: string[] }) =>
	runOwner((ctx) => reorderPages(ctx, input));
export const revert = (input: {
	slug: string;
	docId: string;
	rev: string;
	expectedSha256?: string | null | undefined;
}) => runOwner((ctx) => revertDocument(ctx, input));
