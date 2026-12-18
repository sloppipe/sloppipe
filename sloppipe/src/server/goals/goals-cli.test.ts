import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	bulkUpdateFeedback,
	createFeedback,
	renderGoals,
	saveGoals,
	setMilestoneAcceptance,
	updateFeedback,
} from "../content/owner";
import { listFeedback } from "../content/reads";
import {
	cli,
	cliOk,
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "../content/testing/scratch";
import { evidenceDigest } from "./digest";

// The app and the reference CLI write the same goals.json and feedback files
// (CONTENT.md sections 5 and 9b). Guards the acceptance invariant: the
// owner's mark is bound to the evidence digest both implementations compute,
// so the CLI sees an app acceptance as valid and a later evidence change as
// void, and owner saves never drop or invent a mark.

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));
async function scratch(name: string) {
	const root = await makeScratch(name);
	scratches.push(root);
	return root;
}
const read = (root: string, rel: string) => readFile(join(root, rel), "utf8");
const GOALS = "content/games/crab/goals.json";

async function gates(root: string) {
	return JSON.parse((await cli(root, "gates", "crab", "--json")).stdout) as {
		milestones: { id: string; acceptance: string; passed: boolean }[];
		track: { gate: string; state: string }[];
	};
}

describe("goals: app and CLI agree", () => {
	it("acceptance written by the app is valid for the CLI; the gate passes; edits void it", async () => {
		const root = await scratch("goals");
		await cliOk(root, "concept", "crab", "--title", "Crab Fix");
		await cliOk(root, "owner", "save", "crab");
		await cliOk(root, "goal", "crab", "fun", "--title", "Fun in a minute");
		await cliOk(
			root,
			"milestone",
			"crab",
			"m1",
			"--title",
			"Paper prototype",
			"--goal",
			"fun",
			"--gate",
			"prototype",
		);
		const note = JSON.parse(
			await cliOk(root, "note", "crab", "Played it twice", "--json"),
		).path as string;
		await cliOk(
			root,
			"milestone",
			"crab",
			"m1",
			"--evidence",
			note,
			"--status",
			"done",
		);
		const cliText = await read(root, GOALS);
		const parsed = JSON.parse(cliText);
		// Byte-equal rendering.
		expect(renderGoals(parsed.goals, parsed.milestones)).toBe(cliText);
		expect(evidenceDigest(parsed.milestones[0].evidence)).toMatch(
			/^[0-9a-f]{64}$/,
		);

		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(root, writes);
		await setMilestoneAcceptance(ctx, {
			slug: "crab",
			id: "m1",
			action: "accept",
		});
		expect(writes).toHaveLength(1);
		expect(writes[0]?.subject).toBe("docs(crab): accept milestone m1");
		const accepted = JSON.parse(await read(root, GOALS)).milestones[0];
		expect(Object.keys(accepted.accepted)).toEqual(["by", "at", "evidence"]);
		let g = await gates(root);
		expect(g.milestones[0]?.acceptance).toBe("accepted");
		expect(g.track[0]).toMatchObject({ gate: "prototype", state: "passed" });
		expect((await cliValidate(root)).warnings ?? []).toEqual([]);
		// The CLI refuses to move an accepted milestone.
		expect(
			(await cli(root, "milestone", "crab", "m1", "--status", "active")).code,
		).toBe(1);

		// An owner save of the goals keeps the mark, even when the client sends none.
		const now = JSON.parse(await read(root, GOALS));
		const { accepted: _drop, ...bare } = now.milestones[0];
		await saveGoals(ctx, {
			slug: "crab",
			goals: now.goals,
			milestones: [{ ...bare, title: "Paper prototype, twice" }],
		});
		expect(JSON.parse(await read(root, GOALS)).milestones[0].accepted).toEqual(
			accepted.accepted,
		);
		// ...and cannot forge one.
		await saveGoals(ctx, {
			slug: "crab",
			goals: now.goals,
			milestones: [
				{
					...bare,
					accepted: {
						by: "owner",
						at: "2020-01-01T00:00:00Z",
						evidence: "0".repeat(64),
					},
				},
			],
		});
		expect(JSON.parse(await read(root, GOALS)).milestones[0].accepted).toEqual(
			accepted.accepted,
		);

		// Evidence changed after acceptance: the CLI calls it void and reopens the gate.
		const edited = JSON.parse(await read(root, GOALS));
		edited.milestones[0].evidence.push("content/games/crab/pages/pitch.md");
		await saveGoals(ctx, {
			slug: "crab",
			goals: edited.goals,
			milestones: edited.milestones,
		});
		g = await gates(root);
		expect(g.milestones[0]?.acceptance).toBe("void");
		expect(g.track[0]?.state).toBe("open");

		// Reopen: mark gone, status active, done date dropped; the CLI may edit it again.
		await setMilestoneAcceptance(ctx, {
			slug: "crab",
			id: "m1",
			action: "reopen",
		});
		const reopened = JSON.parse(await read(root, GOALS)).milestones[0];
		expect(reopened.status).toBe("active");
		expect(reopened.accepted).toBeUndefined();
		expect(reopened.done).toBeUndefined();
		expect(
			(await cli(root, "milestone", "crab", "m1", "--gate", "vertical-slice"))
				.code,
		).toBe(0);
		// Accepting a milestone that is not done is refused.
		await expect(
			setMilestoneAcceptance(ctx, { slug: "crab", id: "m1", action: "accept" }),
		).rejects.toThrow(/only a done milestone/);
		expect((await cliValidate(root)).errors).toEqual([]);
	}, 60_000);
});

