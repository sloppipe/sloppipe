import { readFileSync, writeFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	createConcept,
	createPageFromTemplate,
	type OwnerContext,
	OwnerError,
	recordBaseline,
	saveGameSettings,
	saveGoals,
	saveMoodboard,
	savePage,
} from "../content/owner";
import {
	cli,
	cliOk,
	cloneScratch,
	contentSnapshot,
	makeScratch,
	removeScratch,
	run,
	testContext,
} from "../content/testing/scratch";
import { saveGoalsUnlocked } from "../goals/core";
import {
	decideReviewed,
	pendingCounts,
	proposalDetail,
	proposalsList,
	readDecisions,
} from "../proposals/core";
import {
	planCheckView,
	previewFirstSave,
	previewSettings,
	recordFirstSave,
	recordOwnerVersion,
	revertToOwnerVersion,
	saveSettingsReviewed,
} from "./core";

// Agent modes and locks are the owner's authorization rule for agents
// (owner's brief: "Setting per game ... Others may be very strict and stay
// exactly to a vision"). These tests drive area D's server logic on scratch
// repos, act as an agent by writing files or running the real CLI, and judge
// every outcome with the real `./gametime plancheck`.

const SLUG = "scratch-test";
const PITCH = `content/games/${SLUG}/pages/pitch.md`;
const MECH = `content/games/${SLUG}/pages/mechanics.md`;
const GOALS = `content/games/${SLUG}/goals.json`;

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));

const git = (root: string, ...args: string[]) =>
	run(
		"git",
		[
			"-c",
			"user.name=scratch",
			"-c",
			"user.email=scratch@example.invalid",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"core.hooksPath=/dev/null",
			...args,
		],
		root,
	);

async function commitAll(root: string, message: string) {
	await git(root, "add", "-A");
	const out = await git(root, "commit", "-q", "--allow-empty", "-m", message);
	if (out.code !== 0) throw new Error(out.stderr);
}

/** A scratch repo (git) with one concept: pitch + mechanics, owner baseline, committed. */
async function game(name: string, mode: "open" | "guided" | "strict") {
	const root = await makeScratch(name);
	scratches.push(root);
	const ctx = testContext(root);
	await createConcept(ctx, { slug: SLUG, title: "Scratch test", mode: "open" });
	await createPageFromTemplate(ctx, { slug: SLUG, template: "mechanics" });
	await saveGoals(ctx, {
		slug: SLUG,
		goals: [{ id: "fun", title: "Fun in a minute", status: "active" }],
		milestones: [
			{ id: "m1", title: "Loop", status: "planned", goals: ["fun"] },
		],
	});
	if (mode !== "open")
		await saveSettingsReviewed(ctx, { slug: SLUG, patch: { mode } });
	const init = await git(root, "init", "-q", "-b", "main");
	if (init.code !== 0) throw new Error(init.stderr);
	await commitAll(root, "seed");
	return { root, ctx };
}

const read = (root: string, rel: string) => readFile(join(root, rel), "utf8");
const agentEdit = async (root: string, rel: string, line: string) =>
	writeFile(join(root, rel), `${await read(root, rel)}${line}\n`);

async function planCheck(root: string) {
	const out = await cli(root, "plancheck", SLUG, "--json");
	const data = JSON.parse(out.stdout) as {
		ok: boolean;
		games: { violations: { doc: string; rule: string; path: string }[] }[];
	};
	return {
		code: out.code,
		ok: data.ok,
		violations: data.games[0]?.violations ?? [],
	};
}

async function refused(promise: Promise<unknown>): Promise<OwnerError> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof OwnerError) return error;
		throw error;
	}
	throw new Error("expected the owner action to be refused");
}

