import {
	fileName,
	type MediaKind,
	mediaKind,
	showsAsImage,
} from "#/components/moodboard/media";
import type { Json } from "#/lib/json";
import { slugify } from "../content/layout";

// Area A: shaping the idea inbox for the UI. Pure: list rows, search,
// tag/status filters and thumbnail choice. The files stay the source of truth.

export interface IdeaAttachment {
	file: string;
	name: string;
	bytes: number;
	media_type: string;
	kind: MediaKind;
	/** The browser can draw it as an image (not HEIC/HEIF). */
	thumbable: boolean;
}

export interface InboxIdea {
	id: string;
	title: string;
	status: string;
	created: string;
	author: string;
	tags: string[];
	links: string[];
	concept: string | null;
	attachments: IdeaAttachment[];
	/** Up to three image attachments to show as thumbnails. */
	thumbs: string[];
	excerpt: string;
	error: string | null;
}

/** An idea plus the full text it is searched on (never sent to the browser). */
export interface IdeaRow {
	idea: InboxIdea;
	haystack: string;
}

type RawIdea = {
	id: string;
	meta: Record<string, Json>;
	body: string;
	error: string | null;
};

const asStrings = (value: unknown): string[] =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];

export function parseAttachments(meta: Record<string, unknown>) {
	const out: IdeaAttachment[] = [];
	const list = Array.isArray(meta.attachments) ? meta.attachments : [];
	for (const item of list) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const entry = item as Record<string, unknown>;
		const file = typeof entry.file === "string" ? entry.file : "";
		if (!file) continue;
		const mediaType =
			typeof entry.media_type === "string" ? entry.media_type : "";
		out.push({
			file,
			name: fileName(file),
			bytes: typeof entry.bytes === "number" ? entry.bytes : 0,
			media_type: mediaType,
			kind: mediaKind(mediaType, file),
			thumbable: showsAsImage(mediaType, file),
		});
	}
	return out;
}

export function excerptOf(body: string, limit = 160): string {
	const text = body
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/[#>*_`[\]]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function shapeIdea(raw: RawIdea): IdeaRow {
	const meta = raw.meta as Record<string, unknown>;
	const attachments = parseAttachments(meta);
	const idea: InboxIdea = {
		id: raw.id,
		title: typeof meta.title === "string" && meta.title ? meta.title : raw.id,
		status: typeof meta.status === "string" ? meta.status : "new",
		created: typeof meta.created === "string" ? meta.created : "",
		author: typeof meta.author === "string" ? meta.author : "",
		tags: asStrings(meta.tags),
		links: asStrings(meta.links),
		concept: typeof meta.concept === "string" ? meta.concept : null,
		attachments,
		thumbs: attachments
			.filter((attachment) => attachment.thumbable)
			.slice(0, 3)
			.map((attachment) => attachment.file),
		excerpt: excerptOf(raw.body),
		error: raw.error,
	};
	return {
		idea,
		haystack: [
			idea.title,
			idea.tags.join(" "),
			idea.links.join(" "),
			idea.attachments.map((attachment) => attachment.name).join(" "),
			raw.body,
		]
			.join("\n")
			.toLowerCase(),
	};
}

/** Newest first; ties by id, descending. */
export function sortNewest<T extends { created: string; id: string }>(
	items: T[],
): T[] {
	return [...items].sort((a, b) =>
		a.created < b.created
			? 1
			: a.created > b.created
				? -1
				: a.id < b.id
					? 1
					: -1,
	);
}

export type StatusView = "active" | "archived" | "all";

export interface InboxFilter {
	q?: string | undefined;
	tag?: string | undefined;
	show?: StatusView | undefined;
	/** Ids matched by the index store; unioned with the in-memory text match. */
	indexed?: ReadonlySet<string> | null | undefined;
}

export function matchesText(row: IdeaRow, q: string): boolean {
	const words = q.toLowerCase().split(/\s+/).filter(Boolean);
	return words.every((word) => row.haystack.includes(word));
}

export function filterIdeas(rows: IdeaRow[], filter: InboxFilter): InboxIdea[] {
	const q = filter.q?.trim() ?? "";
	const show = filter.show ?? "active";
	return sortNewest(
		rows
			.filter(({ idea }) =>
				show === "all"
					? true
					: show === "archived"
						? idea.status === "archived"
						: idea.status !== "archived",
			)
			.filter(({ idea }) => !filter.tag || idea.tags.includes(filter.tag))
			.filter(
				(row) => !q || filter.indexed?.has(row.idea.id) || matchesText(row, q),
			)
			.map(({ idea }) => idea),
	);
}

/** Tags with counts over the ideas the status view shows. */
export function tagCounts(
	rows: IdeaRow[],
	show: StatusView = "active",
): { tag: string; count: number }[] {
	const counts = new Map<string, number>();
	for (const { idea } of rows) {
		if (show === "active" && idea.status === "archived") continue;
		if (show === "archived" && idea.status !== "archived") continue;
		for (const tag of idea.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
	}
	return [...counts.entries()]
		.map(([tag, count]) => ({ tag, count }))
		.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** A free game slug for a title (2-41 characters, CONTENT.md slug rule). */
export function suggestSlug(title: string, taken: ReadonlySet<string>): string {
	let base = slugify(title, 36);
	if (base === "untitled" || base.length < 2) base = "new-concept";
	let slug = base;
	for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
	return slug;
}
