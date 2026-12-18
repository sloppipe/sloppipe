import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findResults, listGames, listKits } from "./builds";
import { listEntries } from "./entries";

let root: string;
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

beforeAll(async () => {
	root = await mkdtemp(join(tmpdir(), "sloppipe-builds-"));
	const kit = join(root, "platforms/phaser");
	await mkdir(kit, { recursive: true });
	await writeFile(
		join(kit, "kit.json"),
		json({
			contract: 1,
			kit: "phaser",
			title: "Web 2D",
			targets: [{ id: "web", title: "Browser" }],
			recipes: ["platformer"],
			default_target: "web",
		}),
	);
	await mkdir(join(root, ".cache/scratch/run"), { recursive: true });
	await writeFile(join(root, ".cache/scratch/run/shot.png"), "png");
	await writeFile(
		join(kit, "status.json"),
		json({
			ok: true,
			blockers: [],
			timestamp: "2026-12-17T10:00:00Z",
			source: { rev: "abc", dirty: false },
			targets: { web: { ok: true, scenarios: "5/5" } },
			captures: [
				".cache/scratch/run/shot.png",
				"../../etc/passwd",
				"missing.png",
			],
		}),
	);
	await mkdir(join(root, "platforms/not-a-kit"), { recursive: true });
	await writeFile(
		join(root, ".cache/scratch/run/result.json"),
		json({
			kit: "phaser",
			target: "web",
			scenarios: [{ ok: true }, { ok: false }],
			blockers: [],
			timestamp: "2026-12-17T11:00:00Z",
			captures: [".cache/scratch/run/shot.png"],
			artifact: { path: "../../x", bytes: 1 },
		}),
	);
	await mkdir(join(root, "games/crab/src"), { recursive: true });
	await writeFile(
		join(root, "games/crab/game.json"),
		json({
			contract: 1,
			slug: "crab",
			kit: "phaser",
			target: "web",
			recipe: "platformer",
		}),
	);
	await mkdir(join(root, "games/legacy/src/boot"), { recursive: true });
	await writeFile(join(root, "games/legacy/game.conf"), "");
	await writeFile(join(root, "games/legacy/src/boot/rom_head.c"), "");
	await mkdir(join(root, "content/games/idea-only"), { recursive: true });
	await writeFile(
		join(root, "content/games/idea-only/settings.json"),
		json({
			contract: 1,
			slug: "idea-only",
			title: "Idea only",
			mode: "guided",
			locks: ["pitch"],
		}),
	);
	await mkdir(join(root, "content/games/legacy"), { recursive: true });
	await writeFile(
		join(root, "content/games/legacy/settings.json"),
		json({
			contract: 1,
			slug: "legacy",
			title: "Legacy",
			mode: "strict",
			locks: [],
			protected: true,
		}),
	);
});
afterAll(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("build results reader", () => {
	it("lists kits with selftest status and only safe, existing captures", async () => {
		const kits = await listKits(root);
		expect(kits.map((k) => k.kit)).toEqual(["phaser"]);
		expect(kits[0]?.status).toMatchObject({
			present: true,
			ok: true,
			rev: "abc",
			captures: [".cache/scratch/run/shot.png"],
		});
		expect(kits[0]?.targets).toEqual([
			{ id: "web", title: "Browser", ok: true, scenarios: "5/5" },
		]);
	});

	it("reads result.json files and drops unsafe paths", async () => {
		const results = await findResults(root);
		expect(results).toHaveLength(1);
		expect(results[0]).toMatchObject({
			ok: false,
			scenarios: { total: 2, passed: 1 },
			artifact: null,
		});
	});

	it("lists kit games, including the legacy layout", async () => {
		const games = await listGames(root);
		expect(games.map((g) => [g.slug, g.kit, g.legacy])).toEqual([
			["crab", "phaser", false],
			["legacy", "genesis", true],
		]);
	});

	it("joins SlopPipe entries with kit games and derives the stage", async () => {
		const entries = await listEntries(root);
		expect(
			entries.map((e) => [e.slug, e.stage, e.settings?.mode ?? null, e.entry]),
		).toEqual([
			["crab", "game", null, null],
			["idea-only", "concept", "guided", "content/games/idea-only"],
			["legacy", "game", "strict", "content/games/legacy"],
		]);
	});
});
