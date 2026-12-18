import { describe, expect, it } from "vitest";
import {
	HIT_START,
	HIT_STOP,
	hitTarget,
	prefixQuery,
	searchWords,
	snippetParts,
} from "./search";

describe("search words", () => {
	it("keeps letters and digits, drops tsquery syntax and repeats", () => {
		expect(searchWords("Crab & (cables) | !fix:* crab 'x'")).toEqual([
			"crab",
			"cables",
			"fix",
			"x",
		]);
		expect(searchWords("  ")).toEqual([]);
		expect(searchWords("Señor Ünïcode 16-bit")).toEqual([
			"señor",
			"ünïcode",
			"16",
			"bit",
		]);
	});

	it("caps the number and length of words", () => {
		expect(searchWords("a b c d e f g h i j k")).toHaveLength(8);
		expect(searchWords("x".repeat(90))[0]).toHaveLength(40);
	});

	it("builds an AND of prefixes", () => {
		expect(prefixQuery(["crab", "cab"])).toBe("crab:* & cab:*");
	});
});

describe("hit targets", () => {
	it("opens each kind where it lives", () => {
		expect(hitTarget("content/inbox/20261217-crab.md")).toEqual({
			to: "idea",
			id: "20261217-crab",
		});
		expect(hitTarget("content/games/crab/pages/pitch.md")).toEqual({
			to: "page",
			slug: "crab",
			pageId: "pitch",
		});
		expect(hitTarget("content/games/crab/proposals/20261217-a.md")).toEqual({
			to: "proposal",
			slug: "crab",
			proposalId: "20261217-a",
		});
		expect(hitTarget("content/games/crab/notes/20261217-n.md")).toEqual({
			to: "notes",
			slug: "crab",
		});
		expect(hitTarget("content/games/crab/settings.json")).toEqual({
			to: "game",
			slug: "crab",
		});
		expect(hitTarget("content/games/crab/goals.json")).toEqual({
			to: "goals",
			slug: "crab",
		});
		expect(hitTarget("content/games/crab/moodboard/board.json")).toEqual({
			to: "moodboard",
			slug: "crab",
		});
	});

	it("shows nothing for owner files, templates and files outside content", () => {
		for (const path of [
			"content/games/crab/baseline.json",
			"content/games/crab/proposals/decisions.jsonl",
			"content/templates/pitch.md",
			"content/README.md",
			"platforms/x/README.md",
		])
			expect(hitTarget(path)).toBeNull();
	});
});

describe("snippets", () => {
	it("splits a headline into plain parts with the matches marked", () => {
		expect(
			snippetParts(
				`## Core loop\nSolder the ${HIT_START}cables${HIT_STOP} and <b>run</b>`,
				false,
			),
		).toEqual([
			{ text: " Core loop Solder the ", hit: false },
			{ text: "cables", hit: true },
			{ text: " and <b>run</b>", hit: false },
		]);
	});

	it("reads a JSON document as words", () => {
		expect(
			snippetParts(`{"title": "Ship the ${HIT_START}demo${HIT_STOP}",`, true)
				.map((part) => part.text)
				.join(""),
		).toBe(" title : Ship the demo ");
	});
});
