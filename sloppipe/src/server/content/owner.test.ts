import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	pendingCounts,
	proposalDetail,
	proposalsList,
} from "../proposals/core";
import {
	createConcept,
	createIdea,
	createPageFromTemplate,
	decideProposal,
	deletePage,
	type GameSettingsPatch,
	OwnerError,
	promoteIdea,
	recordBaseline,
	reorderPages,
	revertDocument,
	saveGameSettings,
	saveGoals,
	savePage,
	updateIdea,
} from "./owner";
import { listProposals } from "./reads";
import {
	cli,
	cliOk,
	cliValidate,
	cloneScratch,
	contentSnapshot,
	makeScratch,
	removeScratch,
	run,
	testContext,
} from "./testing/scratch";
import { sha256Hex } from "./write";

// Owner-write equivalence (CONTENT.md sections 7 and 8): every app owner
// write must leave the same files, baseline.json included, as the reference
// CLI (`concept`, `idea`, `owner save`, `owner decide`). Each test does the
// action through owner.ts in one scratch repo and through ./gametime in a
// copy, then compares every content file (timestamps normalised). This
// guards the agent-mode/lock invariant: a wrong baseline would let agent
// edits through, or flag the owner's own saves.

const scratches: string[] = [];
async function scratch(name: string) {
	const root = await makeScratch(name);
	scratches.push(root);
	return root;
}
async function clone(root: string, name: string) {
	const copy = await cloneScratch(root, name);
	scratches.push(copy);
	return copy;
}
afterAll(() => removeScratch(...scratches));

const read = (root: string, rel: string) => readFile(join(root, rel), "utf8");
const copyFile = async (from: string, to: string, rel: string) =>
	writeFile(join(to, rel), await readFile(join(from, rel)));

async function planCheck(root: string, slug: string) {
	const result = await cli(root, "plancheck", slug, "--json");
	return JSON.parse(result.stdout) as {
		ok: boolean;
		games: { violations: { doc: string; rule: string; change: string }[] }[];
	};
}

