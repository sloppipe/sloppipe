import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	ContentPathError,
	normaliseRelative,
	resolveForRead,
	resolveForWrite,
} from "./paths";
import {
	ContentConflictError,
	deleteContentFile,
	sha256Hex,
	TEMP_DIR,
	writeContentFile,
} from "./write";

let base: string;
let root: string;
let outside: string;

beforeEach(async () => {
	base = await mkdtemp(join(tmpdir(), "sloppipe-paths-"));
	root = join(base, "repo");
	outside = join(base, "outside");
	await mkdir(join(root, "content/inbox"), { recursive: true });
	await mkdir(join(root, ".git"), { recursive: true });
	await mkdir(join(root, "platforms/phaser"), { recursive: true });
	await mkdir(outside, { recursive: true });
	await writeFile(join(outside, "secret.txt"), "secret");
	await writeFile(join(root, ".git/config"), "[core]");
	await writeFile(join(root, "content/inbox/a.md"), "hello\n");
	await writeFile(join(root, "platforms/phaser/kit.json"), "{}");
});
afterEach(async () => {
	await rm(base, { recursive: true, force: true });
});

async function code(promise: Promise<unknown>) {
	try {
		await promise;
		return "ok";
	} catch (error) {
		return error instanceof ContentPathError ? error.code : String(error);
	}
}

describe("normaliseRelative", () => {
	it.each([
		"",
		"/etc/passwd",
		"../x",
		"a/../b",
		"a/./b",
		"a//b",
		"a/",
		"a\\b",
		"a\u0000b",
		"a\nb",
	])("rejects %j", (value) =>
		expect(() => normaliseRelative(value)).toThrow(ContentPathError),
	);
	it("rejects non-strings", () =>
		expect(() => normaliseRelative(42)).toThrow(ContentPathError));
	it("accepts a plain relative path", () =>
		expect(normaliseRelative("content/inbox/a.md")).toBe("content/inbox/a.md"));
});

describe("resolveForRead", () => {
	it("reads a normal file", async () => {
		const resolved = await resolveForRead(root, "content/inbox/a.md");
		expect(resolved.rel).toBe("content/inbox/a.md");
	});
	it("refuses traversal, .git and missing files", async () => {
		expect(await code(resolveForRead(root, "../outside/secret.txt"))).toBe(
			"invalid",
		);
		expect(await code(resolveForRead(root, ".git/config"))).toBe("denied");
		expect(await code(resolveForRead(root, "content/none.md"))).toBe(
			"not-found",
		);
		expect(await code(resolveForRead(root, "content/inbox"))).toBe("not-file");
	});
	it("refuses a symlink that escapes the root", async () => {
		await symlink(
			join(outside, "secret.txt"),
			join(root, "content/inbox/link.md"),
		);
		expect(await code(resolveForRead(root, "content/inbox/link.md"))).toBe(
			"escape",
		);
		await symlink(outside, join(root, "content/out"));
		expect(await code(resolveForRead(root, "content/out/secret.txt"))).toBe(
			"escape",
		);
	});
	it("refuses a symlink that points into .git", async () => {
		await symlink(
			join(root, ".git/config"),
			join(root, "content/inbox/cfg.md"),
		);
		expect(await code(resolveForRead(root, "content/inbox/cfg.md"))).toBe(
			"denied",
		);
	});
});

