import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createConcept, OwnerError, saveMoodboard } from "../content/owner";
import { readBoard } from "../content/reads";
import {
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "../content/testing/scratch";
import { storeUpload } from "../content/upload";
import {
	addReference,
	moveReference,
	newFileReference,
	newLinkReference,
	nudgeReference,
	type Reference,
	removeReference,
	toStored,
	updateReference,
} from "./ops";

// The mood board the way the UI drives it: upload the bytes, build the next
// list with ops.ts, saveMoodboard. After every step the board.json bytes,
// the files on disk and `./gametime validate` must agree with CONTENT.md
// section 5 (hashes recomputed from disk, no unlisted file, no new warning).

const PNG = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
	0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
]);
const SLUG = "scratch-test";
const DIR = `content/games/${SLUG}/moodboard`;

const scratches: string[] = [];
afterAll(() => removeScratch(...scratches));

async function setup() {
	const root = await makeScratch("moodboard");
	scratches.push(root);
	const writes: { paths: string[]; subject: string }[] = [];
	const ctx = testContext(root, writes);
	await createConcept(ctx, { slug: SLUG, title: "Scratch test" });
	writes.length = 0;
	return { root, ctx, writes };
}

async function upload(root: string, name: string) {
	return storeUpload(root, {
		target: { kind: "moodboard", slug: SLUG },
		filename: name,
		bytes: PNG,
	});
}

async function current(root: string) {
	const board = await readBoard(root, SLUG);
	return {
		board,
		refs: board.references.map((ref) => toStored(ref as Reference)),
		sha: board.sha256,
	};
}

const fields = {
	title: "Dusk palette",
	note: "Taken on a walk.",
	take: "The orange-to-teal gradient only.",
	source: "Owner's own photo",
	tags: ["palette"],
};
const NOW = new Date("2026-12-17T20:00:00Z");

const files = async (root: string) =>
	(await readdir(join(root, DIR, "files")).catch(() => [])).sort();
const noNew = async (root: string) => {
	const report = await cliValidate(root);
	expect(report.errors).toEqual([]);
	return report;
};

