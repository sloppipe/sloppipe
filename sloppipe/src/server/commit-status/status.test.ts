import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	type CommitServiceView,
	commitIssues,
	readCommitStatus,
	STATUS_FILE,
} from "./status";

// The banner must speak up for each condition of review findings 7 and 10
// and stay hidden when the committer is healthy.

const dirs: string[] = [];
afterAll(() =>
	Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))),
);

const NOW = Date.parse("2026-12-18T12:00:00Z");

function healthy(): Record<string, unknown> {
	return {
		version: 1,
		startedAt: "2026-12-18T11:55:00Z",
		finishedAt: "2026-12-18T11:55:01Z",
		result: "ok",
		reason: null,
		detail: null,
		branch: "main",
		expectedBranch: "main",
		onBranch: true,
		head: "a".repeat(40),
		commits: [{ sha: "b".repeat(40), kind: "owner", subject: "docs(x): y" }],
		push: { result: "ok", remote: "origin", ahead: 1 },
		validate: { result: "ok", errors: 0, warnings: 0, first: [] },
		planCheck: { result: "ok", games: [] },
		pendingProposals: { total: 0, games: [] },
		cli: { source: "HEAD", rootOverride: true },
	};
}

async function view(data: unknown): Promise<CommitServiceView> {
	const dir = await mkdtemp(join(tmpdir(), "sloppipe-status-"));
	dirs.push(dir);
	await writeFile(join(dir, STATUS_FILE), JSON.stringify(data));
	return readCommitStatus(dir);
}

const kinds = (v: CommitServiceView) =>
	commitIssues(v, NOW).map((issue) => issue.kind);

describe("commit service status", () => {
	it("a healthy recent run shows nothing", async () => {
		const v = await view(healthy());
		expect(v.state).toBe("ok");
		expect(commitIssues(v, NOW)).toEqual([]);
	});

	it("missing, unreadable or symlinked status files say so", async () => {
		const dir = await mkdtemp(join(tmpdir(), "sloppipe-status-"));
		dirs.push(dir);
		expect(kinds(await readCommitStatus(dir))).toEqual(["stale"]);
		expect((await view({ version: 2 })).state).toBe("unreadable");
		await writeFile(join(dir, "elsewhere.json"), JSON.stringify(healthy()));
		await symlink(join(dir, "elsewhere.json"), join(dir, STATUS_FILE));
		expect((await readCommitStatus(dir)).state).toBe("unreadable");
	});

	it("flags a run older than 30 minutes", async () => {
		expect(
			kinds(await view({ ...healthy(), finishedAt: "2026-12-18T11:29:00Z" })),
		).toEqual(["stale"]);
	});

	it("flags a failed run, a failed push and a checkout off main", async () => {
		expect(
			kinds(
				await view({
					...healthy(),
					result: "failed",
					reason: "validate",
					detail: "validate failed; nothing committed",
				}),
			),
		).toEqual(["failed"]);
		const push = await view({
			...healthy(),
			result: "failed",
			reason: "push",
			push: { result: "failed", remote: "origin", ahead: 3 },
		});
		expect(kinds(push)).toEqual(["push"]);
		expect(commitIssues(push, NOW)[0]?.tip).toContain("3 ahead of origin");
		const side = await view({
			...healthy(),
			result: "skipped",
			reason: "not-on-branch",
			branch: "work/x",
			onBranch: false,
		});
		expect(commitIssues(side, NOW)[0]?.text).toBe(
			"Checkout is on work/x, not main",
		);
	});

	it("names each game with plan-check violations", async () => {
		const issues = commitIssues(
			await view({
				...healthy(),
				planCheck: {
					result: "failed",
					games: [
						{
							slug: "crab-fix",
							mode: "strict",
							violations: [
								{
									path: "content/games/crab-fix/pages/pitch.md",
									rule: "strict",
									detail: "pitch changed since the owner's last save",
								},
							],
						},
					],
				},
			}),
			NOW,
		);
		expect(issues).toEqual([
			expect.objectContaining({
				kind: "plancheck",
				slug: "crab-fix",
				text: "crab-fix: 1 plan-check violation",
			}),
		]);
	});
});
