import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { COMMIT_REQUEST_FILE, requestCommit } from "./commit-request";
import { createIdea, type OwnerContext, updateIdea } from "./owner";
import {
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "./testing/scratch";

// Capturing an idea with attachments: the idea is created without a commit
// request (deferCommit), the files are stored, and the closing updateIdea
// (capture) makes the ONE request that covers the idea file and both files.

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));

describe("idea capture with attachments", () => {
	it("issues one commit request covering the idea and its two attachments", async () => {
		const root = await makeScratch("idea-capture");
		scratches.push(root);
		const requestDir = join(root, ".sloppipe-test-run");
		// Same shape as the live context: afterWrite coalesces through the real request file.
		const base = testContext(root, []);
		const calls: { subject: string; commit: boolean }[] = [];
		const ctx: OwnerContext = {
			...base,
			afterWrite: async (paths, subject, options) => {
				calls.push({ subject, commit: options?.commit !== false });
				if (options?.commit !== false)
					await requestCommit(requestDir, { subject, paths });
			},
		};
		const created = await createIdea(ctx, {
			text: "A crab that repairs cables",
			deferCommit: true,
		});
		const dir = `content/inbox/files/${created.id}`;
		await mkdir(join(root, dir), { recursive: true });
		const files = [`${dir}/one.txt`, `${dir}/two.txt`];
		for (const file of files) await writeFile(join(root, file), `${file}\n`);
		// Nothing asked for a commit yet: the idea alone would be a half capture.
		await expect(
			readFile(join(requestDir, COMMIT_REQUEST_FILE), "utf8"),
		).rejects.toThrow();
		await updateIdea(ctx, {
			id: created.id,
			capture: true,
			patch: { attachments: files },
		});
		const request = JSON.parse(
			await readFile(join(requestDir, COMMIT_REQUEST_FILE), "utf8"),
		) as { subject: string; paths: string[] };
		expect(calls.filter((c) => c.commit)).toHaveLength(1);
		expect(request.subject).toBe(`docs(inbox): add idea ${created.id}`);
		expect([...request.paths].sort()).toEqual(
			[`content/inbox/${created.id}.md`, ...files].sort(),
		);
		expect(
			await readFile(join(root, `content/inbox/${created.id}.md`), "utf8"),
		).toContain("one.txt");
		expect((await cliValidate(root)).errors).toEqual([]);
	});

	it("closing a capture with no attachments still requests the idea's commit", async () => {
		const root = await makeScratch("idea-capture-none");
		scratches.push(root);
		const writes: { paths: string[]; subject: string }[] = [];
		const ctx = testContext(root, writes);
		const created = await createIdea(ctx, {
			text: "Only text",
			deferCommit: true,
		});
		expect(writes).toEqual([]);
		await updateIdea(ctx, { id: created.id, capture: true, patch: {} });
		expect(writes).toEqual([
			{
				paths: [`content/inbox/${created.id}.md`],
				subject: `docs(inbox): add idea ${created.id}`,
			},
		]);
	});

	it("without files the capture is one ordinary add-idea request", async () => {
		const root = await makeScratch("idea-capture-plain");
		scratches.push(root);
		const writes: { paths: string[]; subject: string }[] = [];
		const created = await createIdea(testContext(root, writes), {
			text: "Plain",
		});
		expect(writes).toHaveLength(1);
		expect(writes[0]?.subject).toBe(`docs(inbox): add idea ${created.id}`);
	});
});
