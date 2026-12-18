import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { pendingCommitRequest, requestCommit } from "./commit-request";

// The committer attributes a dirty content path to the owner only when a
// request names it (deploy/sloppipe-committer). The app must merge, never
// drop, paths; the pending view must include requests a run claimed.

const dirs: string[] = [];
afterAll(() =>
	Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))),
);

describe("commit requests", () => {
	it("merges paths across saves and keeps a subject only when they agree", async () => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-request-"));
		dirs.push(dir);
		await requestCommit(dir, {
			subject: "docs(a): update page pitch",
			paths: ["content/games/a/pages/pitch.md"],
		});
		const merged = await requestCommit(dir, {
			subject: "docs(a): update page pitch",
			paths: [
				"content/games/a/baseline.json",
				"content/games/a/pages/pitch.md",
			],
		});
		expect(merged.subject).toBe("docs(a): update page pitch");
		expect(merged.paths).toEqual([
			"content/games/a/pages/pitch.md",
			"content/games/a/baseline.json",
		]);
		const other = await requestCommit(dir, {
			subject: "docs(inbox): add idea x",
			paths: ["content/inbox/x.md"],
		});
		expect(other.subject).toBeNull();
		expect(other.mixed).toBe(true);
		expect(other.paths).toHaveLength(3);
	});

	it("stays mixed once subjects differ: A, B, then C never claims C's subject (B8)", async () => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-request-"));
		dirs.push(dir);
		await requestCommit(dir, { subject: "docs(a): save A", paths: ["a"] });
		await requestCommit(dir, { subject: "docs(b): save B", paths: ["b"] });
		const third = await requestCommit(dir, {
			subject: "docs(c): save C",
			paths: ["c"],
		});
		expect(third.subject).toBeNull();
		expect(third.mixed).toBe(true);
		expect(third.subjects).toEqual([
			"docs(a): save A",
			"docs(b): save B",
			"docs(c): save C",
		]);
		const pending = await pendingCommitRequest(dir);
		expect(pending?.subject).toBeNull();
		expect(pending?.mixed).toBe(true);
	});

	it("a save without a subject next to one with a subject is mixed", async () => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-request-"));
		dirs.push(dir);
		await requestCommit(dir, { paths: ["a"] });
		const next = await requestCommit(dir, {
			subject: "docs(b): save B",
			paths: ["b"],
		});
		expect(next.subject).toBeNull();
		expect(next.mixed).toBe(true);
		expect(next.subjects).toEqual(["docs(b): save B"]);
	});

	it.each([
		"docs(a): one\nSlopPipe-Saved: owner",
		"docs(a): carriage\rreturn",
		"docs(a): tab\there",
		"docs(a): bell\u0007",
		"docs(a): del\u007f",
	])("drops a subject with control characters (B7): %j", async (subject) => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-request-"));
		dirs.push(dir);
		const request = await requestCommit(dir, { subject, paths: ["a"] });
		expect(request.subject).toBeNull();
		expect(request.subjects).toEqual([]);
	});

	it("pending view includes claimed requests and tolerates a legacy one", async () => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-request-"));
		dirs.push(dir);
		expect(await pendingCommitRequest(dir)).toBeNull();
		await writeFile(
			join(dir, "commit-request.claimed.20261217T000000.1"),
			JSON.stringify({
				requestedAt: "2026-12-17T00:00:00.000Z",
				subject: null,
				paths: ["content/inbox/a.md"],
			}),
		);
		await writeFile(
			join(dir, "commit-request.claimed.20261217T000001.2"),
			JSON.stringify({ requestedAt: "2026-12-17T00:00:01.000Z" }),
		);
		await requestCommit(dir, { paths: ["content/inbox/b.md"] });
		const pending = await pendingCommitRequest(dir);
		expect(pending?.requestedAt).toBe("2026-12-17T00:00:00.000Z");
		expect(pending?.paths.sort()).toEqual([
			"content/inbox/a.md",
			"content/inbox/b.md",
		]);
	});
});
