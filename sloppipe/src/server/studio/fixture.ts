import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// A throwaway repo tree for the studio tests: kits, a web example and a
// console example under paths with spaces, a negative run, a tracked game, a
// tool install and a secret that must never be served.
export interface Fixture {
	base: string;
	root: string;
	outside: string;
}

export const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function put(root: string, rel: string, body: string | Buffer) {
	const abs = join(root, rel);
	await mkdir(join(abs, ".."), { recursive: true });
	await writeFile(abs, body);
}

export async function makeFixture(): Promise<Fixture> {
	const base = await mkdtemp(join(tmpdir(), "sloppipe-studio-"));
	const root = join(base, "repo");
	const outside = join(base, "outside");
	await mkdir(root, { recursive: true });
	await mkdir(outside, { recursive: true });
	await writeFile(join(outside, "secret.txt"), "outside secret");

	for (const [kit, targets] of [
		["phaser", [{ id: "web", title: "Browser", artifact: "dir" }]],
		["gameboy", [{ id: "gbc", title: "Game Boy Color", artifact: "rom" }]],
		["nes", [{ id: "nes", title: "NES", artifact: "rom" }]],
	] as const) {
		await put(
			root,
			`platforms/${kit}/kit.json`,
			json({
				contract: 1,
				kit,
				title: `${kit} kit`,
				targets,
				recipes: ["demo"],
				default_target: targets[0].id,
				default_recipe: "demo",
			}),
		);
		await put(root, `platforms/${kit}/README.md`, `# ${kit}\n\nHello.\n`);
	}
	await put(
		root,
		"platforms/phaser/status.json",
		json({
			ok: true,
			timestamp: "2026-12-17T10:00:00-05:00",
			source: { rev: "abc123", dirty: false },
			blockers: [],
			targets: { web: { ok: true, scenarios: "3/3" } },
			scenarios: [
				{ name: "build", ok: true, detail: "ok" },
				{ name: "play", ok: false, detail: "boom" },
			],
			limits: ["web only"],
			captures: [".cache/scratch/phaser-selftest/run-a/captures/title.png"],
		}),
	);

	// Web example: result paths relative to the repo root; dist is a build.
	const web = ".cache/scratch/phaser-selftest/with space/kindle";
	await put(root, `${web}/dist/index.html`, "<!doctype html><title>k</title>");
	await put(root, `${web}/dist/assets/app.js`, "console.log(1)");
	await put(root, `${web}/dist/assets/engine.wasm`, "\0asm");
	await put(root, `${web}/dist/assets/level one.glb`, "glb");
	await put(root, `${web}/dist/.hidden`, "hidden");
	await put(root, `${web}/node_modules/dist/index.html`, "nm");
	await put(root, `${web}/game.json`, json({ kit: "phaser" }));
	await put(
		root,
		".cache/scratch/phaser-selftest/run-a/captures/title.png",
		"png",
	);
	await put(
		root,
		".cache/scratch/phaser-selftest/run-a/captures/title@3x.png",
		"png3",
	);
	await put(
		root,
		".cache/scratch/phaser-selftest/run-a/captures/play.gif",
		"GIF89a",
	);
	await put(
		root,
		".cache/scratch/phaser-selftest/run-a/result.json",
		json({
			contract: 1,
			kit: "phaser",
			target: "web",
			recipe: "demo",
			game: web,
			paths: "relative to the repo root",
			source: { rev: "abc123", dirty: false },
			artifact: { path: `${web}/dist`, sha256: "f".repeat(64), bytes: 1000 },
			launch: "serve it",
			scenarios: [
				{ name: "build", ok: true, detail: "fine" },
				{ name: "title", ok: true, detail: "x" },
				{ name: "play", ok: false, detail: "broke" },
			],
			captures: [
				`.cache/scratch/phaser-selftest/run-a/captures/title.png`,
				`.cache/scratch/phaser-selftest/run-a/captures/title@3x.png`,
				`.cache/scratch/phaser-selftest/run-a/captures/play.gif`,
				`.cache/scratch/phaser-selftest/run-a/captures/missing.png`,
			],
			blockers: [],
			timestamp: "2026-12-17T14:00:00-05:00",
		}),
	);
	await put(
		root,
		".cache/scratch/phaser-selftest/run-negative/result.json",
		json({
			kit: "phaser",
			target: "web",
			game: web,
			scenarios: [{ name: "must fail", ok: false }],
			captures: [],
			timestamp: "2026-12-17T14:30:00-05:00",
		}),
	);

	// Console example: paths relative to the game folder, absolute game path.
	const gb = ".cache/scratch/gameboy-selftest/my games/pocket";
	await put(root, `${gb}/build/out/pocket-gbc.gbc`, Buffer.alloc(32768, 1));
	await put(root, `${gb}/build/test/gbc/play.mgba/title@3x.png`, "p");
	await put(root, `${gb}/build/test/gbc/play.mgba/title.png`, "p");
	await put(root, `${gb}/build/test/gbc/solve.mgba/solve.gif`, "GIF89a");
	await put(
		root,
		`${gb}/build/test/gbc/result.json`,
		json({
			kit: "gameboy",
			target: "gbc",
			recipe: "puzzle",
			game: `/somewhere/else/gametime/${gb}`,
			paths: "artifact, captures and logs are relative to the game directory",
			artifact: { path: "build/out/pocket-gbc.gbc", bytes: 32768 },
			scenarios: [
				{ name: "rom-header", ok: true },
				{ name: "play.mgba", ok: true },
			],
			captures: [
				"build/test/gbc/play.mgba/title.png",
				"build/test/gbc/play.mgba/title@3x.png",
				"build/test/gbc/solve.mgba/solve.gif",
			],
			timestamp: "2026-12-17T15:00:00Z",
		}),
	);
	await put(
		root,
		".cache/scratch/gameboy-selftest/negative/pocket/build/test/gbc/result.json",
		json({
			kit: "gameboy",
			target: "gbc",
			game: ".cache/scratch/gameboy-selftest/negative/pocket",
			scenarios: [{ name: "bad", ok: false }],
			timestamp: "2026-12-17T15:10:00Z",
		}),
	);

	// A tracked game with no result and a previewed ROM.
	await put(
		root,
		"games/crab-fix/game.json",
		json({ kit: "nes", target: "nes", recipe: "x" }),
	);
	await put(root, "games/crab-fix/dist/CrabFix.nes", Buffer.alloc(4096, 2));
	// Marked protected in its SlopPipe settings; the kit has a check script.
	await put(
		root,
		"content/games/crab-fix/settings.json",
		json({
			contract: 1,
			slug: "crab-fix",
			title: "Crab Fix",
			mode: "strict",
			locks: [],
			protected: true,
		}),
	);
	await put(root, "platforms/nes/protected_check.sh", "#!/bin/sh\n");
	await put(root, "games/crab-fix/preview/01-title.png", "p");
	await put(root, "games/crab-fix/preview/01-title-2x.png", "p");

	// Things that must never be served.
	await put(root, ".cache/kits/phaser/node/bin/node", "binary");
	await put(root, ".cache/scratch/phaser-selftest/.env", "SECRET=1");
	await put(root, ".cache/scratch/phaser-selftest/private/keys.txt", "k");
	await put(root, "content/games/x/notes.md", "# private notes");
	await put(root, ".git/config", "[core]");
	await symlink(outside, join(root, ".cache/scratch/link-out"));
	await symlink(
		join(outside, "secret.txt"),
		join(root, `${web}/dist/leak.txt`),
	);
	await symlink(outside, join(root, `${web}/dist/assets/escape`));
	await symlink(
		join(root, ".cache/kits/phaser"),
		join(root, ".cache/scratch/link-to-kits"),
	);
	return { base, root, outside };
}
