import { describe, expect, it } from "vitest";
import {
	missingSections,
	movePage,
	moveTo,
	orderPages,
	standardTemplates,
	type TemplateInfo,
} from "./sections";

const templates: TemplateInfo[] = [
	{ id: "free", title: "Free page", order: 100 },
	{ id: "mechanics", title: "Mechanics", order: 30 },
	{ id: "pitch", title: "Pitch", order: 10 },
	{ id: "pillars", title: "Pillars", order: 20 },
	{ id: "story", title: "Story and characters", order: 40 },
	{ id: "levels", title: "Levels", order: 50 },
	{ id: "art-direction", title: "Art direction", order: 60 },
	{ id: "audio-direction", title: "Audio direction", order: 70 },
];

describe("page order", () => {
	it("sorts by order, then id", () => {
		const pages = [
			{ id: "zeta", template: "free", order: 20 },
			{ id: "alpha", template: "free", order: 20 },
			{ id: "pitch", template: "pitch", order: 10 },
			{ id: "late", template: "free", order: 80 },
		];
		expect(orderPages(pages).map((p) => p.id)).toEqual([
			"pitch",
			"alpha",
			"zeta",
			"late",
		]);
	});

	it("lists the standard sections in template order, without the free page", () => {
		expect(standardTemplates(templates).map((t) => t.id)).toEqual([
			"pitch",
			"pillars",
			"mechanics",
			"story",
			"levels",
			"art-direction",
			"audio-direction",
		]);
	});
});

describe("missing sections", () => {
	it("reports every standard section for a game with no pages", () => {
		expect(missingSections([], templates)).toHaveLength(7);
	});

	it("counts a page made from the template or carrying its id", () => {
		const pages = [
			{ id: "pitch", template: "pitch", order: 10 },
			{ id: "boss-ideas", template: "mechanics", order: 30 },
			{ id: "levels", template: "free", order: 90 },
		];
		expect(missingSections(pages, templates).map((t) => t.id)).toEqual([
			"pillars",
			"story",
			"art-direction",
			"audio-direction",
		]);
	});

	it("free pages never cover a section", () => {
		const pages = [{ id: "notes-1", template: "free", order: 10 }];
		expect(missingSections(pages, templates)).toHaveLength(7);
	});
});

describe("movePage", () => {
	it("moves one place up or down and clamps at the ends", () => {
		const ids = ["a", "b", "c"];
		expect(movePage(ids, "b", -1)).toEqual(["b", "a", "c"]);
		expect(movePage(ids, "b", 1)).toEqual(["a", "c", "b"]);
		expect(movePage(ids, "a", -1)).toEqual(["a", "b", "c"]);
		expect(movePage(ids, "c", 5)).toEqual(["a", "b", "c"]);
		expect(movePage(ids, "x", 1)).toEqual(ids);
	});
});

describe("moveTo", () => {
	it("drops an id at a position", () => {
		expect(moveTo(["a", "b", "c", "d"], "d", 1)).toEqual(["a", "d", "b", "c"]);
		expect(moveTo(["a", "b", "c", "d"], "a", 3)).toEqual(["b", "c", "d", "a"]);
		expect(moveTo(["a", "b"], "a", 9)).toEqual(["b", "a"]);
	});
});