describe("owner writes match the reference CLI", () => {
	it("new concept: settings, pitch page and the first baseline", async () => {
		const app = await scratch("concept");
		const ref = await clone(app, "ref");
		const writes: { paths: string[]; subject: string }[] = [];
		await createConcept(testContext(app, writes), {
			slug: "crab-fix",
			title: "Crab Fix",
		});
		await cliOk(ref, "concept", "crab-fix", "--title", "Crab Fix");
		await cliOk(ref, "owner", "save", "crab-fix");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(writes[0]?.subject).toBe("docs(crab-fix): add concept");
		expect(writes[0]?.paths).toContain("content/games/crab-fix/baseline.json");
	});

	it("idea capture and promotion to a concept", async () => {
		const app = await scratch("idea");
		const ref = await clone(app, "ref");
		const text =
			"A crab that repairs cables\n\nSolder under purple grass. Ünïcode ok.";
		const idea = await createIdea(testContext(app), {
			text,
			tags: ["puzzle", "crab"],
			links: ["https://example.org/ref"],
		});
		const out = await cliOk(
			ref,
			"idea",
			text,
			"--tag",
			"puzzle",
			"--tag",
			"crab",
			"--link",
			"https://example.org/ref",
			"--author",
			"owner",
			"--json",
		);
		expect(idea.id).toBe((JSON.parse(out) as { id: string }).id);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));

		await promoteIdea(testContext(app), {
			ideaId: idea.id,
			slug: "crab",
			mode: "guided",
		});
		await cliOk(
			ref,
			"concept",
			"crab",
			"--from-idea",
			idea.id,
			"--mode",
			"guided",
		);
		await cliOk(ref, "owner", "save", "crab");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		await expect(
			promoteIdea(testContext(app), { ideaId: idea.id, slug: "crab-2" }),
		).rejects.toMatchObject({ code: "exists" });
	});

	it("idea edit, archive and attachments keep the idea valid", async () => {
		const app = await scratch("idea-edit");
		const ctx = testContext(app);
		const idea = await createIdea(ctx, { text: "Cable crab" });
		const file = `content/inbox/files/${idea.id}/sketch.txt`;
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(app, `content/inbox/files/${idea.id}`), {
			recursive: true,
		});
		await writeFile(join(app, file), "a sketch\n");
		await updateIdea(ctx, {
			id: idea.id,
			patch: {
				attachments: [file],
				body: "Cable crab, longer.\n",
				status: "kept",
			},
		});
		const text = await read(app, `content/inbox/${idea.id}.md`);
		expect(text).toContain('"media_type": "text/plain"');
		expect(text).toContain('status: "kept"');
		expect(text.endsWith("Cable crab, longer.\n")).toBe(true);
		await updateIdea(ctx, { id: idea.id, patch: { status: "archived" } });
		expect(await read(app, `content/inbox/${idea.id}.md`)).toContain(
			'status: "archived"',
		);
		expect((await cli(app, "validate")).code).toBe(0);
		await expect(
			updateIdea(ctx, {
				id: idea.id,
				patch: { attachments: ["content/inbox/files/x/y.png"] },
			}),
		).rejects.toBeInstanceOf(OwnerError);
	});

	it("removing an attachment deletes only its own unreferenced file", async () => {
		const app = await scratch("idea-remove");
		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(app, writes);
		const { mkdir, stat } = await import("node:fs/promises");
		const onDisk = (rel: string) =>
			stat(join(app, rel)).then(
				() => true,
				() => false,
			);
		const idea = await createIdea(ctx, { text: "Cable crab" });
		const other = await createIdea(ctx, { text: "Other idea" });
		const dir = `content/inbox/files/${idea.id}`;
		const keep = `${dir}/keep.txt`;
		const drop = `${dir}/drop.txt`;
		const pinned = `${dir}/pinned.txt`;
		const foreign = `content/inbox/files/${other.id}/theirs.txt`;
		await mkdir(join(app, dir), { recursive: true });
		await mkdir(join(app, `content/inbox/files/${other.id}`), {
			recursive: true,
		});
		for (const file of [keep, drop, pinned, foreign])
			await writeFile(join(app, file), `${file}\n`);
		await updateIdea(ctx, {
			id: idea.id,
			patch: { attachments: [keep, drop, pinned] },
		});
		// Uploaded binaries the save recorded go into the commit request.
		expect(writes.at(-1)?.paths).toEqual(
			expect.arrayContaining([keep, drop, pinned]),
		);
		await updateIdea(ctx, {
			id: other.id,
			patch: { attachments: [foreign] },
		});
		// A mood board in some game points at `pinned`.
		await createConcept(ctx, { slug: "crab-fix", title: "Crab Fix" });
		const { saveMoodboard } = await import("./owner");
		await saveMoodboard(ctx, {
			slug: "crab-fix",
			references: [
				{
					id: "pinned",
					kind: "file",
					title: "Pinned",
					note: "n",
					take: "t",
					source: "owner",
					added: "2026-12-17",
					file: pinned,
				},
			],
		});

		// Still attached, another idea's file, a path escape, or on a board: refused, nothing deleted.
		for (const patch of [
			{ attachments: [keep, drop, pinned], removeFiles: [drop] },
			{ attachments: [keep, drop, pinned], removeFiles: [foreign] },
			{
				attachments: [keep, drop],
				removeFiles: [`${dir}/../${other.id}/theirs.txt`],
			},
			{ attachments: [keep, drop], removeFiles: [pinned] },
		])
			await expect(
				updateIdea(ctx, { id: idea.id, patch }),
			).rejects.toBeInstanceOf(OwnerError);
		for (const file of [keep, drop, pinned, foreign])
			expect(await onDisk(file)).toBe(true);

		await updateIdea(ctx, {
			id: idea.id,
			patch: { attachments: [keep, pinned], removeFiles: [drop] },
		});
		expect(await onDisk(drop)).toBe(false);
		expect(await onDisk(keep)).toBe(true);
		expect(writes.at(-1)?.paths).toContain(drop);
		expect(await read(app, `content/inbox/${idea.id}.md`)).not.toContain(
			"drop.txt",
		);
		// The file can also be dropped after it was unlinked earlier.
		await updateIdea(ctx, { id: idea.id, patch: { attachments: [pinned] } });
		await updateIdea(ctx, { id: idea.id, patch: { removeFiles: [keep] } });
		expect(await onDisk(keep)).toBe(false);
		expect((await cli(app, "validate")).code).toBe(0);
	});

	it("settings: open -> guided re-records everything; new locks are recorded", async () => {
		const app = await scratch("settings");
		await cliOk(app, "concept", "crab");
		await cliOk(app, "page", "crab", "mechanics");
		const ref = await clone(app, "ref");
		// open mode, no baseline yet: an agent edit before the owner's first save
		await writeFile(
			join(app, "content/games/crab/pages/mechanics.md"),
			'---\ntitle: "Mechanics"\ntemplate: "mechanics"\norder: 30\n---\nAgent text.\n',
		);
		await copyFile(app, ref, "content/games/crab/pages/mechanics.md");

		// The first save records every document: refused until the owner reviewed them.
		const patch: GameSettingsPatch = {
			mode: "guided",
			locks: ["pitch"],
			summary: "Crab game.",
		};
		await expect(
			saveGameSettings(testContext(app), { slug: "crab", patch }),
		).rejects.toMatchObject({ code: "needs-review" });
		const hash = async (rel: string) =>
			sha256Hex(await readFile(join(app, rel)));
		await saveGameSettings(testContext(app), {
			slug: "crab",
			patch,
			reviewed: {
				pitch: await hash("content/games/crab/pages/pitch.md"),
				mechanics: await hash("content/games/crab/pages/mechanics.md"),
			},
		});
		await copyFile(app, ref, "content/games/crab/settings.json");
		await cliOk(ref, "owner", "save", "crab");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect((await planCheck(app, "crab")).ok).toBe(true);

		// guided -> strict plus a new lock: only settings and the newly locked doc
		await writeFile(
			join(app, "content/games/crab/pages/mechanics.md"),
			'---\ntitle: "Mechanics"\ntemplate: "mechanics"\norder: 30\n---\nUnreviewed agent edit.\n',
		);
		await copyFile(app, ref, "content/games/crab/pages/mechanics.md");
		await saveGameSettings(testContext(app), {
			slug: "crab",
			patch: { mode: "strict", locks: ["pitch", "goals"] },
		});
		await copyFile(app, ref, "content/games/crab/settings.json");
		await cliOk(
			ref,
			"owner",
			"save",
			"crab",
			"--doc",
			"settings",
			"--doc",
			"goals",
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		// the unreviewed guided edit stays visible
		const check = await planCheck(app, "crab");
		expect(check.ok).toBe(false);
		expect(check.games[0]?.violations).toEqual([
			expect.objectContaining({
				doc: "mechanics",
				rule: "strict",
				change: "changed",
			}),
		]);
	});

	it("new page from a template matches `./gametime page` plus `owner save`", async () => {
		const app = await scratch("page-new");
		await cliOk(app, "concept", "crab");
		await cliOk(app, "owner", "save", "crab");
		const ref = await clone(app, "ref");
		const ctx = testContext(app);
		await createPageFromTemplate(ctx, { slug: "crab", template: "levels" });
		await createPageFromTemplate(ctx, {
			slug: "crab",
			template: "free",
			pageId: "boss-ideas",
			title: "Boss ideas",
		});
		await cliOk(ref, "page", "crab", "levels");
		await cliOk(
			ref,
			"page",
			"crab",
			"free",
			"--id",
			"boss-ideas",
			"--title",
			"Boss ideas",
		);
		await cliOk(
			ref,
			"owner",
			"save",
			"crab",
			"--doc",
			"levels",
			"--doc",
			"boss-ideas",
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		await expect(
			createPageFromTemplate(ctx, { slug: "crab", template: "levels" }),
		).rejects.toMatchObject({ code: "exists" });
	});

	it("page save, reorder and delete record the pages like `owner save --doc`", async () => {
		const app = await scratch("pages");
		await cliOk(app, "concept", "crab", "--mode", "guided");
		await cliOk(app, "owner", "save", "crab");
		const ref = await clone(app, "ref");
		const ctx = testContext(app);
		const pitch = "content/games/crab/pages/pitch.md";
		const saved = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch, sharper",
			tags: ["hook"],
			body: "New pitch body.",
		});
		expect(saved.subject).toBe("docs(crab): update page pitch");
		expect(await read(app, pitch)).toBe(
			'---\ntitle: "Pitch, sharper"\ntemplate: "pitch"\norder: 10\ntags: ["hook"]\n---\nNew pitch body.\n',
		);
		await createPageFromTemplate(ctx, {
			slug: "crab",
			template: "free",
			pageId: "boss-ideas",
		});
		await reorderPages(ctx, { slug: "crab", pageIds: ["boss-ideas", "pitch"] });
		expect(await read(app, "content/games/crab/pages/boss-ideas.md")).toMatch(
			/order: 10\n/,
		);
		expect(await read(app, pitch)).toMatch(/order: 20\n/);
		await expect(
			reorderPages(ctx, { slug: "crab", pageIds: ["pitch"] }),
		).rejects.toMatchObject({ code: "conflict" });
		await deletePage(ctx, { slug: "crab", pageId: "boss-ideas" });

		await copyFile(app, ref, pitch);
		await cliOk(
			ref,
			"owner",
			"save",
			"crab",
			"--doc",
			"pitch",
			"--doc",
			"boss-ideas",
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect((await planCheck(app, "crab")).ok).toBe(true);
	});

	it("accept and reject proposals like `owner decide`", async () => {
		const app = await scratch("decide");
		await cliOk(app, "concept", "crab", "--mode", "guided");
		await cliOk(app, "owner", "save", "crab");
		const pitch = await read(app, "content/games/crab/pages/pitch.md");
		const proposed = pitch.replace(/\n---\n[\s\S]*$/, "\n---\nSharper hook.\n");
		await run(
			"python3",
			[
				join(app, "gametime"),
				"propose",
				"crab",
				"pitch",
				"--summary",
				"Sharpen the hook",
				"--author",
				"agent:builder",
			],
			app,
			proposed,
		);
		await run(
			"python3",
			[
				join(app, "gametime"),
				"propose",
				"crab",
				"goals",
				"--summary",
				"Add goals",
				"--author",
				"agent:builder",
			],
			app,
			'{\n  "contract": 1,\n  "goals": [],\n  "milestones": []\n}\n',
		);
		const ids = (
			JSON.parse(await cliOk(app, "context", "crab", "--json")) as {
				proposals: { id: string; target: string }[];
			}
		).proposals;
		expect(ids).toHaveLength(2);
		const pitchId = ids.find((p) => p.target === "pitch")?.id as string;
		const goalsId = ids.find((p) => p.target === "goals")?.id as string;
		const ref = await clone(app, "ref");

		const accepted = await decideProposal(testContext(app), {
			slug: "crab",
			proposalId: pitchId,
			decision: "accept",
		});
		await cliOk(ref, "owner", "decide", "crab", pitchId, "accept");
		expect(accepted.stale).toBe(false);
		await decideProposal(testContext(app), {
			slug: "crab",
			proposalId: goalsId,
			decision: "reject",
		});
		await cliOk(ref, "owner", "decide", "crab", goalsId, "reject");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(await read(app, "content/games/crab/pages/pitch.md")).toBe(proposed);
		expect((await planCheck(app, "crab")).ok).toBe(true);
	});
});

