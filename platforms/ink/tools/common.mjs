// Shared helpers for the ink kit's Node tools. The pinned packages live in the kit cache
// (.cache/kits/ink/prime/node_modules); the kit passes its location in INK_KIT_PRIME.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const prime = process.env.INK_KIT_PRIME;
if (!prime || !fs.existsSync(path.join(prime, "node_modules"))) {
	console.error("ink kit tools are not installed; run: ./gametime setup --kit ink");
	process.exit(4);
}
export const inkRequire = createRequire(path.join(prime, "package.json"));

/** The installed inkjs package folder (its package.json is not in "exports", so not require-able). */
export const inkDir = path.join(prime, "node_modules", "inkjs");
export const inkVersion = JSON.parse(fs.readFileSync(path.join(inkDir, "package.json"), "utf8")).version;

export function inkRuntimePath() {
	return path.join(inkDir, "dist", "ink.js");
}

/** --key value pairs and bare --flags. */
export function parseArgs(argv) {
	const out = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith("--")) continue;
		const key = a.slice(2);
		if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out[key] = argv[++i];
		else out[key] = true;
	}
	return out;
}

/** Every regular file under dir, as sorted forward-slash paths relative to dir. */
export function walk(dir) {
	const out = [];
	const visit = (d, prefix) => {
		let entries;
		try {
			entries = fs.readdirSync(d, { withFileTypes: true });
		} catch {
			return;
		}
		for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
			const rel = prefix ? `${prefix}/${e.name}` : e.name;
			if (e.isDirectory()) visit(path.join(d, e.name), rel);
			else if (e.isFile()) out.push(rel);
		}
	};
	visit(dir, "");
	return out;
}

/** Load dist/story.js the way the player does: it assigns window.STORY. */
export function loadBundle(storyJs) {
	const code = fs.readFileSync(storyJs, "utf8");
	const window = {};
	new Function("window", code)(window);
	if (!window.STORY?.ink) throw new Error(`${storyJs} does not define window.STORY`);
	return window.STORY;
}