describe("agent modes, locks and the owner's version", () => {
	it("open: owner save, then an agent edit passes the plan check", async () => {
		const { root } = await game("open", "open");
		await agentEdit(root, PITCH, "Agent: sharper hook.");
		const check = await planCheck(root);
		expect(check.code).toBe(0);
		expect(check.ok).toBe(true);
	});

	it("leaving open lists unseen agent edits, refuses to bless them unreviewed, then guards", async () => {
		const { root, ctx } = await game("to-strict", "open");
		await agentEdit(root, PITCH, "Agent edit the owner has not seen.");

		const preview = await previewSettings(root, SLUG, { mode: "strict" });
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.reason).toBe("leaving-open");
		expect(preview.unseen.map((doc) => doc.id)).toEqual(["pitch"]);
		expect(preview.unseen[0]?.change).toBe("changed");
		// Untouched documents are recorded too, but are not "unseen".
		expect(preview.records.map((doc) => doc.id)).toContain("mechanics");

		const before = await read(root, `content/games/${SLUG}/settings.json`);
		const unreviewed = await refused(
			saveSettingsReviewed(ctx, { slug: SLUG, patch: { mode: "strict" } }),
		);
		expect(unreviewed.code).toBe("needs-review");
		expect(unreviewed.message).toMatch(/Review needed/);
		expect(await read(root, `content/games/${SLUG}/settings.json`)).toBe(
			before,
		);

		// A second agent edit after the review invalidates the token.
		await agentEdit(root, MECH, "Another agent edit after the review.");
		const stale = await refused(
			saveSettingsReviewed(ctx, {
				slug: SLUG,
				patch: { mode: "strict" },
				confirm: preview.token,
			}),
		);
		expect(stale.code).toBe("needs-review");
		expect(stale.message).toMatch(/changed since you reviewed/);

		const again = await previewSettings(root, SLUG, { mode: "strict" });
		if (!again.ok) throw new Error(again.error);
		expect(again.unseen.map((doc) => doc.id).sort()).toEqual([
			"mechanics",
			"pitch",
		]);
		const saved = await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { mode: "strict" },
			confirm: again.token,
		});
		expect(saved.paths).toContain(`content/games/${SLUG}/baseline.json`);
		expect((await planCheck(root)).ok).toBe(true);

		await agentEdit(root, PITCH, "Strict-mode agent edit.");
		const check = await planCheck(root);
		expect(check.code).toBe(1);
		expect(check.violations).toEqual([
			expect.objectContaining({ doc: "pitch", rule: "strict", path: PITCH }),
		]);
	});

	it("the preview records exactly what the save writes to the baseline", async () => {
		const { root, ctx } = await game("preview-eq", "guided");
		await agentEdit(root, MECH, "Unreviewed guided edit.");
		const preview = await previewSettings(root, SLUG, {
			locks: ["mechanics", "goals"],
		});
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.reason).toBe("locks");
		expect(preview.records.map((doc) => doc.id).sort()).toEqual([
			"goals",
			"mechanics",
			"settings",
		]);
		expect(preview.unseen.map((doc) => doc.id)).toEqual(["mechanics"]);
		const baseBefore = JSON.parse(
			await read(root, `content/games/${SLUG}/baseline.json`),
		) as { docs: Record<string, string> };
		await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { locks: ["mechanics", "goals"] },
			confirm: preview.token,
		});
		const baseAfter = JSON.parse(
			await read(root, `content/games/${SLUG}/baseline.json`),
		) as { docs: Record<string, string> };
		const changed = Object.keys(baseAfter.docs).filter(
			(id) => baseAfter.docs[id] !== baseBefore.docs[id],
		);
		expect(changed.sort()).toEqual(["mechanics", "settings"]);
		// guided -> strict does not re-record: the earlier unseen edit question is gone,
		// but a new unreviewed edit stays a violation.
		await agentEdit(root, PITCH, "Guided edit without a proposal.");
		const strict = await previewSettings(root, SLUG, { mode: "strict" });
		if (!strict.ok) throw new Error(strict.error);
		expect(strict.records.map((doc) => doc.id)).toEqual(["settings"]);
		await saveSettingsReviewed(ctx, { slug: SLUG, patch: { mode: "strict" } });
		expect((await planCheck(root)).violations).toEqual([
			expect.objectContaining({ doc: "pitch", rule: "strict" }),
		]);
	});

	it("a locked page in an open game: agent edit to it fails, to another passes", async () => {
		const { root, ctx } = await game("lock", "open");
		const preview = await previewSettings(root, SLUG, { locks: ["pitch"] });
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.unseen).toEqual([]);
		await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { locks: ["pitch"] },
		});

		await agentEdit(root, MECH, "Open-mode edit to an unlocked page.");
		expect((await planCheck(root)).ok).toBe(true);
		await agentEdit(root, PITCH, "Edit to the locked page.");
		const check = await planCheck(root);
		expect(check.ok).toBe(false);
		expect(check.violations).toEqual([
			expect.objectContaining({ doc: "pitch", rule: "locked", path: PITCH }),
		]);
		// The CLI itself refuses proposals for the locked page.
		const proposal = await cli(
			root,
			"propose",
			SLUG,
			"pitch",
			"--summary",
			"x",
			"--file",
			PITCH,
		);
		expect(proposal.code).toBe(1);
	});

	it("locking a page with an unseen agent edit needs a review", async () => {
		const { root, ctx } = await game("lock-unseen", "open");
		await agentEdit(root, PITCH, "Edit before the lock.");
		const preview = await previewSettings(root, SLUG, { locks: ["pitch"] });
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.unseen.map((doc) => doc.id)).toEqual(["pitch"]);
		await refused(
			saveSettingsReviewed(ctx, { slug: SLUG, patch: { locks: ["pitch"] } }),
		);
	});

	it("guided: a CLI proposal is pending, accept applies it, a direct edit fails", async () => {
		const { root, ctx } = await game("guided", "guided");
		const proposedFile = join(root, "proposed.md");
		const proposedText = (await read(root, PITCH)).replace(
			/\n$/,
			"\nAgent: the crab hums while it works.\n",
		);
		await writeFile(proposedFile, proposedText);
		const out = await cliOk(
			root,
			"propose",
			SLUG,
			"pitch",
			"--summary",
			"Add the humming",
			"--file",
			proposedFile,
			"--author",
			"agent:builder",
			"--json",
		);
		const { proposal } = JSON.parse(out) as { proposal: string };

		const list = await proposalsList(root, SLUG);
		expect(list.proposals).toEqual([
			expect.objectContaining({
				id: proposal,
				target: "pitch",
				author: "agent:builder",
				stale: false,
			}),
		]);
		expect((await pendingCounts(root)).total).toBe(1);
		const detail = await proposalDetail(root, SLUG, proposal);
		if (!detail.found) throw new Error("proposal not found");
		expect(detail.proposed).toBe(proposedText);

		const result = await decideReviewed(ctx, {
			slug: SLUG,
			proposalId: proposal,
			decision: "accept",
			expectedCurrentSha256: detail.currentSha256,
		});
		expect(result.stale).toBe(false);
		expect(await read(root, PITCH)).toBe(proposedText);
		expect((await planCheck(root)).ok).toBe(true);
		expect((await proposalsList(root, SLUG)).proposals).toEqual([]);
		expect((await readDecisions(root, SLUG))[0]).toEqual(
			expect.objectContaining({ id: proposal, decision: "accepted" }),
		);

		await agentEdit(root, MECH, "Direct edit without a proposal.");
		const check = await planCheck(root);
		expect(check.ok).toBe(false);
		expect(check.violations).toEqual([
			expect.objectContaining({ doc: "mechanics", rule: "guided" }),
		]);
	});

	it("reject removes the proposal and leaves the page bytes untouched", async () => {
		const { root, ctx } = await game("reject", "guided");
		const before = await read(root, PITCH);
		// The agent pipes the proposed file on stdin (the CLI default).
		const res = await run(
			"python3",
			[
				join(root, "gametime"),
				"propose",
				SLUG,
				"pitch",
				"--summary",
				"Rewrite everything",
				"--json",
			],
			root,
			`${before}More.\n`,
		);
		expect(res.code).toBe(0);
		const out = res.stdout;
		const { proposal } = JSON.parse(out) as { proposal: string };
		await decideReviewed(ctx, {
			slug: SLUG,
			proposalId: proposal,
			decision: "reject",
		});
		expect(await read(root, PITCH)).toBe(before);
		expect((await proposalsList(root, SLUG)).proposals).toEqual([]);
		expect((await readDecisions(root, SLUG))[0]?.decision).toBe("rejected");
		expect((await planCheck(root)).ok).toBe(true);
	});

	it("a stale proposal is detected, shows its base, and needs the current hash to accept", async () => {
		const { root, ctx } = await game("stale", "guided");
		const proposedFile = join(root, "p.md");
		await writeFile(proposedFile, `${await read(root, PITCH)}Proposed line.\n`);
		const out = await cliOk(
			root,
			"propose",
			SLUG,
			"pitch",
			"--summary",
			"Line",
			"--file",
			proposedFile,
			"--json",
		);
		const { proposal } = JSON.parse(out) as { proposal: string };
		await commitAll(root, "proposal");
		await agentEdit(root, PITCH, "Someone changed the page meanwhile.");

		const [summary] = (await proposalsList(root, SLUG)).proposals;
		expect(summary?.stale).toBe(true);
		const detail = await proposalDetail(root, SLUG, proposal);
		if (!detail.found) throw new Error("proposal not found");
		expect(detail.baseFound).toBe(true);
		expect(detail.baseText).not.toBe(detail.current);

		const blind = await refused(
			decideReviewed(ctx, {
				slug: SLUG,
				proposalId: proposal,
				decision: "accept",
			}),
		);
		expect(blind.code).toBe("refused");
		const wrong = await refused(
			decideReviewed(ctx, {
				slug: SLUG,
				proposalId: proposal,
				decision: "accept",
				expectedCurrentSha256: "0".repeat(64),
			}),
		);
		expect(wrong.code).toBe("conflict");
		const unforced = await refused(
			decideReviewed(ctx, {
				slug: SLUG,
				proposalId: proposal,
				decision: "accept",
				expectedCurrentSha256: detail.currentSha256,
			}),
		);
		expect(unforced.code).toBe("stale");
		const ok = await decideReviewed(ctx, {
			slug: SLUG,
			proposalId: proposal,
			decision: "accept",
			expectedCurrentSha256: detail.currentSha256,
			force: true,
		});
		expect(ok.stale).toBe(true);
		expect((await readDecisions(root, SLUG))[0]?.stale).toBe(true);
	});

	it("locked goals bind agents only: the owner saves, the CLI still refuses", async () => {
		const { root, ctx } = await game("goals-lock", "open");
		await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { locks: ["goals"] },
		});
		await saveGoalsUnlocked(ctx, {
			slug: SLUG,
			goals: [{ id: "fun", title: "Changed", status: "met" }],
			milestones: [],
		});
		expect(await read(root, GOALS)).toMatch(/"Changed"/);
		const before = await read(root, GOALS);
		const agent = await cli(root, "goal", SLUG, "fun", "--title", "Agent edit");
		expect(agent.code).toBe(1);
		expect(agent.stderr).toMatch(/goals is locked/);
		const milestone = await cli(
			root,
			"milestone",
			SLUG,
			"m9",
			"--title",
			"Agent",
		);
		expect(milestone.code).toBe(1);
		expect(await read(root, GOALS)).toBe(before);
	});

	it("plan check view: revert to the owner's version from git, or accept the current one", async () => {
		const { root, ctx } = await game("revert", "strict");
		await agentEdit(root, PITCH, "Strict violation to revert.");
		await agentEdit(root, MECH, "Strict violation to accept.");
		const view = await planCheckView(root, SLUG);
		expect(view.ok).toBe(false);
		const pitch = view.violations.find((v) => v.doc === "pitch");
		expect(pitch?.revert?.action).toBe("restore");
		expect(pitch?.revert?.rev).toMatch(/^[0-9a-f]{40}$/);

		// accept current == `./gametime owner save --doc mechanics`, byte for byte
		const ref = await cloneScratch(root, "ref");
		scratches.push(ref);
		await cliOk(ref, "owner", "save", SLUG, "--doc", "mechanics");
		await recordOwnerVersion(ctx, {
			slug: SLUG,
			docId: "mechanics",
			expectedSha256:
				view.violations.find((v) => v.doc === "mechanics")?.current ?? null,
		});
		const strip = (text: string) =>
			text.replace(/"saved": "[^"]+"/, '"saved": "<t>"');
		expect(strip(await read(root, `content/games/${SLUG}/baseline.json`))).toBe(
			strip(await read(ref, `content/games/${SLUG}/baseline.json`)),
		);

		await revertToOwnerVersion(ctx, {
			slug: SLUG,
			docId: "pitch",
			expectedSha256: pitch?.current ?? null,
		});
		expect(await read(root, PITCH)).not.toMatch(/Strict violation/);
		const after = await planCheck(root);
		expect(after.ok).toBe(true);
	});

	it("an agent-added page in strict mode reverts by deleting it", async () => {
		const { root, ctx } = await game("added", "strict");
		const extra = `content/games/${SLUG}/pages/boss.md`;
		await writeFile(
			join(root, extra),
			'---\ntitle: "Boss"\ntemplate: "free"\norder: 90\n---\nAgent page.\n',
		);
		const view = await planCheckView(root, SLUG);
		const row = view.violations.find((v) => v.doc === "boss");
		expect(row?.change).toBe("added");
		expect(row?.revert?.action).toBe("delete");
		await revertToOwnerVersion(ctx, {
			slug: SLUG,
			docId: "boss",
			expectedSha256: row?.current ?? null,
		});
		expect((await planCheck(root)).ok).toBe(true);
	});

	it("says so when the owner's version is not in git history", async () => {
		const { root, ctx } = await game("no-history", "strict");
		// Owner saves goals (baseline updated) but nothing is committed, then an agent edits.
		await saveSettingsReviewed(ctx, { slug: SLUG, patch: { mode: "open" } });
		await saveGoals(ctx, {
			slug: SLUG,
			goals: [
				{ id: "fun", title: "Owner-only, uncommitted", status: "active" },
			],
			milestones: [],
		});
		const strict = await previewSettings(root, SLUG, { mode: "strict" });
		if (!strict.ok) throw new Error(strict.error);
		await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { mode: "strict" },
			confirm: strict.token,
		});
		await writeFile(
			join(root, GOALS),
			(await read(root, GOALS)).replace("uncommitted", "agent was here"),
		);
		const view = await planCheckView(root, SLUG);
		const row = view.violations.find((v) => v.doc === "goals");
		expect(row?.revert?.rev).toBeNull();
		expect(row?.revert?.unavailable).toMatch(/not in git history/);
		const error = await refused(
			revertToOwnerVersion(ctx, {
				slug: SLUG,
				docId: "goals",
				expectedSha256: row?.current ?? null,
			}),
		);
		expect(error.code).toBe("not-found");
	});
});