// The start request (CONTENT.md section 5, settings.json `start`): the app's
// "Make it a game" and "Start building" write what `./gametime owner start`
// writes, byte for byte (the app runs at the CLI's timestamp so the request and
// the baseline hash compare equal). Guards the owner-only settings invariant:
// the request must be recorded in the baseline, or every concept the owner
// starts would fail the plan check.
const KIT_JSON = `${JSON.stringify({
	contract: 1,
	kit: "phaser",
	title: "Web 2D",
	targets: [
		{ id: "web", title: "Browser", artifact: "web-bundle" },
		{ id: "desk", title: "Desktop", artifact: "zip" },
	],
	recipes: ["platformer", "rhythm"],
	default_target: "web",
	default_recipe: "platformer",
	capabilities: ["new"],
})}\n`;

async function withKit(root: string) {
	const { mkdir } = await import("node:fs/promises");
	await mkdir(join(root, "platforms/phaser"), { recursive: true });
	await writeFile(join(root, "platforms/phaser/kit.json"), KIT_JSON);
}

async function requestedAt(root: string, slug: string): Promise<Date> {
	const settings = JSON.parse(
		await read(root, `content/games/${slug}/settings.json`),
	) as { start: { requested: string } };
	return new Date(settings.start.requested);
}

describe("start request: the app writes what `owner start` writes", () => {
	it("make it a game = concept from idea + owner start + owner save, one commit", async () => {
		const app = await scratch("make-game");
		await withKit(app);
		const idea = await createIdea(testContext(app), {
			text: "A crab that repairs cables",
		});
		const ref = await clone(app, "ref");
		await cliOk(ref, "concept", "crab", "--from-idea", idea.id);
		await cliOk(
			ref,
			"owner",
			"start",
			"crab",
			"--kit",
			"phaser",
			"--recipe",
			"rhythm",
		);
		await cliOk(ref, "owner", "save", "crab");
		const at = await requestedAt(ref, "crab");
		const writes: { paths: string[]; subject: string }[] = [];
		await promoteIdea(
			{ ...testContext(app, writes), now: () => at },
			{
				ideaId: idea.id,
				slug: "crab",
				start: { kit: "phaser", target: null, recipe: "rhythm" },
			},
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(writes).toHaveLength(1);
		expect(writes[0]?.subject).toBe(
			`docs(crab): add concept from idea ${idea.id}, start phaser/rhythm`,
		);
		expect(writes[0]?.paths).toEqual(
			expect.arrayContaining([
				"content/games/crab/settings.json",
				"content/games/crab/baseline.json",
				`content/inbox/${idea.id}.md`,
			]),
		);
		const context = JSON.parse(
			(await cliOk(app, "context", "crab", "--json")) as string,
		) as { start: unknown };
		expect(context.start).toEqual({
			kit: "phaser",
			target: null,
			recipe: "rhythm",
			requested: at.toISOString().replace(/\.\d{3}Z$/, "Z"),
			problem: null,
		});
		expect((await planCheck(app, "crab")).ok).toBe(true);
		expect((await cli(app, "validate")).code).toBe(0);
	});

	it("request, change in place and withdraw match `owner start`; the same pick is a no-op", async () => {
		const app = await scratch("start-settings");
		await withKit(app);
		await createConcept(testContext(app), { slug: "crab" });
		await saveGameSettings(testContext(app), {
			slug: "crab",
			patch: { releaseNeedsGates: true },
		});
		const ref = await clone(app, "ref");

		await cliOk(ref, "owner", "start", "crab", "--kit", "phaser");
		const first = await requestedAt(ref, "crab");
		const writes: { paths: string[]; subject: string }[] = [];
		await saveGameSettings(
			{ ...testContext(app, writes), now: () => first },
			{
				slug: "crab",
				patch: { start: { kit: "phaser", target: null, recipe: null } },
			},
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(writes[0]?.subject).toBe(
			"docs(crab): update settings (start phaser)",
		);

		// the same pick again: nothing changes, not even the timestamp
		const again = await saveGameSettings(testContext(app), {
			slug: "crab",
			patch: { start: { kit: "phaser", target: null, recipe: null } },
		});
		expect(again.paths).toEqual([]);

		// a new pick replaces the key where it is (after release_needs_gates)
		await new Promise((done) => setTimeout(done, 1100));
		await cliOk(
			ref,
			"owner",
			"start",
			"crab",
			"--kit",
			"phaser",
			"--target",
			"desk",
			"--recipe",
			"rhythm",
		);
		const second = await requestedAt(ref, "crab");
		await saveGameSettings(
			{ ...testContext(app), now: () => second },
			{
				slug: "crab",
				patch: { start: { kit: "phaser", target: "desk", recipe: "rhythm" } },
			},
		);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		const keys = Object.keys(
			JSON.parse(await read(app, "content/games/crab/settings.json")),
		);
		expect(keys.slice(-2)).toEqual(["release_needs_gates", "start"]);

		await cliOk(ref, "owner", "start", "crab", "--withdraw");
		await saveGameSettings(testContext(app), {
			slug: "crab",
			patch: { start: null },
		});
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect((await planCheck(app, "crab")).ok).toBe(true);
	});

	it("bad shapes never reach the file system", async () => {
		const app = await scratch("start-bad");
		await createConcept(testContext(app), { slug: "crab" });
		for (const start of [
			{ kit: "Bad Kit", target: null, recipe: null },
			{ kit: "phaser", target: "../x", recipe: null },
		])
			await expect(
				saveGameSettings(testContext(app), { slug: "crab", patch: { start } }),
			).rejects.toMatchObject({ code: "invalid" });
		expect(await read(app, "content/games/crab/settings.json")).not.toContain(
			"start",
		);
	});
});

describe("stale and withdrawn proposals: the app and the CLI refuse alike", () => {
	async function proposeVia(
		root: string,
		doc: string,
		text: string,
		...extra: string[]
	) {
		const out = await run(
			"python3",
			[
				join(root, "gametime"),
				"propose",
				"crab",
				doc,
				"--summary",
				`Change ${doc}`,
				"--author",
				"agent:builder",
				"--json",
				...extra,
			],
			root,
			text,
		);
		if (out.code !== 0) throw new Error(out.stderr);
		return (JSON.parse(out.stdout) as { proposal: string }).proposal;
	}

	it("a stale accept is refused unless forced; forced accepts match byte for byte", async () => {
		const app = await scratch("stale-force");
		await cliOk(app, "concept", "crab", "--mode", "guided");
		await cliOk(app, "owner", "save", "crab");
		const path = "content/games/crab/pages/pitch.md";
		const pitch = await read(app, path);
		const id = await proposeVia(app, "pitch", `${pitch}Agent line.\n`);
		// The owner edits the page and saves it: the proposal is now stale.
		await writeFile(join(app, path), `${pitch}Owner line.\n`);
		await cliOk(app, "owner", "save", "crab", "--doc", "pitch");
		const current = sha256Hex(await read(app, path));
		const ref = await clone(app, "ref");
		const before = await contentSnapshot(app);

		await expect(
			decideProposal(testContext(app), {
				slug: "crab",
				proposalId: id,
				decision: "accept",
				expectedCurrentSha256: current,
			}),
		).rejects.toMatchObject({ code: "stale", currentSha256: current });
		const cliRefused = await cli(ref, "owner", "decide", "crab", id, "accept");
		expect(cliRefused.code).toBe(1);
		expect(cliRefused.stderr).toMatch(/stale/);
		expect(await contentSnapshot(app)).toEqual(before);
		expect(await contentSnapshot(ref)).toEqual(before);

		const forced = await decideProposal(testContext(app), {
			slug: "crab",
			proposalId: id,
			decision: "accept",
			expectedCurrentSha256: current,
			force: true,
		});
		await cliOk(ref, "owner", "decide", "crab", id, "accept", "--force");
		expect(forced.stale).toBe(true);
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(await read(app, path)).toBe(`${pitch}Agent line.\n`);
		const baseline = await read(app, "content/games/crab/baseline.json");
		expect(baseline).not.toMatch(/saved/);
		expect(Object.keys(JSON.parse(baseline))).toEqual(["contract", "docs"]);
		expect((await planCheck(app, "crab")).ok).toBe(true);
	});

	it("a withdrawn proposal stays on disk and neither side decides it", async () => {
		const app = await scratch("withdrawn");
		await cliOk(app, "concept", "crab", "--mode", "guided");
		await cliOk(app, "owner", "save", "crab");
		const pitch = await read(app, "content/games/crab/pages/pitch.md");
		const old = await proposeVia(app, "pitch", `${pitch}v1\n`);
		const next = await proposeVia(
			app,
			"pitch",
			`${pitch}v2\n`,
			"--supersedes",
			old,
		);
		// The app lists only the new one as pending; the old one shows as withdrawn.
		expect((await listProposals(app, "crab")).map((p) => p.id)).toEqual([next]);
		const view = await proposalsList(app, "crab");
		expect(view.proposals.map((p) => p.id)).toEqual([next]);
		expect(view.decisions[0]).toMatchObject({
			id: old,
			decision: "withdrawn",
			by: "agent:builder",
			supersededBy: next,
		});
		const detail = await proposalDetail(app, "crab", old);
		expect(detail.found && detail.withdrawn?.supersededBy).toBe(next);
		expect((await pendingCounts(app)).total).toBe(1);
		const ref = await clone(app, "ref");
		for (const decision of ["accept", "reject"] as const) {
			await expect(
				decideProposal(testContext(app), {
					slug: "crab",
					proposalId: old,
					decision,
				}),
			).rejects.toMatchObject({ code: "refused" });
			const refused = await cli(ref, "owner", "decide", "crab", old, decision);
			expect(refused.code).toBe(1);
			expect(refused.stderr).toMatch(/withdrawn/);
		}
		await decideProposal(testContext(app), {
			slug: "crab",
			proposalId: next,
			decision: "accept",
		});
		await cliOk(ref, "owner", "decide", "crab", next, "accept");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		const log = (
			await read(app, "content/games/crab/proposals/decisions.jsonl")
		)
			.trim()
			.split("\n")
			.map((line) => JSON.parse(line) as Record<string, unknown>);
		expect(log.map((row) => [row.id, row.decision])).toEqual([
			[old, "withdrawn"],
			[next, "accepted"],
		]);
		expect(log[0]?.superseded_by).toBe(next);
		await read(app, `content/games/crab/proposals/${old}.md`);
		expect((await cliValidate(app)).ok).toBe(true);
	});
});

describe("recordBaseline is `owner save` (one writer for baseline.json)", () => {
	it("records documents as they are, byte for byte like `owner save [--doc]`", async () => {
		const app = await scratch("record");
		await cliOk(app, "concept", "crab");
		await cliOk(app, "page", "crab", "mechanics");
		await cliOk(app, "owner", "save", "crab");
		const pitch = join(app, "content/games/crab/pages/pitch.md");
		const mech = join(app, "content/games/crab/pages/mechanics.md");
		await writeFile(pitch, `${await readFile(pitch, "utf8")}Agent line.\n`);
		await writeFile(mech, `${await readFile(mech, "utf8")}Agent rule.\n`);
		const hash = async (rel: string) =>
			sha256Hex(await readFile(join(app, rel)));
		const pitchSha = await hash("content/games/crab/pages/pitch.md");
		const mechSha = await hash("content/games/crab/pages/mechanics.md");
		const ref = await clone(app, "ref");
		const writes: { paths: string[]; subject: string }[] = [];

		// Reviewed at another hash: refused, nothing written.
		const before = await contentSnapshot(app);
		await expect(
			recordBaseline(testContext(app), {
				slug: "crab",
				docs: ["pitch"],
				reviewed: { pitch: mechSha },
			}),
		).rejects.toMatchObject({ code: "needs-review" });
		expect(await contentSnapshot(app)).toEqual(before);

		const one = await recordBaseline(testContext(app, writes), {
			slug: "crab",
			docs: ["pitch"],
			reviewed: { pitch: pitchSha },
		});
		await cliOk(ref, "owner", "save", "crab", "--doc", "pitch");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect(one.sha256).toBe(pitchSha);
		expect(writes[0]).toEqual({
			paths: ["content/games/crab/baseline.json"],
			subject: "docs(crab): record pitch as the owner's version",
		});
		const again = await recordBaseline(testContext(app), {
			slug: "crab",
			docs: ["pitch"],
			reviewed: { pitch: pitchSha },
		});
		expect(again.paths).toEqual([]);

		// "all" must cover every changed document.
		await expect(
			recordBaseline(testContext(app), {
				slug: "crab",
				docs: "all",
				reviewed: {},
			}),
		).rejects.toMatchObject({ code: "needs-review" });
		await recordBaseline(testContext(app), {
			slug: "crab",
			docs: "all",
			reviewed: { mechanics: mechSha },
		});
		await cliOk(ref, "owner", "save", "crab");
		expect(await contentSnapshot(app)).toEqual(await contentSnapshot(ref));
		expect((await planCheck(app, "crab")).ok).toBe(true);
	});
});

describe("baseline guards agent edits after owner saves", () => {
	for (const mode of ["open", "guided", "strict"] as const) {
		it(`${mode}: owner save passes the plan check; agent edits fail where the mode says`, async () => {
			const app = await scratch(`mode-${mode}`);
			const ctx = testContext(app);
			await createConcept(ctx, { slug: "crab", mode });
			await createPageFromTemplate(ctx, {
				slug: "crab",
				template: "mechanics",
			});
			await saveGameSettings(ctx, {
				slug: "crab",
				patch: { locks: ["pitch"] },
			});
			await savePage(ctx, {
				slug: "crab",
				pageId: "pitch",
				title: "Pitch",
				body: "Owner text.\n",
			});
			await savePage(ctx, {
				slug: "crab",
				pageId: "mechanics",
				title: "Mechanics",
				body: "Owner rules.\n",
			});
			expect((await planCheck(app, "crab")).ok).toBe(true);

			const mechanics = join(app, "content/games/crab/pages/mechanics.md");
			await writeFile(
				mechanics,
				(await readFile(mechanics, "utf8")).replace(
					"Owner rules.",
					"Agent rules.",
				),
			);
			const pitch = join(app, "content/games/crab/pages/pitch.md");
			await writeFile(
				pitch,
				(await readFile(pitch, "utf8")).replace("Owner text.", "Agent text."),
			);
			const violations =
				(await planCheck(app, "crab")).games[0]?.violations ?? [];
			const rules = Object.fromEntries(violations.map((v) => [v.doc, v.rule]));
			expect(rules.pitch).toBe("locked");
			expect(rules.mechanics).toBe(mode === "open" ? undefined : mode);
		});
	}
});

describe("refusals and rollback", () => {
	it("conflict: a stale expectedSha256 writes nothing", async () => {
		const app = await scratch("conflict");
		const ctx = testContext(app);
		await createConcept(ctx, { slug: "crab" });
		const before = await contentSnapshot(app);
		await expect(
			savePage(ctx, {
				slug: "crab",
				pageId: "pitch",
				title: "Pitch",
				body: "x",
				expectedSha256: "0".repeat(64),
			}),
		).rejects.toMatchObject({ code: "conflict" });
		await expect(
			savePage(ctx, {
				slug: "crab",
				pageId: "pitch",
				title: "Pitch",
				body: "x",
				expectedSha256: null,
			}),
		).rejects.toMatchObject({ code: "conflict" });
		expect(await contentSnapshot(app)).toEqual(before);
	});

	it("a write that fails ./gametime validate is rolled back, baseline included", async () => {
		const app = await scratch("rollback");
		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(app, writes);
		await createConcept(ctx, { slug: "crab" });
		const before = await contentSnapshot(app);
		await expect(
			saveGoals(ctx, {
				slug: "crab",
				goals: [],
				milestones: [
					{
						id: "m1",
						title: "Loop",
						status: "planned",
						goals: ["no-such-goal"],
					},
				],
			}),
		).rejects.toMatchObject({ code: "refused" });
		expect(await contentSnapshot(app)).toEqual(before);
		expect(writes).toHaveLength(1);
	});

	it("errors elsewhere that already existed do not block an owner save", async () => {
		const app = await scratch("preexisting");
		const ctx = testContext(app);
		await createConcept(ctx, { slug: "crab" });
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(app, "content/inbox"), { recursive: true });
		await writeFile(
			join(app, "content/inbox/20261217-broken.md"),
			"no front matter\n",
		);
		const result = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Still saved.\n",
		});
		expect(result.preexistingErrors).toBeGreaterThan(0);
		expect(await read(app, "content/games/crab/pages/pitch.md")).toContain(
			"Still saved.",
		);
	});

	it("an unchanged save is a no-op and keeps the file byte for byte", async () => {
		const app = await scratch("noop");
		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(app, writes);
		await createConcept(ctx, { slug: "crab" });
		const text = await read(app, "content/games/crab/pages/pitch.md");
		const body = text.slice(text.indexOf("\n---\n") + 5);
		const result = await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body,
		});
		expect(result.paths).toEqual([]);
		expect(writes).toHaveLength(1);
		expect(await read(app, "content/games/crab/pages/pitch.md")).toBe(text);
	});

	it("invalid ids never reach the file system", async () => {
		const app = await scratch("ids");
		const ctx = testContext(app);
		await createConcept(ctx, { slug: "crab" });
		for (const pageId of ["../x", "settings", "Pitch", "a/b", ""])
			await expect(
				savePage(ctx, { slug: "crab", pageId, title: "x", body: "x" }),
			).rejects.toMatchObject({ code: "invalid" });
		await expect(createConcept(ctx, { slug: "../evil" })).rejects.toMatchObject(
			{ code: "invalid" },
		);
		await expect(createConcept(ctx, { slug: "crab" })).rejects.toMatchObject({
			code: "exists",
		});
	});
});

