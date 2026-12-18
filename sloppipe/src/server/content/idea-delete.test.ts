import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	createConcept,
	createIdea,
	deleteIdea,
	OwnerError,
	promoteIdea,
	saveMoodboard,
	updateIdea,
} from "./owner";
import {
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "./testing/scratch";

// deleteIdea (inbox "Delete"): removes the idea and its own files/<id>/
// folder in one owner action; refuses, writing nothing, while a promoted
// concept still cites the idea or a mood board uses one of its files.

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));

const onDisk = (root: string, rel: string) =>
	stat(join(root, rel)).then(
		() => true,
		() => false,
	);

async function setup() {
	const root = await makeScratch("idea-delete");
	scratches.push(root);
	const writes: { paths: string[]; subject: string }[] = [];
	const ctx = testContext(root, writes);
	const idea = await createIdea(ctx, { text: "Crab repairs cables" });
	const dir = `content/inbox/files/${idea.id}`;
	await mkdir(join(root, dir), { recursive: true });
	const files = [`${dir}/a.txt`, `${dir}/b.txt`];
	for (const file of files) await writeFile(join(root, file), `${file}\n`);
	await updateIdea(ctx, { id: idea.id, patch: { attachments: files } });
	writes.length = 0;
	return { root, ctx, writes, id: idea.id, dir, files };
}

describe("deleteIdea", () => {
	it("removes the idea, its files and the folder in one commit request", async () => {
		const { root, ctx, writes, id, dir, files } = await setup();
		const result = await deleteIdea(ctx, { id });
		expect(await onDisk(root, `content/inbox/${id}.md`)).toBe(false);
		expect(await onDisk(root, dir)).toBe(false);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.subject).toBe(`docs(inbox): delete idea ${id}`);
		expect(writes[0]?.paths.sort()).toEqual(
			[`content/inbox/${id}.md`, ...files].sort(),
		);
		expect(result.paths.length).toBe(3);
		expect((await cliValidate(root)).errors).toEqual([]);
	});

	it("refuses a stale expectedSha256 and an unknown idea", async () => {
		const { root, ctx, id } = await setup();
		await expect(
			deleteIdea(ctx, { id, expectedSha256: "0".repeat(64) }),
		).rejects.toMatchObject({ code: "conflict" });
		await expect(
			deleteIdea(ctx, { id: "20200101-nothing" }),
		).rejects.toMatchObject({ code: "not-found" });
		expect(await onDisk(root, `content/inbox/${id}.md`)).toBe(true);
	});

	it("refuses while a promoted concept still exists, allows it once the concept is gone", async () => {
		const { root, ctx, writes, id, files } = await setup();
		await promoteIdea(ctx, { ideaId: id, slug: "crab-fix" });
		writes.length = 0;
		const refused = await deleteIdea(ctx, { id }).catch((e: unknown) => e);
		expect(refused).toBeInstanceOf(OwnerError);
		expect((refused as OwnerError).code).toBe("refused");
		expect((refused as OwnerError).message).toContain("crab-fix");
		expect(writes).toEqual([]);
		expect(await onDisk(root, files[0] as string)).toBe(true);
		expect((await cliValidate(root)).errors).toEqual([]);

		await rm(join(root, "content/games/crab-fix"), { recursive: true });
		await deleteIdea(ctx, { id });
		expect(await onDisk(root, `content/inbox/${id}.md`)).toBe(false);
	});

	it("refuses while a mood board references one of its files", async () => {
		const { root, ctx, writes, id, files } = await setup();
		await createConcept(ctx, { slug: "other-game", title: "Other" });
		await saveMoodboard(ctx, {
			slug: "other-game",
			references: [
				{
					id: "pinned",
					kind: "file",
					title: "Pinned",
					note: "n",
					take: "t",
					source: "owner",
					added: "2026-12-17",
					file: files[1] as string,
				},
			],
		});
		writes.length = 0;
		await expect(deleteIdea(ctx, { id })).rejects.toMatchObject({
			code: "refused",
			message: expect.stringContaining("other-game"),
		});
		expect(writes).toEqual([]);
		expect(await onDisk(root, files[0] as string)).toBe(true);
		expect(await onDisk(root, `content/inbox/${id}.md`)).toBe(true);
	});

	it("deletes an idea that never had attachments", async () => {
		const root = await makeScratch("idea-delete-plain");
		scratches.push(root);
		const ctx = testContext(root, []);
		const { id } = await createIdea(ctx, { text: "No files here" });
		await deleteIdea(ctx, { id });
		expect(await onDisk(root, `content/inbox/${id}.md`)).toBe(false);
		expect((await cliValidate(root)).errors).toEqual([]);
	});
});
