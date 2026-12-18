import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createIdea, promoteIdea, updateIdea } from "../content/owner";
import {
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "../content/testing/scratch";
import { bulkEditIdeas } from "./bulk";

// Bulk archive / unarchive / tag over several ideas: one owner write per
// idea, the same bytes a single edit makes, and the tree validates after.

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));

async function setup() {
	const root = await makeScratch("bulk");
	scratches.push(root);
	const writes: { paths: string[]; subject: string }[] = [];
	const ctx = testContext(root, writes);
	const ids: string[] = [];
	for (const [text, tags] of [
		["First idea", ["puzzle"]],
		["Second idea", []],
		["Third idea", ["puzzle", "crab"]],
	] as const) {
		ids.push((await createIdea(ctx, { text, tags: [...tags] })).id);
	}
	writes.length = 0;
	return { root, ctx, ids: ids as [string, string, string], writes };
}

const front = async (root: string, id: string) =>
	readFile(join(root, `content/inbox/${id}.md`), "utf8");

describe("bulkEditIdeas", () => {
	it("archives several ideas, one write and one commit subject each", async () => {
		const { root, ctx, ids, writes } = await setup();
		const out = await bulkEditIdeas(ctx, [ids[0], ids[2]], { kind: "archive" });
		expect(out.changed).toEqual([ids[0], ids[2]]);
		expect(await front(root, ids[0])).toContain('status: "archived"');
		expect(await front(root, ids[1])).toContain('status: "new"');
		expect(await front(root, ids[2])).toContain('status: "archived"');
		expect(writes.map((w) => w.subject)).toEqual([
			`docs(inbox): archive idea ${ids[0]}`,
			`docs(inbox): archive idea ${ids[2]}`,
		]);
		expect((await cliValidate(root)).errors).toEqual([]);
	});

	it("archiving twice changes nothing the second time; unarchive restores as kept", async () => {
		const { root, ctx, ids } = await setup();
		await bulkEditIdeas(ctx, [ids[0]], { kind: "archive" });
		const again = await bulkEditIdeas(ctx, [ids[0], ids[1]], {
			kind: "archive",
		});
		expect(again).toMatchObject({ changed: [ids[1]], unchanged: [ids[0]] });
		const back = await bulkEditIdeas(ctx, [ids[0], ids[2]], {
			kind: "unarchive",
		});
		expect(back).toMatchObject({ changed: [ids[0]], unchanged: [ids[2]] });
		expect(await front(root, ids[0])).toContain('status: "kept"');
	});

	it("adds tags without duplicates and keeps the existing order; removes tags", async () => {
		const { root, ctx, ids } = await setup();
		const out = await bulkEditIdeas(ctx, ids, {
			kind: "tag",
			tags: ["crab", "audio"],
		});
		expect(out.changed).toEqual(ids);
		expect(await front(root, ids[0])).toContain(
			'tags: ["puzzle", "crab", "audio"]',
		);
		expect(await front(root, ids[1])).toContain('tags: ["crab", "audio"]');
		expect(await front(root, ids[2])).toContain(
			'tags: ["puzzle", "crab", "audio"]',
		);
		const again = await bulkEditIdeas(ctx, ids, {
			kind: "tag",
			tags: ["crab"],
		});
		expect(again.changed).toEqual([]);
		expect(again.unchanged).toEqual(ids);
		const removed = await bulkEditIdeas(ctx, ids, {
			kind: "untag",
			tags: ["puzzle"],
		});
		expect(removed.changed).toEqual([ids[0], ids[2]]);
		expect(await front(root, ids[2])).toContain('tags: ["crab", "audio"]');
		expect((await cliValidate(root)).errors).toEqual([]);
	});

	it("bulk edits equal the same single edits byte for byte", async () => {
		const bulk = await setup();
		const single = await setup();
		await bulkEditIdeas(bulk.ctx, [bulk.ids[1]], { kind: "tag", tags: ["x"] });
		await updateIdea(single.ctx, { id: single.ids[1], patch: { tags: ["x"] } });
		const strip = (text: string) =>
			text.replace(/^created: .*$/m, "").replace(/^title: .*$/m, "");
		expect(strip(await front(bulk.root, bulk.ids[1]))).toBe(
			strip(await front(single.root, single.ids[1])),
		);
	});

	it("skips promoted ideas on archive and reports missing ones without stopping", async () => {
		const { root, ctx, ids } = await setup();
		await promoteIdea(ctx, { ideaId: ids[1], slug: "second-concept" });
		const out = await bulkEditIdeas(ctx, [ids[1], "20261217-ghost", ids[0]], {
			kind: "archive",
		});
		expect(out.skipped).toEqual([
			{ id: ids[1], reason: "Promoted ideas stay with their concept" },
		]);
		expect(out.failed).toMatchObject([
			{ id: "20261217-ghost", error: "No such idea" },
		]);
		expect(out.changed).toEqual([ids[0]]);
		expect(await front(root, ids[1])).toContain('status: "promoted"');
	});

	it("deletes several ideas, one write each; a promoted idea is reported, not deleted", async () => {
		const { root, ctx, ids, writes } = await setup();
		await promoteIdea(ctx, { ideaId: ids[1], slug: "crab-fix" });
		writes.length = 0;
		const out = await bulkEditIdeas(ctx, ids, { kind: "delete" });
		expect(out.changed).toEqual([ids[0], ids[2]]);
		expect(out.failed.map((f) => f.id)).toEqual([ids[1]]);
		expect(out.failed[0]?.error).toContain("crab-fix");
		expect(writes.map((w) => w.subject)).toEqual([
			`docs(inbox): delete idea ${ids[0]}`,
			`docs(inbox): delete idea ${ids[2]}`,
		]);
		await expect(front(root, ids[0])).rejects.toThrow();
		expect(await front(root, ids[1])).toContain('status: "promoted"');
		expect((await cliValidate(root)).errors).toEqual([]);
	});
});
