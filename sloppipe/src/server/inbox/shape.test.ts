import { describe, expect, it } from "vitest";
import {
	filterIdeas,
	type IdeaRow,
	shapeIdea,
	suggestSlug,
	tagCounts,
} from "./shape";

const idea = (id: string, meta: Record<string, unknown>, body = ""): IdeaRow =>
	shapeIdea({
		id,
		meta: {
			title: id,
			status: "new",
			created: "2026-12-17T10:00:00Z",
			...meta,
		} as never,
		body,
		error: null,
	});

const rows: IdeaRow[] = [
	idea(
		"20261215-old",
		{ created: "2026-12-15T09:00:00Z", tags: ["puzzle"] },
		"Crabs fix cables",
	),
	idea(
		"20261217-new",
		{ created: "2026-12-17T09:00:00Z", tags: ["puzzle", "crab"] },
		"Purple grass",
	),
	idea(
		"20261216-shelved",
		{ created: "2026-12-16T09:00:00Z", status: "archived", tags: ["crab"] },
		"Old thing",
	),
	idea(
		"20261217-also",
		{
			created: "2026-12-17T09:00:00Z",
			status: "promoted",
			concept: "crab-fix",
		},
		"Same day",
	),
];

describe("filterIdeas", () => {
	it("lists active ideas newest first, ties by id descending", () => {
		expect(filterIdeas(rows, {}).map((i) => i.id)).toEqual([
			"20261217-new",
			"20261217-also",
			"20261215-old",
		]);
	});
	it("status views: archived only, and all", () => {
		expect(filterIdeas(rows, { show: "archived" }).map((i) => i.id)).toEqual([
			"20261216-shelved",
		]);
		expect(filterIdeas(rows, { show: "all" })).toHaveLength(4);
	});
	it("filters by tag within the status view", () => {
		expect(filterIdeas(rows, { tag: "crab" }).map((i) => i.id)).toEqual([
			"20261217-new",
		]);
		expect(
			filterIdeas(rows, { tag: "crab", show: "all" }).map((i) => i.id),
		).toEqual(["20261217-new", "20261216-shelved"]);
	});
	it("searches title, body and tags (every word, any case, partial words)", () => {
		expect(filterIdeas(rows, { q: "CABLES crab" }).map((i) => i.id)).toEqual([
			"20261215-old",
		]);
		expect(filterIdeas(rows, { q: "purp" }).map((i) => i.id)).toEqual([
			"20261217-new",
		]);
		expect(filterIdeas(rows, { q: "nothing here" })).toEqual([]);
	});
	it("adds ids the index store matched", () => {
		const hits = new Set(["20261215-old"]);
		expect(
			filterIdeas(rows, { q: "zzz", indexed: hits }).map((i) => i.id),
		).toEqual(["20261215-old"]);
	});
});

describe("tagCounts", () => {
	it("counts over the status view, most used first", () => {
		expect(tagCounts(rows)).toEqual([
			{ tag: "puzzle", count: 2 },
			{ tag: "crab", count: 1 },
		]);
		expect(tagCounts(rows, "archived")).toEqual([{ tag: "crab", count: 1 }]);
	});
});

describe("thumbnails and slugs", () => {
	it("thumbnails are the first three drawable images (not HEIC, audio or PDF)", () => {
		const row = idea("20261217-pics", {
			attachments: [
				{
					file: "content/inbox/files/x/a.heic",
					bytes: 1,
					media_type: "image/heic",
				},
				{
					file: "content/inbox/files/x/b.png",
					bytes: 1,
					media_type: "image/png",
				},
				{
					file: "content/inbox/files/x/c.mp3",
					bytes: 1,
					media_type: "audio/mpeg",
				},
				{
					file: "content/inbox/files/x/d.jpg",
					bytes: 1,
					media_type: "image/jpeg",
				},
				{
					file: "content/inbox/files/x/e.pdf",
					bytes: 1,
					media_type: "application/pdf",
				},
				{
					file: "content/inbox/files/x/f.webp",
					bytes: 1,
					media_type: "image/webp",
				},
				{
					file: "content/inbox/files/x/g.gif",
					bytes: 1,
					media_type: "image/gif",
				},
			],
		});
		expect(row.idea.thumbs).toEqual([
			"content/inbox/files/x/b.png",
			"content/inbox/files/x/d.jpg",
			"content/inbox/files/x/f.webp",
		]);
		expect(row.idea.attachments.map((a) => a.kind)).toEqual([
			"image",
			"image",
			"audio",
			"image",
			"pdf",
			"image",
			"image",
		]);
	});
	it("suggests a free slug that fits the contract", () => {
		expect(suggestSlug("A crab that repairs cables", new Set())).toBe(
			"a-crab-that-repairs-cables",
		);
		expect(suggestSlug("A crab", new Set(["a-crab", "a-crab-2"]))).toBe(
			"a-crab-3",
		);
		expect(suggestSlug("!!", new Set())).toBe("new-concept");
		expect(suggestSlug("x".repeat(80), new Set())).toMatch(
			/^[a-z0-9][a-z0-9-]{1,40}$/,
		);
	});
});