/** The context with an agent edit that lands after the caller's checks, while the owner action holds the content lock. */
function interleaved(ctx: OwnerContext, edit: () => void): OwnerContext {
	let fired = false;
	return {
		...ctx,
		now: () => {
			if (!fired) {
				fired = true;
				edit();
			}
			return new Date();
		},
	};
}

const agentEditSync = (root: string, rel: string, line: string) => () =>
	writeFileSync(
		join(root, rel),
		`${readFileSync(join(root, rel), "utf8")}${line}\n`,
	);

/** An entry authored entirely by an agent through the CLI: no baseline.json. */
async function agentConcept(name: string) {
	const root = await makeScratch(name);
	scratches.push(root);
	for (const args of [
		["concept", SLUG, "--title", "Scratch test"],
		["page", SLUG, "mechanics"],
	]) {
		const out = await run(
			"python3",
			[join(root, "gametime"), ...args, "--author", "agent:builder"],
			root,
		);
		if (out.code !== 0) throw new Error(out.stderr);
	}
	await agentEdit(root, PITCH, "Agent: the whole hook, unreviewed.");
	const init = await git(root, "init", "-q", "-b", "main");
	if (init.code !== 0) throw new Error(init.stderr);
	await commitAll(root, "agent concept");
	return { root, ctx: testContext(root) };
}

