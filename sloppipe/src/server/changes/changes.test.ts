import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gitLog } from "../content/git";
import {
	createConcept,
	OwnerError,
	revertDocument,
	savePage,
} from "../content/owner";
import {
	cli,
	makeScratch,
	removeScratch,
	testContext,
} from "../content/testing/scratch";
import {
	classifyCommit,
	describePath,
	OWNER_MARKER,
	OWNER_TRAILER,
	OWNER_TRAILER_SINCE,
} from "./classify";
import { buildFeed, countNew, type RawCommit } from "./group";
import {
	actorsFor,
	commitMessages,
	fileVersions,
	pendingChanges,
} from "./repo";

const cleanup: string[] = [];
afterAll(async () => {
	await removeScratch(...cleanup);
});

describe("classifyCommit", () => {
	const ownerBody = `${OWNER_MARKER}\n\n- content/a.md\n\n${OWNER_TRAILER}\n`;
	const after = "2027-01-02T03:04:05Z";
	const before = "2026-12-17T16:00:00Z";

	it("owner when the committer's trailer ends the message", () => {
		expect(
			classifyCommit({
				subject: "docs(x): update page pitch",
				body: ownerBody,
				committedAt: after,
			}),
		).toEqual({ kind: "owner", name: null });
		// git log %B keeps a trailing blank line; CRLF too
		expect(
			classifyCommit({
				subject: "docs(x): y",
				body: `\r\n- a\r\n\r\n${OWNER_TRAILER}\r\n\n`,
			}).kind,
		).toBe("owner");
	});

	it("the old body marker alone is not the owner's after the trailer boundary (B11)", () => {
		expect(
			classifyCommit({
				subject: "docs: agent pretending",
				body: `\n${OWNER_MARKER}\n\n- content/a.md\n`,
				committedAt: after,
			}).kind,
		).toBe("agent");
		expect(
			classifyCommit({
				subject: "docs: no date",
				body: `${OWNER_MARKER}\n`,
			}).kind,
		).toBe("agent");
	});

	it("the old body marker still counts on commits dated before the boundary", () => {
		expect(Date.parse(before)).toBeLessThan(Date.parse(OWNER_TRAILER_SINCE));
		expect(
			classifyCommit({
				subject: "docs(x): update page pitch",
				body: `\n${OWNER_MARKER}\n\n- content/a.md\n`,
				committedAt: before,
			}),
		).toEqual({ kind: "owner", name: null });
	});

	it("a trailer line that is not in the last paragraph, or not exact, does not count", () => {
		for (const body of [
			`${OWNER_TRAILER}\n\n- content/a.md\n`,
			`- content/a.md\n\n- ${OWNER_TRAILER}\n`,
			`- content/a.md\n\nSlopPipe-Saved: owner please\n`,
			`- content/a.md\n\nslopPipe-saved: Owner\n`,
		])
			expect(
				classifyCommit({ subject: "docs: x", body, committedAt: after }).kind,
			).toBe("agent");
	});

	it("agent when there is no trailer, with its name when the message gives one", () => {
		expect(classifyCommit({ subject: "docs: edit pitch", body: "" })).toEqual({
			kind: "agent",
			name: null,
		});
		expect(
			classifyCommit({
				subject: "docs: tweak",
				body: "Edited by agent:builder.\n",
			}),
		).toEqual({ kind: "agent", name: "agent:builder" });
	});

	it("a marker anywhere but the first body line does not count", () => {
		expect(
			classifyCommit({
				subject: "docs: x",
				body: `Notes\n\n${OWNER_MARKER}\n`,
				committedAt: before,
			}).kind,
		).toBe("agent");
	});
});

describe("describePath", () => {
	it("maps paths to kinds, revertible documents and binaries", () => {
		expect(describePath("content/games/g1/pages/pitch.md")).toMatchObject({
			kind: "page",
			slug: "g1",
			docId: "pitch",
			feedKind: "page",
			binary: false,
		});
		expect(describePath("content/games/g1/goals.json").docId).toBe("goals");
		expect(describePath("content/games/g1/baseline.json")).toMatchObject({
			docId: null,
			minor: true,
		});
		expect(
			describePath("content/games/g1/moodboard/files/a.png"),
		).toMatchObject({ binary: true, image: true, feedKind: "moodboard" });
		expect(describePath("content/inbox/20261217-x.md")).toMatchObject({
			slug: null,
			feedKind: "idea",
		});
	});
});

function commit(
	sha: string,
	at: string,
	subject: string,
	files: [string, string][],
	body = "",
	parents: string[] = [`p-${sha}`],
): RawCommit {
	return {
		sha,
		parents,
		subject,
		body,
		authorName: "t",
		committedAt: at,
		files: files.map(([status, path]) => ({ status, path })),
	};
}