describe("mood board writes", () => {
	it("add a file reference: file stays, board.json lists it with hash, bytes and type", async () => {
		const { root, ctx, writes } = await setup();
		const stored = await upload(root, "Dusk Photo.png");
		const { refs, sha } = await current(root);
		const ref = newFileReference(
			refs,
			{ ...fields, file: stored.file, media_type: stored.media_type },
			NOW,
		);
		const out = await saveMoodboard(ctx, {
			slug: SLUG,
			references: addReference(refs, ref),
			expectedSha256: sha,
		});
		expect(out.paths).toContain(`${DIR}/board.json`);
		expect(writes[0]?.subject).toBe(`docs(${SLUG}): update mood board`);
		const text = await readFile(join(root, DIR, "board.json"), "utf8");
		expect(JSON.parse(text)).toEqual({
			contract: 1,
			references: [
				{
					id: "dusk-palette",
					kind: "file",
					title: "Dusk palette",
					note: "Taken on a walk.",
					take: "The orange-to-teal gradient only.",
					source: "Owner's own photo",
					added: "2026-12-17",
					file: `${DIR}/files/Dusk-Photo.png`,
					sha256: stored.sha256,
					bytes: PNG.byteLength,
					media_type: "image/png",
					tags: ["palette"],
				},
			],
		});
		expect(text.endsWith("\n")).toBe(true);
		expect(await files(root)).toEqual(["Dusk-Photo.png"]);
		const report = await noNew(root);
		expect(JSON.stringify(report)).not.toContain("not listed");
		// the baseline records the owner's save (a locked or strict board would otherwise flag it)
		const baseline = JSON.parse(
			await readFile(join(root, `content/games/${SLUG}/baseline.json`), "utf8"),
		);
		expect(baseline.docs.moodboard).toMatch(/^[0-9a-f]{64}$/);
	});

	it("add a link reference: no file keys, https only", async () => {
		const { root, ctx } = await setup();
		const { refs, sha } = await current(root);
		const link = newLinkReference(
			refs,
			{ ...fields, title: "Shop site", url: "https://example.org/", tags: [] },
			NOW,
		);
		await saveMoodboard(ctx, {
			slug: SLUG,
			references: addReference(refs, link),
			expectedSha256: sha,
		});
		const board = JSON.parse(
			await readFile(join(root, DIR, "board.json"), "utf8"),
		);
		expect(board.references[0]).toEqual({
			id: "shop-site",
			kind: "link",
			title: "Shop site",
			note: "Taken on a walk.",
			take: "The orange-to-teal gradient only.",
			source: "Owner's own photo",
			added: "2026-12-17",
			url: "https://example.org/",
		});
		await noNew(root);
		const bad = newLinkReference(
			refs,
			{ ...fields, url: "javascript:alert(1)", tags: [] },
			NOW,
		);
		await expect(
			saveMoodboard(ctx, { slug: SLUG, references: [bad] }),
		).rejects.toBeInstanceOf(OwnerError);
	});

	it("edit changes only that reference's fields; the file hash is recomputed from disk", async () => {
		const { root, ctx } = await setup();
		const stored = await upload(root, "a.png");
		const one = newFileReference(
			[],
			{ ...fields, file: stored.file, media_type: "image/png" },
			NOW,
		);
		await saveMoodboard(ctx, { slug: SLUG, references: [one] });
		const before = await current(root);
		const edited = updateReference(before.refs, "dusk-palette", {
			take: "Only the teal.",
			source: " Owner's photo, 2026 ",
			tags: [],
		});
		await saveMoodboard(ctx, {
			slug: SLUG,
			references: edited,
			expectedSha256: before.sha,
		});
		const after = await current(root);
		expect(after.refs[0]).toMatchObject({
			take: "Only the teal.",
			source: "Owner's photo, 2026",
			sha256: stored.sha256,
			bytes: PNG.byteLength,
		});
		expect(after.refs[0]?.tags).toBeUndefined();
		await noNew(root);
	});

	it("reorder rewrites only the array order", async () => {
		const { root, ctx } = await setup();
		let refs = [] as ReturnType<typeof toStored>[];
		for (const title of ["One", "Two", "Three"])
			refs = addReference(
				refs,
				newLinkReference(
					refs,
					{ ...fields, title, url: "https://example.org/", tags: [] },
					NOW,
				),
			);
		await saveMoodboard(ctx, { slug: SLUG, references: refs });
		const ids = async () => (await current(root)).refs.map((r) => r.id);
		expect(await ids()).toEqual(["one", "two", "three"]);
		let next = moveReference((await current(root)).refs, "three", 0);
		await saveMoodboard(ctx, {
			slug: SLUG,
			references: next,
			expectedSha256: (await current(root)).sha,
		});
		expect(await ids()).toEqual(["three", "one", "two"]);
		next = nudgeReference((await current(root)).refs, "three", 1);
		await saveMoodboard(ctx, { slug: SLUG, references: next });
		expect(await ids()).toEqual(["one", "three", "two"]);
		// moving past an end is a no-op write (same bytes)
		const sameAgain = nudgeReference((await current(root)).refs, "one", -1);
		const noop = await saveMoodboard(ctx, {
			slug: SLUG,
			references: sameAgain,
		});
		expect(noop.paths).toEqual([]);
		await noNew(root);
	});

	it("remove deletes the reference and its own file in one action", async () => {
		const { root, ctx } = await setup();
		const a = await upload(root, "a.png");
		const b = await upload(root, "b.png");
		let refs = addReference(
			[],
			newFileReference(
				[],
				{ ...fields, title: "A", file: a.file, media_type: "image/png" },
				NOW,
			),
		);
		refs = addReference(
			refs,
			newFileReference(
				refs,
				{ ...fields, title: "B", file: b.file, media_type: "image/png" },
				NOW,
			),
		);
		await saveMoodboard(ctx, { slug: SLUG, references: refs });
		expect(await files(root)).toEqual(["a.png", "b.png"]);
		const { refs: stored, sha } = await current(root);
		const next = removeReference(stored, "a", SLUG);
		expect(next.removeFiles).toEqual([a.file]);
		const out = await saveMoodboard(ctx, {
			slug: SLUG,
			references: next.references,
			removeFiles: next.removeFiles,
			expectedSha256: sha,
		});
		expect(out.paths).toEqual(
			expect.arrayContaining([`${DIR}/board.json`, a.file]),
		);
		expect(await files(root)).toEqual(["b.png"]);
		expect((await current(root)).refs.map((r) => r.id)).toEqual(["b"]);
		await noNew(root);
	});

	it("removing a reference to an idea attachment never deletes that file", async () => {
		const { root, ctx } = await setup();
		const pointer = {
			...fields,
			title: "From idea",
			file: "content/inbox/files/20261217-x/y.png",
			media_type: "image/png",
		};
		const { mkdir, writeFile } = await import("node:fs/promises");
		await mkdir(join(root, "content/inbox/files/20261217-x"), {
			recursive: true,
		});
		await writeFile(join(root, pointer.file), PNG);
		const refs = addReference([], newFileReference([], pointer, NOW));
		await saveMoodboard(ctx, { slug: SLUG, references: refs });
		const next = removeReference((await current(root)).refs, "from-idea", SLUG);
		expect(next.removeFiles).toEqual([]);
		await saveMoodboard(ctx, { slug: SLUG, references: next.references });
		expect(await readFile(join(root, pointer.file))).toBeTruthy();
	});

	it("a stale save is a conflict and writes nothing; unique ids; unreferenced removals only", async () => {
		const { root, ctx } = await setup();
		const first = addReference(
			[],
			newLinkReference(
				[],
				{ ...fields, title: "Same", url: "https://example.org/", tags: [] },
				NOW,
			),
		);
		await saveMoodboard(ctx, { slug: SLUG, references: first });
		const { refs, sha } = await current(root);
		const second = newLinkReference(
			refs,
			{ ...fields, title: "Same", url: "https://example.org/b", tags: [] },
			NOW,
		);
		expect(second.id).toBe("same-2");
		await saveMoodboard(ctx, {
			slug: SLUG,
			references: addReference(refs, second),
		});
		const stale = await saveMoodboard(ctx, {
			slug: SLUG,
			references: refs,
			expectedSha256: sha,
		}).catch((e: unknown) => e);
		expect(stale).toBeInstanceOf(OwnerError);
		expect((stale as OwnerError).code).toBe("conflict");
		expect((await current(root)).refs).toHaveLength(2);
		// a file that is still referenced cannot be removed
		const stored = await upload(root, "keep.png");
		const withFile = addReference(
			(await current(root)).refs,
			newFileReference(
				(await current(root)).refs,
				{
					...fields,
					title: "Keep",
					file: stored.file,
					media_type: "image/png",
				},
				NOW,
			),
		);
		await saveMoodboard(ctx, { slug: SLUG, references: withFile });
		await expect(
			saveMoodboard(ctx, {
				slug: SLUG,
				references: (await current(root)).refs,
				removeFiles: [stored.file],
			}),
		).rejects.toThrow(/still referenced/);
		expect(await files(root)).toEqual(["keep.png"]);
	});
});