describe("no owner baseline yet: nothing is recorded unreviewed", () => {
	it("every owner write is refused with needs-review and writes nothing; plancheck stays green", async () => {
		const { root, ctx } = await agentConcept("no-baseline");
		const proposed = (await read(root, MECH)).replace(
			/\n---\n[\s\S]*$/,
			"\n---\nAgent proposal.\n",
		);
		const out = await run(
			"python3",
			[
				join(root, "gametime"),
				"propose",
				SLUG,
				"mechanics",
				"--summary",
				"Rules",
				"--author",
				"agent:builder",
				"--json",
			],
			root,
			proposed,
		);
		expect(out.code).toBe(0);
		const proposalId = (JSON.parse(out.stdout) as { proposal: string })
			.proposal;
		const before = await contentSnapshot(root);
		const attempts: [string, () => Promise<unknown>][] = [
			[
				"savePage",
				() =>
					savePage(ctx, {
						slug: SLUG,
						pageId: "pitch",
						title: "Pitch",
						body: "Owner text.\n",
					}),
			],
			[
				"new page",
				() => createPageFromTemplate(ctx, { slug: SLUG, template: "pillars" }),
			],
			[
				"saveGoals",
				() => saveGoals(ctx, { slug: SLUG, goals: [], milestones: [] }),
			],
			[
				"saveMoodboard",
				() => saveMoodboard(ctx, { slug: SLUG, references: [] }),
			],
			[
				"settings",
				() =>
					saveGameSettings(ctx, {
						slug: SLUG,
						patch: { title: "Owner title" },
					}),
			],
			[
				"settings (area D, no review)",
				() =>
					saveSettingsReviewed(ctx, { slug: SLUG, patch: { mode: "guided" } }),
			],
			[
				"accept",
				() =>
					decideReviewed(ctx, { slug: SLUG, proposalId, decision: "accept" }),
			],
			[
				"record one (the CLI records all on a first save)",
				() =>
					recordBaseline(ctx, {
						slug: SLUG,
						docs: ["pitch"],
						reviewed: { pitch: "0".repeat(64) },
					}),
			],
		];
		for (const [what, attempt] of attempts) {
			const error = await refused(attempt());
			expect(error.code, what).toBe("needs-review");
		}
		expect(await contentSnapshot(root)).toEqual(before);
		const check = await planCheck(root);
		expect(check.code).toBe(0);
		expect(check.ok).toBe(true);

		// Rejecting records nothing, so it is allowed.
		await decideReviewed(ctx, { slug: SLUG, proposalId, decision: "reject" });
		expect((await planCheck(root)).ok).toBe(true);
	});

	it("a reviewed first save records what `owner save` records; owner writes then work", async () => {
		const { root, ctx } = await agentConcept("first-save");
		const preview = await previewFirstSave(root, SLUG);
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.reason).toBe("first-save");
		expect(preview.unseen.map((doc) => doc.id).sort()).toEqual([
			"mechanics",
			"pitch",
			"settings",
		]);

		// An agent edit after the review: the token no longer matches.
		await agentEdit(root, MECH, "Agent edit after the review.");
		const stale = await refused(
			recordFirstSave(ctx, { slug: SLUG, confirm: preview.token }),
		);
		expect(stale.code).toBe("needs-review");

		const again = await previewFirstSave(root, SLUG);
		if (!again.ok) throw new Error(again.error);
		const ref = await cloneScratch(root, "ref");
		scratches.push(ref);
		await cliOk(ref, "owner", "save", SLUG);
		await recordFirstSave(ctx, { slug: SLUG, confirm: again.token });
		expect(await contentSnapshot(root)).toEqual(await contentSnapshot(ref));
		expect((await planCheck(root)).ok).toBe(true);

		await savePage(ctx, {
			slug: SLUG,
			pageId: "pitch",
			title: "Pitch",
			body: "Owner text.\n",
		});
		expect((await planCheck(root)).ok).toBe(true);
		expect((await previewFirstSave(root, SLUG)).ok).toBe(false);
	});

	it("the settings first save still works through the review panel flow", async () => {
		const { root, ctx } = await agentConcept("first-settings");
		const preview = await previewSettings(root, SLUG, { mode: "guided" });
		if (!preview.ok) throw new Error(preview.error);
		expect(preview.reason).toBe("first-save");
		await saveSettingsReviewed(ctx, {
			slug: SLUG,
			patch: { mode: "guided" },
			confirm: preview.token,
		});
		expect((await planCheck(root)).ok).toBe(true);
		await agentEdit(root, MECH, "Guided edit without a proposal.");
		expect((await planCheck(root)).violations).toEqual([
			expect.objectContaining({ doc: "mechanics", rule: "guided" }),
		]);
	});

	it("entries created in SlopPipe need no extra step", async () => {
		const root = await makeScratch("ui-concept");
		scratches.push(root);
		const ctx = testContext(root);
		await createConcept(ctx, { slug: SLUG, title: "Scratch test" });
		await savePage(ctx, {
			slug: SLUG,
			pageId: "pitch",
			title: "Pitch",
			body: "Owner text.\n",
		});
		const check = await planCheck(root);
		expect(check.code).toBe(0);
		expect(check.ok).toBe(true);
	});
});