const feedCommits: RawCommit[] = [
	commit("c5", "2026-12-17T20:00:00Z", "docs(a): agent edit", [
		["M", "content/games/aa/pages/pitch.md"],
	]),
	commit(
		"c4",
		"2026-12-17T19:00:00Z",
		"docs(bb): update goals",
		[
			["M", "content/games/bb/goals.json"],
			["M", "content/games/bb/baseline.json"],
		],
		`${OWNER_MARKER}\n`,
	),
	commit("c3", "2026-12-17T18:00:00Z", "docs: idea and page", [
		["A", "content/inbox/20261217-x.md"],
		["A", "content/games/aa/pages/levels.md"],
		["A", "content/games/bb/moodboard/files/a.png"],
	]),
	commit(
		"c2",
		"2026-12-17T17:00:00Z",
		"docs(aa): update page pitch",
		[["M", "content/games/aa/pages/pitch.md"]],
		`${OWNER_MARKER}\n`,
	),
	commit(
		"c1",
		"2026-12-17T16:00:00Z",
		"docs(aa): add concept",
		[["A", "content/games/aa/pages/pitch.md"]],
		`${OWNER_MARKER}\n`,
		[],
	),
];

describe("buildFeed", () => {
	const newShas = new Set(["c5", "c4"]);

	it("groups by game, newest commit first, with the seen boundary per commit", () => {
		const groups = buildFeed(feedCommits, newShas);
		expect(groups.map((g) => g.slug)).toEqual(["aa", "bb", null]);
		const aa = groups[0];
		expect(aa?.commits.map((c) => c.sha)).toEqual(["c5", "c3", "c2", "c1"]);
		expect(aa?.commits.map((c) => c.isNew)).toEqual([
			true,
			false,
			false,
			false,
		]);
		expect(aa?.newCount).toBe(1);
		expect(groups[1]?.commits.map((c) => c.sha)).toEqual(["c4", "c3"]);
		expect(countNew(groups)).toBe(2);
	});

	it("a commit touching several games shows each game's own files", () => {
		const groups = buildFeed(feedCommits, newShas);
		const inAa = groups[0]?.commits.find((c) => c.sha === "c3");
		const inBb = groups[1]?.commits.find((c) => c.sha === "c3");
		const inbox = groups[2]?.commits.find((c) => c.sha === "c3");
		expect(inAa?.files.map((f) => f.path)).toEqual([
			"content/games/aa/pages/levels.md",
		]);
		expect(inBb?.files[0]).toMatchObject({ binary: true, status: "added" });
		expect(inbox?.files[0]?.path).toBe("content/inbox/20261217-x.md");
	});

	it("puts bookkeeping files last and flags the latest change per path", () => {
		const bb = buildFeed(feedCommits, newShas)[1];
		const files = bb?.commits[0]?.files;
		expect(files?.map((f) => f.minor)).toEqual([false, true]);
		const aa = buildFeed(feedCommits, newShas)[0];
		const pitchLatest = aa?.commits.flatMap((c) =>
			c.files
				.filter((f) => f.path.endsWith("pitch.md"))
				.map((f) => [c.sha, f.latest]),
		);
		expect(pitchLatest).toEqual([
			["c5", true],
			["c2", false],
			["c1", false],
		]);
	});

	it("revertible: documents with a parent; a new goals file cannot go back to nothing", () => {
		const aa = buildFeed(feedCommits, newShas)[0];
		const byCommit = (sha: string) =>
			aa?.commits.find((c) => c.sha === sha)?.files[0];
		expect(byCommit("c5")).toMatchObject({
			revertible: true,
			revertRev: "p-c5",
		});
		// root commit has no parent to go back to
		expect(byCommit("c1")).toMatchObject({
			revertible: false,
			revertRev: null,
		});
		const goalsAdded = buildFeed(
			[
				commit("g1", "2026-12-17T10:00:00Z", "x", [
					["A", "content/games/aa/goals.json"],
				]),
			],
			new Set(),
		)[0]?.commits[0]?.files[0];
		expect(goalsAdded?.revertible).toBe(false);
		const pageAdded = buildFeed(
			[
				commit("g2", "2026-12-17T10:00:00Z", "x", [
					["A", "content/games/aa/pages/new.md"],
				]),
			],
			new Set(),
		)[0]?.commits[0]?.files[0];
		expect(pageAdded?.revertible).toBe(true);
	});

	it("filters by game, kind and agent-only", () => {
		expect(
			buildFeed(feedCommits, newShas, { game: "bb" }).map((g) => g.slug),
		).toEqual(["bb"]);
		expect(
			buildFeed(feedCommits, newShas, { game: "_" }).map((g) => g.slug),
		).toEqual([null]);
		const goalsOnly = buildFeed(feedCommits, newShas, { kind: "goals" });
		expect(goalsOnly).toHaveLength(1);
		expect(goalsOnly[0]?.commits[0]?.files.map((f) => f.path)).toEqual([
			"content/games/bb/goals.json",
		]);
		const agents = buildFeed(feedCommits, newShas, { agentOnly: true });
		expect(agents.flatMap((g) => g.commits.map((c) => c.sha)).sort()).toEqual([
			"c3",
			"c3",
			"c3",
			"c5",
		]);
		expect(
			agents.every((g) => g.commits.every((c) => c.actor.kind === "agent")),
		).toBe(true);
	});

	it("nothing is new once the marker is at the newest commit", () => {
		expect(countNew(buildFeed(feedCommits, new Set()))).toBe(0);
	});
});

