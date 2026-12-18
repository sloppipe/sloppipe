import { describe, expect, it } from "vitest";
import { globToRegExp, matchesGlob } from "./glob";
import { staticPrefix } from "./walk";

describe("matchesGlob", () => {
	it.each([
		["ideas/**", "ideas/a.md", true],
		["ideas/**", "ideas/a/b/c.md", true],
		["ideas/**", "ideas", false],
		["ideas/**", "ideasx/a.md", false],
		["games/*/sloppipe/**", "games/kindle/sloppipe/a.md", true],
		["games/*/sloppipe/**", "games/a/b/sloppipe/x.md", false],
		["**/.git/**", ".git/config", true],
		["**/.git/**", "a/b/.git/HEAD", true],
		["**/.env*", ".env", true],
		["**/.env*", "a/.env.local", true],
		["*.md", "a.md", true],
		["*.md", "a/b.md", false],
		["a?c", "abc", true],
		["a.c", "abc", false],
	])("%s vs %s -> %s", (glob, path, expected) => {
		expect(matchesGlob(path, glob)).toBe(expected);
	});

	it("rejects absolute and partial-** globs", () => {
		expect(() => globToRegExp("/abs/**")).toThrow();
		expect(() => globToRegExp("a/b**/c")).toThrow();
	});

	it("finds the static prefix to walk", () => {
		expect(staticPrefix("ideas/**")).toBe("ideas");
		expect(staticPrefix("games/*/sloppipe/**")).toBe("games");
		expect(staticPrefix("**/x")).toBe("");
		expect(staticPrefix("docs/README.md")).toBe("docs");
	});
});
