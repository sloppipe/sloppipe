import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { WRITE_GLOBS } from "./allowlist";
import { canRead, canWrite } from "./paths";

const pathspecFile = new URL(
	"../../../deploy/content-pathspecs",
	import.meta.url,
);

function pathspecLines() {
	return readFileSync(pathspecFile, "utf8")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("#"));
}

describe("allowlist and committer pathspecs agree", () => {
	it("each pathspec dir/ is exactly a WRITE_GLOBS dir/**", () => {
		const lines = pathspecLines();
		for (const line of lines) expect(line).toMatch(/^[a-z0-9][a-z0-9/_-]*\/$/);
		expect(lines.map((line) => `${line}**`)).toEqual([...WRITE_GLOBS]);
	});
});

describe("write allowlist", () => {
	it.each([
		"content/inbox/20261217-a-crab.md",
		"content/inbox/files/20261217-a-crab/sketch.png",
		"content/games/crab-fix/pages/pitch.md",
		"content/games/pocket-garden/pages/pitch.md", // planning content for a protected game is fine
		"content/games/crab-fix/moodboard/board.json",
	])("allows %s", (path) => expect(canWrite(path)).toBe(true));

	it.each([
		"games/pocket-garden/src/main.c", // the protected kit game itself
		"games/crab-fix/docs/brief.md",
		"platforms/phaser/kit.json",
		"sloppipe/src/env.ts",
		"gametime",
		"tests/cli/test.sh",
		"content/.env",
		"content/inbox/.git/config",
		"README.md",
		"contentx/a.md",
	])("refuses %s", (path) => expect(canWrite(path)).toBe(false));
});

describe("read denylist", () => {
	it.each([
		".git/config",
		"games/x/.env.local",
		"a/private/b.txt",
		".claude/worktrees/x/a.md",
	])("refuses %s", (path) => expect(canRead(path)).toBe(false));
	it.each([
		"docs/CHOOSING.md",
		"platforms/phaser/status.json",
		".cache/scratch/x/result.json",
	])("allows %s", (path) => expect(canRead(path)).toBe(true));
});