// ------------------------------------------------------------ real git

function gitIn(root: string, ...args: string[]) {
	return execFileSync(
		"git",
		[
			"-C",
			root,
			"-c",
			"user.name=t",
			"-c",
			"user.email=t@example.invalid",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"core.hooksPath=/dev/null",
			...args,
		],
		{ encoding: "utf8" },
	).trim();
}

describe("git-backed feed", () => {
	it("tells owner saves from agent commits, sees pending files and loads both versions", async () => {
		const root = await mkdtemp(join(tmpdir(), "sloppipe-feed-"));
		cleanup.push(root);
		gitIn(root, "init", "-q", "-b", "main");
		await mkdir(join(root, "content/games/g1/pages"), { recursive: true });
		const page = join(root, "content/games/g1/pages/pitch.md");
		await writeFile(page, "one\n");
		gitIn(root, "add", "content");
		gitIn(
			root,
			"commit",
			"-q",
			"-m",
			"docs(g1): add page pitch",
			"-m",
			`${OWNER_MARKER}\n\n- content/games/g1/pages/pitch.md`,
			"--trailer",
			OWNER_TRAILER,
		);
		const first = gitIn(root, "rev-parse", "HEAD");
		await writeFile(page, "two\n");
		gitIn(root, "commit", "-q", "-am", "docs(g1): rewrite pitch");
		const second = gitIn(root, "rev-parse", "HEAD");

		const log = await gitLog(root, [], { globs: ["content/**"] });
		const actors = await actorsFor(root, log);
		expect(actors.get(first)?.kind).toBe("owner");
		expect(actors.get(second)?.kind).toBe("agent");
		const messages = await commitMessages(root, [second, first]);
		expect(messages.get(first)?.body).toContain(OWNER_TRAILER);
		expect(
			Number.isFinite(Date.parse(messages.get(first)?.committedAt ?? "")),
		).toBe(true);
		expect(messages.get(second)?.parents).toEqual([first]);
		expect(messages.get(first)?.parents).toEqual([]);

		// before/after of a commit (abbreviated rev works too)
		expect(
			await fileVersions(
				root,
				second.slice(0, 10),
				"content/games/g1/pages/pitch.md",
			),
		).toMatchObject({
			before: "one\n",
			after: "two\n",
		});
		expect(
			await fileVersions(root, first, "content/games/g1/pages/pitch.md"),
		).toMatchObject({
			before: null,
			after: "one\n",
		});

		// pending: edited, deleted and brand new files
		expect(await pendingChanges(root, null)).toEqual([]);
		await writeFile(page, "three\n");
		await mkdir(join(root, "content/inbox"), { recursive: true });
		await writeFile(join(root, "content/inbox/20261217-n.md"), "new\n");
		await writeFile(join(root, "notcontent.txt"), "x\n");
		const pending = await pendingChanges(root, null);
		expect(pending.map((p) => [p.path, p.status])).toEqual([
			["content/games/g1/pages/pitch.md", "modified"],
			["content/inbox/20261217-n.md", "added"],
		]);
		expect(
			await fileVersions(root, "pending", "content/games/g1/pages/pitch.md"),
		).toMatchObject({
			before: "two\n",
			after: "three\n",
		});
		// only content paths can be read through this
		await expect(
			fileVersions(root, second, "notcontent.txt"),
		).rejects.toThrow();
		// binaries are never read
		expect(
			await fileVersions(
				root,
				second,
				"content/games/g1/moodboard/files/a.png",
			),
		).toMatchObject({ binary: true, before: null, after: null });
	});
});

