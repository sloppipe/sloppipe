import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDetail, dedupeScaled, groupLabels } from "./detail";
import {
	classifyRun,
	clearDiscoveryCache,
	discover,
	playBuildDir,
	rebaseAbsolute,
} from "./discover";
import { type Fixture, makeFixture } from "./fixture";
import { playId } from "./play";
import { kitDetail, studioIndex } from "./view";

let fx: Fixture;
beforeAll(async () => {
	fx = await makeFixture();
});
afterAll(async () => {
	await rm(fx.base, { recursive: true, force: true });
});

describe("classification", () => {
	it("tells selftest runs from proofs", () => {
		expect(
			classifyRun(".cache/scratch/phaser-selftest/run-a/result.json"),
		).toBe("selftest");
		expect(
			classifyRun(".cache/scratch/phaser-selftest/run-negative/result.json"),
		).toBe("negative");
		expect(
			classifyRun(
				".cache/scratch/gameboy-selftest/negative/p/build/test/gbc/result.json",
			),
		).toBe("negative");
		expect(
			classifyRun(
				".cache/scratch/phaser-selftest/run-b-level-edit/result.json",
			),
		).toBe("variant");
		expect(
			classifyRun(
				".cache/scratch/godot-selftest/with space/g/build/neg/result.json",
			),
		).toBe("negative");
		expect(
			classifyRun(".cache/scratch/gt-cli/p/build/release-run/gbc/result.json"),
		).toBe("release");
		expect(classifyRun(".cache/scratch/godot-dev/loop/result.json")).toBe(
			"other",
		);
	});

	it("maps an absolute game path from another checkout onto the repo", () => {
		expect(rebaseAbsolute("/home/x/gametime/.cache/scratch/a b/c")).toBe(
			".cache/scratch/a b/c",
		);
		expect(rebaseAbsolute("/home/x/gametime/games/crab-fix")).toBe(
			"games/crab-fix",
		);
		expect(rebaseAbsolute("/etc/passwd")).toBeNull();
	});

	it("prefers 3x frames over their 1x twins", () => {
		expect(
			dedupeScaled([
				"a/t.png",
				"a/t@3x.png",
				"a/u.png",
				"a/v_3x.png",
				"a/v.png",
			]),
		).toEqual(["a/t@3x.png", "a/u.png", "a/v_3x.png"]);
	});
});

describe("capture group labels", () => {
	it("keeps a unique folder's own name and uses a parent for generic ones", () => {
		expect(groupLabels(["run/gate/menu", "run/gate/captures"])).toEqual([
			"menu",
			"gate/captures",
		]);
	});
	it("labels the same scenario on two cores with the core name", () => {
		expect(
			groupLabels([
				"run/gate/gpgx/smoke",
				"run/gate/picodrive/smoke",
				"run/gate/gpgx/boot",
			]),
		).toEqual(["gpgx/smoke", "picodrive/smoke", "boot"]);
	});
	it("goes further up only as far as it needs to", () => {
		expect(groupLabels(["a/x/smoke", "b/x/smoke"])).toEqual([
			"a/x/smoke",
			"b/x/smoke",
		]);
		expect(groupLabels(["only/smoke"])).toEqual(["smoke"]);
	});
});

