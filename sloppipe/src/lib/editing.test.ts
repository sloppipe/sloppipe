import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseDocument, patchDocument } from "#/server/content/pyjson";
import { REPO } from "#/server/content/testing/scratch";
import { joinDocument, splitDocument } from "./document-text";
import { lineDiff } from "./line-diff";
import { applyFormat, continueList } from "./markdown-edit";

// The page editor must hand back every byte it was given until the owner
// edits something: split/join and the server's front-matter patch are exact
// for every template and every seed page in the repo, plus edge cases.

// A directory that is absent (a checkout without any game plans) is skipped.
async function listDir(dir: string): Promise<string[]> {
	try {
		return await readdir(join(REPO, dir));
	} catch {
		return [];
	}
}

async function contentFiles(): Promise<[string, string][]> {
	const dirs = ["content/templates"];
	for (const game of await listDir("content/games"))
		dirs.push(`content/games/${game}/pages`);
	const out: [string, string][] = [];
	for (const dir of dirs)
		for (const name of await listDir(dir))
			out.push([
				`${dir}/${name}`,
				await readFile(join(REPO, dir, name), "utf8"),
			]);
	return out;
}

const EDGE = [
	"",
	"no front matter\n",
	"---\n",
	'---\ntitle: "x"\n---',
	'---\ntitle: "x"\n---\n',
	'---\ntitle: "x"\n\n---\n\n\n<!-- comment -->\n\n',
	'---\ntitle: "Ünï 🦀"\ntags: ["a","b"]\n---\n  indented\n\ttab\nno final newline',
	"---\nnot closed\n",
];

describe("markdown round trip", () => {
	it("split and join return the file byte for byte", async () => {
		for (const [path, text] of [
			...(await contentFiles()),
			...EDGE.map((t, i) => [`edge-${i}`, t] as [string, string]),
		]) {
			const parts = splitDocument(text);
			expect(joinDocument(parts), path).toBe(text);
			const parsed = parseDocument(text);
			if (parsed.ok) expect(parts.body, path).toBe(parsed.body);
		}
	});

	it("an unchanged save re-renders nothing (the server patch is a no-op)", async () => {
		for (const [path, text] of [
			...(await contentFiles()),
			["edge", EDGE[6] as string] as [string, string],
		]) {
			const parsed = parseDocument(text);
			if (!parsed.ok) continue;
			const same = Object.fromEntries(parsed.meta);
			expect(patchDocument(text, same, parsed.body), path).toBe(text);
			expect(patchDocument(text, {}), path).toBe(text);
		}
	});

	it("a changed key re-renders the block the way the CLI does", () => {
		const text = '---\ntitle: "x"\ntags: ["a","b"]\n---\nbody\n';
		expect(patchDocument(text, { title: "y" })).toBe(
			'---\ntitle: "y"\ntags: ["a", "b"]\n---\nbody\n',
		);
		expect(patchDocument(text, { tags: undefined }, "new\n")).toBe(
			'---\ntitle: "x"\n---\nnew\n',
		);
	});
});

describe("toolbar operations", () => {
	const at = (text: string, start: number, end = start) => ({
		text,
		start,
		end,
	});

	it("wraps and unwraps inline formatting", () => {
		const bold = applyFormat(at("make this bold", 10, 14), "bold");
		expect(bold.text).toBe("make this **bold**");
		expect(applyFormat(bold, "bold").text).toBe("make this bold");
		expect(applyFormat(at("x", 1), "italic")).toEqual({
			text: "x_italic_",
			start: 2,
			end: 8,
		});
		expect(applyFormat(at("a\nb", 0, 3), "code").text).toBe("```\na\nb\n```");
	});

	it("prefixes and toggles whole lines", () => {
		const list = applyFormat(at("one\ntwo", 0, 7), "bullet");
		expect(list.text).toBe("- one\n- two");
		expect(applyFormat(list, "bullet").text).toBe("one\ntwo");
		expect(applyFormat(at("a\nb", 0, 3), "number").text).toBe("1. a\n2. b");
		expect(applyFormat(at("- a", 1), "task").text).toBe("- [ ] a");
		expect(applyFormat(at("Title", 2), "heading").text).toBe("## Title");
	});

	it("links the selection, or labels a selected URL", () => {
		expect(applyFormat(at("see docs", 4, 8), "link").text).toBe(
			"see [docs](https://)",
		);
		expect(applyFormat(at("https://example.org", 0, 19), "link").text).toBe(
			"[link](https://example.org)",
		);
	});

	it("continues and ends lists on Enter", () => {
		expect(continueList(at("- a", 3))?.text).toBe("- a\n- ");
		expect(continueList(at("3. c", 4))?.text).toBe("3. c\n4. ");
		expect(continueList(at("- [x] done", 10))?.text).toBe("- [x] done\n- [ ] ");
		expect(continueList(at("- ", 2))?.text).toBe("");
		expect(continueList(at("plain", 5))).toBeNull();
	});
});

describe("line diff", () => {
	it("counts changes and folds long unchanged runs", () => {
		const before = Array.from({ length: 20 }, (_, i) => `line ${i}`)
			.join("\n")
			.concat("\n");
		const after = before.replace("line 10\n", "line ten\n");
		const diff = lineDiff(before, after, 2);
		expect(diff).toMatchObject({ added: 1, removed: 1, same: false });
		expect(diff.rows[0]).toEqual({ kind: "fold", count: 8 });
		expect(diff.rows.filter((row) => row.kind === "same")).toHaveLength(4);
		expect(diff.rows.at(-1)).toEqual({ kind: "fold", count: 7 });
		expect(lineDiff("a\n", "a\n").same).toBe(true);
		expect(lineDiff("", "new\n")).toMatchObject({ added: 1, removed: 0 });
	});
});