describe("pending reference files stored in Git LFS", () => {
	it("compares the pointer's oid with the working bytes, not git's raw diff", async () => {
		const root = await mkdtemp(join(tmpdir(), "sloppipe-lfs-"));
		cleanup.push(root);
		gitIn(root, "init", "-q", "-b", "main");
		const dir = join(root, "content/games/g1/moodboard/files");
		await mkdir(dir, { recursive: true });
		const real = Buffer.from("\x89PNG real image bytes\n", "binary");
		const { createHash } = await import("node:crypto");
		const oid = createHash("sha256").update(real).digest("hex");
		// HEAD holds what the committer's LFS clean filter stores: a pointer.
		await writeFile(
			join(dir, "a.png"),
			`version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${real.byteLength}\n`,
		);
		// A file committed raw (no LFS) keeps git's own verdict.
		await writeFile(join(dir, "raw.png"), "raw one\n");
		gitIn(root, "add", "content");
		gitIn(root, "commit", "-q", "-m", "add refs");
		// The checkout holds the real bytes (as after the committer's commit).
		await writeFile(join(dir, "a.png"), real);
		expect(await pendingChanges(root, null)).toEqual([]);
		await writeFile(join(dir, "a.png"), Buffer.from("edited bytes\n"));
		await writeFile(join(dir, "raw.png"), "raw two\n");
		expect(
			(await pendingChanges(root, null)).map((p) => [p.path, p.status]),
		).toEqual([
			["content/games/g1/moodboard/files/a.png", "modified"],
			["content/games/g1/moodboard/files/raw.png", "modified"],
		]);
	});
});

// ------------------------------------------------------------ revert + conflict

describe("revert and conflict with real owner writes", () => {
	it("reverting an agent edit restores the exact old bytes as a normal owner save", async () => {
		const app = await makeScratch("feed-revert");
		cleanup.push(app);
		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(app, writes);
		await createConcept(ctx, { slug: "crab", mode: "open" });
		await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Owner words.\n",
		});
		gitIn(app, "init", "-q", "-b", "main");
		gitIn(app, "add", "content");
		gitIn(
			app,
			"commit",
			"-q",
			"-m",
			"docs(crab): add concept",
			"-m",
			`${OWNER_MARKER}\n`,
			"--trailer",
			OWNER_TRAILER,
		);
		const pagePath = join(app, "content/games/crab/pages/pitch.md");
		const before = await readFile(pagePath);

		// an agent edits the page in the checkout and commits it
		await writeFile(pagePath, `${before.toString("utf8")}\nAgent paragraph.\n`);
		gitIn(app, "commit", "-q", "-am", "docs(crab): agent rewrite of pitch");
		const [agentCommit] = await gitLog(app, [], {
			globs: ["content/**"],
			limit: 1,
		});
		expect(agentCommit).toBeDefined();
		const actor = (
			await actorsFor(app, [agentCommit as NonNullable<typeof agentCommit>])
		).get((agentCommit as NonNullable<typeof agentCommit>).sha);
		expect(actor?.kind).toBe("agent");

		// the feed offers revert to the commit's parent
		const feed = buildFeed(
			[
				{
					...(agentCommit as NonNullable<typeof agentCommit>),
					body: "",
				},
			],
			new Set([(agentCommit as NonNullable<typeof agentCommit>).sha]),
		);
		const file = feed[0]?.commits[0]?.files.find((f) => f.docId === "pitch");
		expect(file?.revertible).toBe(true);
		const writesBefore = writes.length;
		const result = await revertDocument(ctx, {
			slug: "crab",
			docId: "pitch",
			rev: file?.revertRev as string,
		});
		expect((await readFile(pagePath)).equals(before)).toBe(true);
		expect(result.subject).toMatch(
			/^docs\(crab\): revert pitch to [0-9a-f]{10}$/,
		);
		expect(writes.length).toBe(writesBefore + 1);
		expect(writes.at(-1)?.paths).toContain("content/games/crab/baseline.json");
		expect((await cli(app, "validate")).code).toBe(0);
	});

	it("a save from a stale copy is a conflict that carries the current hash; saving against it works", async () => {
		const app = await makeScratch("feed-conflict");
		cleanup.push(app);
		const ctx = testContext(app);
		await createConcept(ctx, { slug: "crab", mode: "open" });
		const opened = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Mine v1.\n",
		});
		// an agent edits the file while the owner's editor is open
		const pagePath = join(app, "content/games/crab/pages/pitch.md");
		await writeFile(
			pagePath,
			`${await readFile(pagePath, "utf8")}Agent line.\n`,
		);
		const error = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Mine v2.\n",
			expectedSha256: opened.sha256,
		}).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(OwnerError);
		expect((error as OwnerError).code).toBe("conflict");
		const currentSha = (error as OwnerError).currentSha256;
		expect(currentSha).not.toBe(opened.sha256);
		expect(await readFile(pagePath, "utf8")).toContain("Agent line.");
		const kept = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Mine v2.\n",
			expectedSha256: currentSha,
		});
		expect(kept.sha256).not.toBe(currentSha);
		expect(await readFile(pagePath, "utf8")).toContain("Mine v2.");
		expect(await readFile(pagePath, "utf8")).not.toContain("Agent line.");
	});
});