describe("discovery over a fixture tree", () => {
	it("groups results per kit, target and game folder", async () => {
		clearDiscoveryCache();
		const found = await discover(fx.root, true);
		const byKey = (kit: string, kind?: string) =>
			found.builds.filter((b) => b.kit === kit && (!kind || b.kind === kind));
		const web = byKey("phaser", "example");
		expect(web).toHaveLength(1);
		expect(web[0]).toMatchObject({
			title: "kindle",
			target: "web",
			playable: true,
			runCount: 2,
			ok: false,
			scenarios: { total: 3, passed: 2 },
		});
		expect(web[0]?.gameDir).toBe(
			".cache/scratch/phaser-selftest/with space/kindle",
		);
		expect(web[0]?.thumb).toBe(
			".cache/scratch/phaser-selftest/run-a/captures/title.png",
		);
		const gb = byKey("gameboy", "example");
		expect(gb).toHaveLength(1);
		expect(gb[0]?.gameDir).toBe(
			".cache/scratch/gameboy-selftest/my games/pocket",
		);
		expect(gb[0]?.thumb).toContain("build/test/gbc/play.mgba/");
		expect(byKey("gameboy", "proof")).toHaveLength(1);
		const game = byKey("nes", "game");
		expect(game).toHaveLength(1);
		expect(game[0]).toMatchObject({
			hasResult: false,
			thumb: "games/crab-fix/preview/01-title.png",
			protected: { check: "platforms/nes/protected_check.sh" },
		});
		// Only a protected game without a result gets the neutral state.
		expect(
			found.builds.filter((b) => b.protected).map((b) => b.gameDir),
		).toEqual(["games/crab-fix"]);
		expect(found.builds[0]?.kind).toBe("example");
	});

	it("registers only real build folders as playable", async () => {
		const found = await discover(fx.root);
		const dir = ".cache/scratch/phaser-selftest/with space/kindle/dist";
		expect([...found.playable.values()]).toEqual([dir]);
		expect(await playBuildDir(fx.root, playId(dir))).toBe(dir);
		expect(await playBuildDir(fx.root, "0000000000000000")).toBeNull();
	});

	it("builds the index with real kit status", async () => {
		const index = await studioIndex(fx.root);
		expect(index.totals).toMatchObject({
			kits: 3,
			examples: 3,
			playable: 1,
			green: 1,
		});
		const phaser = index.kits.find((k) => k.kit === "phaser");
		expect(phaser?.limits).toEqual(["web only"]);
		expect(phaser?.thumb).toBe(
			".cache/scratch/phaser-selftest/run-a/captures/title.png",
		);
		expect(phaser?.examples).toHaveLength(1);
		expect(index.kits.find((k) => k.kit === "nes")?.present).toBe(false);
	});

	it("builds the kit page with scenarios, targets and the README", async () => {
		const detail = await kitDetail(fx.root, "phaser");
		expect(detail?.selftest.map((s) => s.ok)).toEqual([true, false]);
		expect(detail?.targets[0]).toMatchObject({
			id: "web",
			artifact: "dir",
			ok: true,
			scenarios: "3/3",
		});
		expect(detail?.readme?.body).toContain("Hello.");
		expect(detail?.examples).toHaveLength(1);
		expect(await kitDetail(fx.root, "../etc")).toBeNull();
		expect(await kitDetail(fx.root, "nokit")).toBeNull();
	});

	it("builds a console example page: game-relative paths, artifact, gallery", async () => {
		const found = await discover(fx.root);
		const gb = found.builds.find(
			(b) => b.kit === "gameboy" && b.kind === "example",
		);
		const detail = await buildDetail(fx.root, gb?.id ?? "");
		expect(detail?.artifacts.map((a) => a.name)).toEqual(["pocket-gbc.gbc"]);
		expect(detail?.artifacts[0]).toMatchObject({
			bytes: 32768,
			hashSource: "computed",
			changedSinceRun: false,
		});
		expect(detail?.artifacts[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
		const labels = detail?.captureGroups.map((g) => g.label);
		expect(labels).toEqual(["play.mgba", "solve.mgba"]);
		expect(detail?.captureGroups[0]?.items.map((i) => i.name)).toEqual([
			"title@3x.png",
		]);
		expect(detail?.captureGroups[0]?.scenario).toMatchObject({
			name: "play.mgba",
			ok: true,
		});
		expect(detail?.captureGroups[1]?.items[0]?.gif).toBe(true);
		expect(detail?.play).toBeNull();
	});

	it("builds a web example page: failures first, recorded hash, play link, missing captures", async () => {
		const found = await discover(fx.root);
		const web = found.builds.find(
			(b) => b.kit === "phaser" && b.kind === "example",
		);
		const detail = await buildDetail(fx.root, web?.id ?? "");
		expect(detail?.scenarios.map((s) => s.name)).toEqual([
			"play",
			"build",
			"title",
		]);
		expect(detail?.artifacts[0]).toMatchObject({
			isDir: true,
			sha256: "f".repeat(64),
			hashSource: "recorded",
		});
		expect(detail?.play?.url).toMatch(
			/^\/api\/play\/b\/[0-9a-f]{16}\/index\.html$/,
		);
		expect(detail?.missingCaptures).toBe(1);
		expect(detail?.runs.map((r) => r.kind)).toEqual(["negative", "selftest"]);
	});

	it("shows a game without a result from its dist and preview folders", async () => {
		const found = await discover(fx.root);
		const game = found.builds.find((b) => b.kind === "game");
		const detail = await buildDetail(fx.root, game?.id ?? "");
		expect(detail?.artifacts.map((a) => a.name)).toEqual(["CrabFix.nes"]);
		expect(detail?.captureGroups[0]?.items.map((i) => i.name)).toEqual([
			"01-title-2x.png",
		]);
		expect(await buildDetail(fx.root, "ffffffffffff")).toBeNull();
	});

	it("never lists files from a tool install or a secret folder", async () => {
		const found = await discover(fx.root);
		const everything = JSON.stringify(
			[...found.groups.values()].map((g) => g.runs.map((r) => r.path)),
		);
		expect(everything).not.toContain(".cache/kits");
		expect(everything).not.toContain("private");
	});
});