describe("revert", () => {
	it("puts a page back to a past revision as an owner save", async () => {
		const app = await scratch("revert");
		const ctx = testContext(app);
		await createConcept(ctx, { slug: "crab", mode: "guided" });
		const git = (...args: string[]) =>
			run(
				"git",
				[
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
				app,
			);
		await git("init", "-q", "-b", "main");
		await git("add", "content");
		await git("commit", "-q", "-m", "init");
		const original = await read(app, "content/games/crab/pages/pitch.md");
		const rev = (await git("rev-parse", "HEAD")).stdout.trim();
		await savePage(ctx, {
			slug: "crab",
			pageId: "pitch",
			title: "Pitch",
			body: "Changed.\n",
		});
		await createPageFromTemplate(ctx, { slug: "crab", template: "levels" });
		const reverted = await revertDocument(ctx, {
			slug: "crab",
			docId: "pitch",
			rev,
		});
		expect(reverted.subject).toBe(
			`docs(crab): revert pitch to ${rev.slice(0, 10)}`,
		);
		expect(await read(app, "content/games/crab/pages/pitch.md")).toBe(original);
		// a page that did not exist at that revision is deleted
		await revertDocument(ctx, { slug: "crab", docId: "levels", rev });
		expect((await cli(app, "plancheck", "crab")).code).toBe(0);
		await expect(
			read(app, "content/games/crab/pages/levels.md"),
		).rejects.toThrow();
	});
});
