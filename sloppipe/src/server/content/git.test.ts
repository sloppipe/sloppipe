import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	assertRev,
	GitError,
	gitBranch,
	gitDiff,
	gitHead,
	gitLog,
	gitShowFile,
	runGit,
} from "./git";

let root: string;
const shas: string[] = [];

function git(...args: string[]) {
	// Uses the host's configured identity so the host's git hooks accept it.
	return execFileSync("git", ["-C", root, ...args], {
		encoding: "utf8",
	}).trim();
}

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "sloppipe-git-"));
	git("init", "-q", "-b", "main");
	await mkdir(join(root, "content/inbox"), { recursive: true });
	await writeFile(join(root, "content/inbox/a.md"), "one\n");
	await writeFile(join(root, "other.txt"), "x\n");
	git("add", "-A");
	git("commit", "-q", "-m", "docs(content): add idea");
	shas.push(git("rev-parse", "HEAD"));
	await writeFile(join(root, "content/inbox/a.md"), "two\n");
	git("commit", "-q", "-am", "docs(content): edit idea");
	shas.push(git("rev-parse", "HEAD"));
	await writeFile(join(root, "other.txt"), "y\n");
	git("commit", "-q", "-am", "chore: unrelated");
	shas.push(git("rev-parse", "HEAD"));
});
afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("read-only git layer", () => {
	it("reports head and branch", async () => {
		expect(await gitHead(root)).toBe(shas[2]);
		expect(await gitBranch(root)).toBe("main");
	});

	it("logs only commits that touched the content paths", async () => {
		const log = await gitLog(root, [], { globs: ["content/**"] });
		expect(log.map((c) => c.subject)).toEqual([
			"docs(content): edit idea",
			"docs(content): add idea",
		]);
		expect(log[0]?.files).toEqual([
			{ status: "M", path: "content/inbox/a.md" },
		]);
	});

	it("logs since a marker", async () => {
		const log = await gitLog(root, ["content/inbox/a.md"], { since: shas[0] });
		expect(log.map((c) => c.sha)).toEqual([shas[1]]);
	});

	it("shows a file at a revision, null when absent", async () => {
		expect(
			await gitShowFile(root, shas[0] as string, "content/inbox/a.md"),
		).toBe("one\n");
		expect(
			await gitShowFile(root, shas[0] as string, "content/inbox/none.md"),
		).toBeNull();
	});

	it("diffs two revisions limited to paths", async () => {
		const diff = await gitDiff(root, shas[0] as string, shas[2] as string, [
			"content",
		]);
		expect(diff).toContain("-one");
		expect(diff).toContain("+two");
		expect(diff).not.toContain("other.txt");
	});

	it("treats paths literally (no pathspec magic from callers)", async () => {
		expect(await gitLog(root, [":(glob)**"])).toEqual([]);
	});

	it("refuses write and network subcommands", async () => {
		for (const sub of [
			"commit",
			"add",
			"push",
			"fetch",
			"checkout",
			"reset",
			"stash",
			"gc",
			"config",
			"update-index",
			"status",
		])
			await expect(runGit(root, [sub])).rejects.toBeInstanceOf(GitError);
	});

	it("refuses revisions that could be options or ranges", () => {
		for (const rev of [
			"--output=/tmp/x",
			"-p",
			"HEAD..x",
			"main",
			"@{-1}",
			"a b",
		])
			expect(() => assertRev(rev)).toThrow(GitError);
		expect(assertRev("HEAD~2")).toBe("HEAD~2");
	});

	it("never takes the index lock while reading", async () => {
		await writeFile(join(root, "content/inbox/a.md"), "dirty\n");
		await gitLog(root, [], { globs: ["content/**"] });
		await gitDiff(root, shas[0] as string, shas[1] as string);
		await expect(stat(join(root, ".git/index.lock"))).rejects.toThrow();
	});
});