describe("feedback: app and CLI agree", () => {
	it("entries written by either side read, triage and validate on the other", async () => {
		const root = await scratch("feedback");
		await cliOk(root, "concept", "crab", "--title", "Crab Fix");
		await cliOk(root, "milestone", "crab", "m1", "--title", "Loop");
		const ctx = testContext(root);
		const app = await createFeedback(ctx, {
			slug: "crab",
			text: "Title text is tiny on a phone\nsecond line",
			who: "owner",
			source: "owner",
			rating: 3,
			tags: ["ui"],
		});
		const fromCli = JSON.parse(
			await cliOk(
				root,
				"feedback",
				"crab",
				"add",
				"Jump feels floaty",
				"--rating",
				"2",
				"--author",
				"agent:playtester",
				"--json",
			),
		).feedback as string;
		const listed = JSON.parse(
			await cliOk(root, "feedback", "crab", "list", "--json"),
		).items as { id: string; source: string; rating: number }[];
		expect(listed.map((x) => x.id).sort()).toEqual([app.id, fromCli].sort());
		expect(listed.find((x) => x.id === app.id)).toMatchObject({
			source: "owner",
			rating: 3,
		});

		await bulkUpdateFeedback(ctx, {
			slug: "crab",
			ids: [app.id, fromCli],
			patch: { status: "triaged", milestone: "m1", addTags: ["round-1"] },
		});
		await cliOk(
			root,
			"feedback",
			"crab",
			"resolve",
			fromCli,
			"--note",
			"Gravity lowered",
		);
		await updateFeedback(ctx, {
			slug: "crab",
			id: fromCli,
			patch: { status: "closed" },
		});
		const text = await read(root, `content/games/crab/feedback/${fromCli}.md`);
		const keys = [...text.matchAll(/^([a-z_]+): /gm)].map((m) => m[1]);
		expect(keys).toEqual([
			"who",
			"source",
			"created",
			"status",
			"rating",
			"tags",
			"milestone",
			"resolution",
			"resolved_by",
			"resolved",
		]);
		expect(text).toContain('status: "closed"');
		expect(text).toContain('tags: ["round-1"]');
		// The owner closed it: the CLI refuses to touch it.
		expect(
			(await cli(root, "feedback", "crab", "resolve", fromCli, "--note", "x"))
				.code,
		).toBe(1);

		const entries = await listFeedback(root, "crab");
		expect(entries.find((e) => e.id === app.id)).toMatchObject({
			status: "triaged",
			milestone: "m1",
			tags: ["ui", "round-1"],
			text: "Title text is tiny on a phone\nsecond line",
		});
		expect((await cliValidate(root)).errors).toEqual([]);
		const ctxPack = JSON.parse(
			await cliOk(root, "context", "crab", "--json"),
		).feedback;
		expect(ctxPack).toMatchObject({
			open: 1,
			counts: { triaged: 1, closed: 1 },
		});
	}, 60_000);
});
