import { describe, expect, it } from "vitest";
import {
	formatContentJson,
	parseFrontMatter,
	serialiseFrontMatter,
} from "./frontmatter";
import { kindOf, locate, slugify } from "./layout";

describe("front matter (CONTENT.md section 2)", () => {
	const text =
		'---\ntitle: "A crab"\ncreated: "2026-12-17T19:03:00Z"\ntags: ["puzzle"]\nconcept: null\n\norder: 10\n---\nBody\n---\nnot front matter\n';
	it("parses key: <JSON> lines and keeps the body byte for byte", () => {
		const doc = parseFrontMatter(text);
		expect(doc.data).toEqual({
			title: "A crab",
			created: "2026-12-17T19:03:00Z",
			tags: ["puzzle"],
			concept: null,
			order: 10,
		});
		expect(doc.body).toBe("Body\n---\nnot front matter\n");
		expect(doc.problems).toEqual([]);
	});
	it("round-trips", () => {
		const doc = parseFrontMatter(text);
		expect(parseFrontMatter(serialiseFrontMatter(doc.data, doc.body))).toEqual({
			...doc,
		});
		expect(serialiseFrontMatter({ title: "Pitch", order: 10 }, "x\n")).toBe(
			'---\ntitle: "Pitch"\norder: 10\n---\nx\n',
		);
	});
	it("reports bare YAML strings and bad keys instead of failing", () => {
		const doc = parseFrontMatter("---\ntitle: Pitch\nBad: 1\n---\nb");
		expect(doc.data.title).toBe("Pitch");
		expect(doc.problems.length).toBe(2);
	});
	it("treats files without a block as body", () => {
		expect(parseFrontMatter("# Hi\n")).toMatchObject({
			hasFrontMatter: false,
			body: "# Hi\n",
		});
	});
	it("formats JSON with 2 spaces, a trailing newline and non-ASCII as-is", () => {
		expect(formatContentJson({ contract: 1, title: "Example — Studio" })).toBe(
			'{\n  "contract": 1,\n  "title": "Example — Studio"\n}\n',
		);
	});
});

describe("layout", () => {
	it.each([
		["content/inbox/20261217-a.md", "idea"],
		["content/inbox/files/20261217-a/s.png", "attachment"],
		["content/templates/pitch.md", "template"],
		["content/games/crab/settings.json", "settings"],
		["content/games/crab/baseline.json", "baseline"],
		["content/games/crab/goals.json", "goals"],
		["content/games/crab/pages/pitch.md", "page"],
		["content/games/crab/moodboard/board.json", "moodboard"],
		["content/games/crab/moodboard/files/a.jpg", "reference"],
		["content/games/crab/proposals/20261217-190300-pitch.md", "proposal"],
		["content/games/crab/proposals/decisions.jsonl", "decisions"],
		["content/games/crab/notes/x/y.md", "note"],
		["content/README.md", "readme"],
		["games/crab/docs/brief.md", "other"],
	])("%s is %s", (path, kind) => expect(kindOf(path)).toBe(kind));
	it("extracts slug and id", () => {
		expect(locate("content/games/crab/pages/pitch.md")).toEqual({
			kind: "page",
			slug: "crab",
			id: "pitch",
		});
	});
	it("slugifies like the CLI", () => {
		expect(slugify("A crab that repairs cables!", 40)).toBe(
			"a-crab-that-repairs-cables",
		);
		expect(slugify("---", 40)).toBe("untitled");
		expect(slugify("abc def", 4)).toBe("abc");
	});
});
