import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ContentPathError } from "../content/paths";
import { type Fixture, makeFixture } from "./fixture";
import { resolveStudioFile, studioFileUrl, studioReadable } from "./paths";

let fx: Fixture;
beforeAll(async () => {
	fx = await makeFixture();
});
afterAll(async () => {
	await rm(fx.base, { recursive: true, force: true });
});

const code = async (promise: Promise<unknown>) => {
	try {
		await promise;
		return "ok";
	} catch (error) {
		return error instanceof ContentPathError ? error.code : "other";
	}
};

describe("studioReadable", () => {
	it("allows scratch, games, platforms and examples", () => {
		for (const rel of [
			".cache/scratch/phaser-selftest/with space/kindle/dist/index.html",
			"games/crab-fix/preview/01-title.png",
			"platforms/phaser/status.json",
			"examples/README.md",
		])
			expect(studioReadable(rel), rel).toBe(true);
	});

	it("refuses everything else under .cache and the repo", () => {
		for (const rel of [
			".cache/kits/phaser/node/bin/node",
			".cache/artview/x.png",
			".cache/scratch",
			".cache",
			"content/games/x/notes.md",
			".git/config",
			".claude/settings.json",
			"sloppipe/package.json",
			"docs/CHOOSING.md",
			"README.md",
		])
			expect(studioReadable(rel), rel).toBe(false);
	});

	it("refuses dot files, secrets and tool folders inside allowed trees", () => {
		for (const rel of [
			".cache/scratch/x/.env",
			".cache/scratch/x/.env.local",
			".cache/scratch/x/.venv/bin/python",
			".cache/scratch/x/node_modules/a/b.js",
			".cache/scratch/x/private/keys.txt",
			"games/crab-fix/.secret",
			"games/crab-fix/private/notes.md",
			"games/crab-fix/id_ed25519",
			"games/crab-fix/server.pem",
			"platforms/phaser/.git/config",
		])
			expect(studioReadable(rel), rel).toBe(false);
	});
});

describe("resolveStudioFile", () => {
	it("reads a path with spaces", async () => {
		const file = await resolveStudioFile(
			fx.root,
			".cache/scratch/gameboy-selftest/my games/pocket/build/out/pocket-gbc.gbc",
		);
		expect(file.rel).toContain("my games/pocket");
	});

	it("refuses traversal, absolute paths and other .cache trees", async () => {
		expect(
			await code(resolveStudioFile(fx.root, "../outside/secret.txt")),
		).toBe("invalid");
		expect(
			await code(
				resolveStudioFile(
					fx.root,
					".cache/scratch/../kits/phaser/node/bin/node",
				),
			),
		).toBe("invalid");
		expect(await code(resolveStudioFile(fx.root, "/etc/passwd"))).toBe(
			"invalid",
		);
		expect(
			await code(
				resolveStudioFile(fx.root, ".cache/kits/phaser/node/bin/node"),
			),
		).toBe("denied");
		expect(
			await code(
				resolveStudioFile(fx.root, ".cache/scratch/phaser-selftest/.env"),
			),
		).toBe("denied");
		expect(
			await code(resolveStudioFile(fx.root, "content/games/x/notes.md")),
		).toBe("denied");
	});

	it("refuses symlinks that leave the repo or reach another .cache tree", async () => {
		expect(
			await code(
				resolveStudioFile(fx.root, ".cache/scratch/link-out/secret.txt"),
			),
		).toBe("escape");
		expect(
			await code(
				resolveStudioFile(fx.root, ".cache/scratch/link-to-kits/node/bin/node"),
			),
		).toBe("denied");
	});

	it("404s a missing file and refuses a directory", async () => {
		expect(
			await code(resolveStudioFile(fx.root, "games/crab-fix/nope.png")),
		).toBe("not-found");
		expect(
			await code(resolveStudioFile(fx.root, "games/crab-fix/preview")),
		).toBe("not-file");
	});
});

describe("studioFileUrl", () => {
	it("encodes each segment and keeps the slashes", () => {
		expect(studioFileUrl(".cache/scratch/my games/a#b.png")).toBe(
			"/api/play/f/.cache/scratch/my%20games/a%23b.png",
		);
		expect(studioFileUrl("games/x/a.bin", true)).toBe(
			"/api/play/f/games/x/a.bin?download=1",
		);
	});
});
