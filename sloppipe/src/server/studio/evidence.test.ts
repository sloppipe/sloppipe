import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clearDiscoveryCache, discover } from "./discover";
import { evidenceBuildUrl } from "./evidence";
import { type Fixture, makeFixture } from "./fixture";

let fx: Fixture;
let webId: string;
let gbId: string;
beforeAll(async () => {
	fx = await makeFixture();
	clearDiscoveryCache();
	const found = await discover(fx.root);
	webId = found.builds.find((b) => b.title === "kindle")?.id as string;
	gbId = found.builds.find((b) => b.title === "pocket")?.id as string;
});
afterAll(async () => {
	await rm(fx.base, { recursive: true, force: true });
});

describe("evidenceBuildUrl", () => {
	it("maps a result.json to its build page", async () => {
		expect(webId).toMatch(/^[0-9a-f]{12}$/);
		expect(
			await evidenceBuildUrl(
				fx.root,
				".cache/scratch/phaser-selftest/run-a/result.json",
			),
		).toBe(`/studio/build/${webId}`);
		// The negative run belongs to the same build.
		expect(
			await evidenceBuildUrl(
				fx.root,
				".cache/scratch/phaser-selftest/run-negative/result.json",
			),
		).toBe(`/studio/build/${webId}`);
		expect(
			await evidenceBuildUrl(
				fx.root,
				".cache/scratch/gameboy-selftest/my games/pocket/build/test/gbc/result.json",
			),
		).toBe(`/studio/build/${gbId}`);
	});

	it("maps captures listed by a run or stored under its folder", async () => {
		expect(
			await evidenceBuildUrl(
				fx.root,
				"./.cache/scratch/phaser-selftest/run-a/captures/title.png",
			),
		).toBe(`/studio/build/${webId}`);
		expect(
			await evidenceBuildUrl(
				fx.root,
				".cache/scratch/gameboy-selftest/my games/pocket/build/test/gbc/solve.mgba/solve.gif",
			),
		).toBe(`/studio/build/${gbId}`);
	});

	it("maps a game's preview frames to the game's build", async () => {
		const found = await discover(fx.root);
		const crabFix = found.builds.find((b) => b.title === "crab-fix")?.id;
		expect(
			await evidenceBuildUrl(fx.root, "games/crab-fix/preview/01-title.png"),
		).toBe(`/studio/build/${crabFix}`);
	});

	it("is null for missing, unserved, unsafe or unrelated paths", async () => {
		for (const path of [
			".cache/scratch/phaser-selftest/run-a/captures/missing.png",
			".cache/scratch/phaser-selftest/run-a/captures/../title.png",
			"/etc/passwd",
			"../outside/secret.txt",
			".cache/scratch/phaser-selftest/run-a\\result.json",
			".cache/scratch/link-out/secret.txt",
			".cache/scratch/phaser-selftest/private/keys.txt",
			".cache/kits/phaser/node/bin/node",
			"content/games/x/notes.md",
			"games/crab-fix/dist/CrabFix.nes", // not a result or capture
			"platforms/phaser/kit.json",
			"",
			"result.json",
			"nope/result.json",
		])
			expect(await evidenceBuildUrl(fx.root, path), path).toBeNull();
		expect(await evidenceBuildUrl(fx.root, 42)).toBeNull();
		expect(await evidenceBuildUrl(fx.root, undefined)).toBeNull();
	});
});