describe("check and write are one step under the content lock", () => {
	it("settings: an agent edit landing after the review check is refused, not recorded", async () => {
		const { root, ctx } = await game("race-settings", "open");
		await agentEdit(root, PITCH, "Reviewed agent edit.");
		const preview = await previewSettings(root, SLUG, { mode: "strict" });
		if (!preview.ok) throw new Error(preview.error);
		const baseline = await read(root, `content/games/${SLUG}/baseline.json`);
		const settings = await read(root, `content/games/${SLUG}/settings.json`);
		const error = await refused(
			saveSettingsReviewed(
				interleaved(
					ctx,
					agentEditSync(root, PITCH, "Edit that lands during the save."),
				),
				{ slug: SLUG, patch: { mode: "strict" }, confirm: preview.token },
			),
		);
		expect(error.code).toBe("needs-review");
		expect(error.message).toMatch(/pitch changed since you reviewed/);
		expect(await read(root, `content/games/${SLUG}/baseline.json`)).toBe(
			baseline,
		);
		expect(await read(root, `content/games/${SLUG}/settings.json`)).toBe(
			settings,
		);
		expect(await read(root, PITCH)).toMatch(/lands during the save/);
		// Still open, nothing blessed: the plan check passes, and a fresh review lists pitch.
		expect((await planCheck(root)).ok).toBe(true);
		const again = await previewSettings(root, SLUG, { mode: "strict" });
		if (!again.ok) throw new Error(again.error);
		expect(again.unseen.map((doc) => doc.id)).toEqual(["pitch"]);
	});

	it("accept current: an agent edit after the owner looked is refused", async () => {
		const { root, ctx } = await game("race-accept", "strict");
		await agentEdit(root, MECH, "Strict edit the owner looked at.");
		const view = await planCheckView(root, SLUG);
		const row = view.violations.find((v) => v.doc === "mechanics");
		const baseline = await read(root, `content/games/${SLUG}/baseline.json`);
		const error = await refused(
			recordOwnerVersion(
				interleaved(ctx, agentEditSync(root, MECH, "A later edit.")),
				{
					slug: SLUG,
					docId: "mechanics",
					expectedSha256: row?.current ?? null,
				},
			),
		);
		expect(error.code).toBe("needs-review");
		expect(await read(root, `content/games/${SLUG}/baseline.json`)).toBe(
			baseline,
		);
		expect((await planCheck(root)).violations).toEqual([
			expect.objectContaining({ doc: "mechanics", rule: "strict" }),
		]);
	});

	it("proposal accept: a target edit after the owner's review is refused", async () => {
		const { root, ctx } = await game("race-proposal", "guided");
		const proposed = (await read(root, PITCH)).replace(
			/\n---\n[\s\S]*$/,
			"\n---\nProposed hook.\n",
		);
		const out = await run(
			"python3",
			[
				join(root, "gametime"),
				"propose",
				SLUG,
				"pitch",
				"--summary",
				"Hook",
				"--author",
				"agent:builder",
				"--json",
			],
			root,
			proposed,
		);
		const proposalId = (JSON.parse(out.stdout) as { proposal: string })
			.proposal;
		// Not stale when checked: the accept still needs the target at the proposal's base.
		const first = await refused(
			decideReviewed(
				interleaved(ctx, agentEditSync(root, PITCH, "Direct agent edit.")),
				{ slug: SLUG, proposalId, decision: "accept" },
			),
		);
		expect(first.code).toBe("conflict");
		// Stale now: the owner reviews the current version, then another edit lands.
		const detail = await proposalDetail(root, SLUG, proposalId);
		if (!detail.found) throw new Error("no proposal");
		expect(detail.stale).toBe(true);
		const second = await refused(
			decideReviewed(
				interleaved(ctx, agentEditSync(root, PITCH, "Second agent edit.")),
				{
					slug: SLUG,
					proposalId,
					decision: "accept",
					expectedCurrentSha256: detail.currentSha256,
				},
			),
		);
		expect(second.code).toBe("conflict");
		expect(await read(root, PITCH)).toMatch(/Second agent edit/);
		expect(await read(root, PITCH)).not.toMatch(/Proposed hook/);
		expect((await proposalsList(root, SLUG)).proposals).toHaveLength(1);
		// Accepting the version the owner actually sees goes through.
		const fresh = await proposalDetail(root, SLUG, proposalId);
		if (!fresh.found) throw new Error("no proposal");
		await decideReviewed(ctx, {
			slug: SLUG,
			proposalId,
			decision: "accept",
			expectedCurrentSha256: fresh.currentSha256,
			force: true,
		});
		expect(await read(root, PITCH)).toBe(proposed);
		expect((await planCheck(root)).ok).toBe(true);
	});
});