describe("resolveForWrite and writeContentFile", () => {
	it("writes only allowlisted content paths", async () => {
		expect(
			await code(writeContentFile(root, "content/inbox/b.md", "b\n")),
		).toBe("ok");
		expect(await readFile(join(root, "content/inbox/b.md"), "utf8")).toBe(
			"b\n",
		);
		for (const path of [
			"platforms/phaser/kit.json",
			"games/x/a.md",
			"README.md",
			".git/config",
			"content/.env",
		])
			expect(await code(writeContentFile(root, path, "x"))).toBe("denied");
		expect(
			await readFile(join(root, "platforms/phaser/kit.json"), "utf8"),
		).toBe("{}");
	});
	it("creates parent folders", async () => {
		const result = await writeContentFile(
			root,
			"content/games/crab/pages/pitch.md",
			"p\n",
		);
		expect(result).toMatchObject({
			created: true,
			bytes: 2,
			sha256: sha256Hex("p\n"),
		});
	});
	it("refuses to write through a symlinked directory or onto a symlink", async () => {
		await symlink(outside, join(root, "content/games"));
		expect(
			await code(writeContentFile(root, "content/games/x/settings.json", "{}")),
		).toBe("symlink");
		expect(await readdir(outside)).toEqual(["secret.txt"]);
		await symlink(
			join(outside, "secret.txt"),
			join(root, "content/inbox/s.md"),
		);
		expect(
			await code(writeContentFile(root, "content/inbox/s.md", "pwned")),
		).toBe("symlink");
		expect(await readFile(join(outside, "secret.txt"), "utf8")).toBe("secret");
	});
	it("refuses to replace a directory", async () => {
		expect(await code(resolveForWrite(root, "content/inbox"))).toBe("not-file");
	});
	it("leaves no temp files in content folders, and no empty temp dir", async () => {
		await writeContentFile(root, "content/inbox/c.md", "c\n");
		expect((await readdir(join(root, "content/inbox"))).sort()).toEqual([
			"a.md",
			"c.md",
		]);
		expect((await readdir(join(root, "content"))).sort()).toEqual(["inbox"]);
	});
	it("parallel writes all land (the temp dir comes and goes)", async () => {
		await Promise.all(
			Array.from({ length: 40 }, (_, index) =>
				writeContentFile(root, `content/inbox/p${index}.md`, `${index}\n`),
			),
		);
		const names = await readdir(join(root, "content/inbox"));
		expect(names.filter((name) => name.startsWith("p"))).toHaveLength(40);
		expect((await readdir(join(root, "content"))).sort()).toEqual(["inbox"]);
	});
	it("keeps the temp dir inside content/ (the only read-write mount) and out of the content API", async () => {
		await writeContentFile(root, "content/inbox/c.md", "c\n");
		expect(TEMP_DIR).toBe("content/.sloppipe-tmp");
		expect((await readdir(root)).sort()).toEqual([
			".git",
			"content",
			"platforms",
		]);
		expect(await code(writeContentFile(root, `${TEMP_DIR}/x.md`, "x"))).toBe(
			"denied",
		);
		await mkdir(join(root, TEMP_DIR));
		await writeFile(join(root, TEMP_DIR, "left.tmp"), "half");
		expect(await code(resolveForRead(root, `${TEMP_DIR}/left.tmp`))).toBe(
			"denied",
		);
		expect(await code(writeContentFile(root, "content/.other/x.md", "x"))).toBe(
			"denied",
		);
	});
	it("refuses a temp dir that is a symlink", async () => {
		await symlink(outside, join(root, TEMP_DIR));
		expect(
			await code(writeContentFile(root, "content/inbox/c.md", "c\n")),
		).toBe("symlink");
		expect(await readdir(outside)).toEqual(["secret.txt"]);
	});
	it("enforces optimistic concurrency", async () => {
		const current = sha256Hex("hello\n");
		await writeContentFile(root, "content/inbox/a.md", "v2\n", {
			expectedSha256: current,
		});
		await expect(
			writeContentFile(root, "content/inbox/a.md", "v3\n", {
				expectedSha256: current,
			}),
		).rejects.toBeInstanceOf(ContentConflictError);
		await expect(
			writeContentFile(root, "content/inbox/new.md", "n\n", {
				expectedSha256: current,
			}),
		).rejects.toBeInstanceOf(ContentConflictError);
		await writeContentFile(root, "content/inbox/new.md", "n\n", {
			expectedSha256: null,
		});
		expect(await readFile(join(root, "content/inbox/a.md"), "utf8")).toBe(
			"v2\n",
		);
	});
	it("enforces a size cap", async () => {
		expect(
			await code(
				writeContentFile(root, "content/inbox/big.md", "x".repeat(11), {
					maxBytes: 10,
				}),
			),
		).toBe("invalid");
	});
	it("deletes only allowlisted files", async () => {
		expect(await deleteContentFile(root, "content/inbox/a.md")).toEqual({
			rel: "content/inbox/a.md",
			deleted: true,
		});
		expect(
			await code(deleteContentFile(root, "platforms/phaser/kit.json")),
		).toBe("denied");
	});
});

describe(".cache is private except scratch run output", () => {
	beforeEach(async () => {
		await mkdir(join(root, ".cache/kits/phaser"), { recursive: true });
		await mkdir(join(root, ".cache/scratch/runs/demo/node_modules/x"), {
			recursive: true,
		});
		await mkdir(join(root, ".cache/scratch/runs/demo/private"), {
			recursive: true,
		});
		await mkdir(join(root, ".cache/sgdk"), { recursive: true });
		await writeFile(join(root, ".cache/kits/phaser/setup.json"), "{}");
		await writeFile(join(root, ".cache/sgdk/version.txt"), "2.11");
		await writeFile(join(root, ".cache/top.txt"), "x");
		await writeFile(join(root, ".cache/scratch/runs/demo/result.json"), "{}");
		await writeFile(
			join(root, ".cache/scratch/runs/demo/node_modules/x/a.js"),
			"",
		);
		await writeFile(join(root, ".cache/scratch/runs/demo/private/k.txt"), "");
		await writeFile(join(root, ".cache/scratch/runs/demo/.env"), "");
		await symlink(
			join(root, ".cache/kits/phaser/setup.json"),
			join(root, ".cache/scratch/runs/demo/setup.json"),
		);
		await symlink(
			join(root, ".cache/scratch/runs/demo/result.json"),
			join(root, "content/inbox/result-link.json"),
		);
	});

	it("serves scratch run output", async () => {
		expect(
			await code(resolveForRead(root, ".cache/scratch/runs/demo/result.json")),
		).toBe("ok");
	});

	it.each([
		".cache/kits/phaser/setup.json",
		".cache/sgdk/version.txt",
		".cache/top.txt",
		".cache/scratch/runs/demo/node_modules/x/a.js",
		".cache/scratch/runs/demo/private/k.txt",
		".cache/scratch/runs/demo/.env",
		".cache/scratch/runs/../../kits/phaser/setup.json",
		".cache/./kits/phaser/setup.json",
	])("refuses %s", async (path) => {
		expect(await code(resolveForRead(root, path))).not.toBe("ok");
	});

	it("checks the real path: a scratch symlink into kits is refused", async () => {
		expect(
			await code(resolveForRead(root, ".cache/scratch/runs/demo/setup.json")),
		).toBe("denied");
	});

	it("a content symlink into scratch resolves to its real, readable path", async () => {
		const resolved = await resolveForRead(
			root,
			"content/inbox/result-link.json",
		);
		expect(resolved.rel).toBe(".cache/scratch/runs/demo/result.json");
	});
});
