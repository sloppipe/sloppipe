import { access, readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { MAX_TEXT_BYTES } from "./allowlist";
import { canRead, normaliseRelative } from "./paths";
import { walkFiles } from "./walk";

// Read-only views of what the kits produced: kit metadata, selftest status,
// per-run result.json files and the games on disk. Never writes anything.

async function readJson(abs: string): Promise<unknown> {
	const info = await stat(abs);
	if (!info.isFile() || info.size > MAX_TEXT_BYTES)
		throw new Error("not a small file");
	return JSON.parse(await readFile(abs, "utf8")) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function str(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}
function strings(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item) => typeof item === "string")
		: [];
}

/** A repo-relative path from a status/result file, or null when unsafe. */
function safeRel(value: unknown): string | null {
	if (typeof value !== "string") return null;
	try {
		const rel = normaliseRelative(value.replace(/^\.\//, ""));
		return canRead(rel) ? rel : null;
	} catch {
		return null;
	}
}

export interface TargetStatus {
	id: string;
	title: string | null;
	ok: boolean | null;
	scenarios: string | null;
}

export interface KitSummary {
	kit: string;
	title: string;
	targets: TargetStatus[];
	recipes: string[];
	defaultTarget: string | null;
	capabilities: string[];
	playNote: string | null;
	status: {
		present: boolean;
		ok: boolean | null;
		timestamp: string | null;
		rev: string | null;
		dirty: boolean | null;
		blockers: string[];
		scope: string | null;
		/** Repo-relative capture paths that exist on disk. */
		captures: string[];
	};
	error: string | null;
}

async function exists(abs: string): Promise<boolean> {
	try {
		await access(abs);
		return true;
	} catch {
		return false;
	}
}

async function existingCaptures(
	root: string,
	values: unknown,
): Promise<string[]> {
	const out: string[] = [];
	for (const value of strings(values)) {
		const rel = safeRel(value);
		if (rel && (await exists(join(root, rel)))) out.push(rel);
	}
	return out;
}

/** Every `platforms/<kit>/` with its kit.json and last selftest status. */
export async function listKits(root: string): Promise<KitSummary[]> {
	let names: string[];
	try {
		names = (await readdir(join(root, "platforms"), { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch {
		return [];
	}
	const kits: KitSummary[] = [];
	for (const name of names) {
		const base = join(root, "platforms", name);
		let kit: unknown;
		try {
			kit = await readJson(join(base, "kit.json"));
		} catch {
			continue; // not a kit
		}
		const summary: KitSummary = {
			kit: name,
			title: name,
			targets: [],
			recipes: [],
			defaultTarget: null,
			capabilities: [],
			playNote: null,
			status: {
				present: false,
				ok: null,
				timestamp: null,
				rev: null,
				dirty: null,
				blockers: [],
				scope: null,
				captures: [],
			},
			error: null,
		};
		if (!isRecord(kit)) {
			summary.error = "kit.json is not an object";
			kits.push(summary);
			continue;
		}
		summary.title = str(kit.title) ?? name;
		summary.recipes = strings(kit.recipes);
		summary.defaultTarget = str(kit.default_target);
		summary.capabilities = strings(kit.capabilities);
		summary.playNote = str(kit.play_note);
		const targetList = Array.isArray(kit.targets) ? kit.targets : [];
		summary.targets = targetList.filter(isRecord).map((target) => ({
			id: str(target.id) ?? "?",
			title: str(target.title),
			ok: null,
			scenarios: null,
		}));
		try {
			const status = await readJson(join(base, "status.json"));
			if (isRecord(status)) {
				const targets = isRecord(status.targets) ? status.targets : {};
				for (const target of summary.targets) {
					const entry = targets[target.id];
					if (isRecord(entry)) {
						target.ok = typeof entry.ok === "boolean" ? entry.ok : null;
						target.scenarios = str(entry.scenarios);
					}
				}
				const source = isRecord(status.source) ? status.source : {};
				const known = summary.targets.filter((t) => t.ok !== null);
				const blockers = strings(status.blockers);
				summary.status = {
					present: true,
					ok:
						typeof status.ok === "boolean"
							? status.ok && blockers.length === 0
							: known.length > 0
								? known.every((t) => t.ok) && blockers.length === 0
								: null,
					timestamp: str(status.timestamp),
					rev: str(source.rev),
					dirty: typeof source.dirty === "boolean" ? source.dirty : null,
					blockers,
					scope: str(status.scope),
					captures: await existingCaptures(root, status.captures),
				};
			}
		} catch {
			// no status yet: present=false
		}
		kits.push(summary);
	}
	return kits;
}

export interface GameSummary {
	slug: string;
	path: string;
	kit: string | null;
	target: string | null;
	recipe: string | null;
	legacy: boolean;
	title: string | null;
}

/** `games/<slug>/` with game.json, or the legacy Genesis layout. */
export async function listGames(root: string): Promise<GameSummary[]> {
	let names: string[];
	try {
		names = (await readdir(join(root, "games"), { withFileTypes: true }))
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch {
		return [];
	}
	const games: GameSummary[] = [];
	for (const slug of names) {
		const base = join(root, "games", slug);
		try {
			const game = await readJson(join(base, "game.json"));
			if (isRecord(game)) {
				games.push({
					slug,
					path: `games/${slug}`,
					kit: str(game.kit),
					target: str(game.target),
					recipe: str(game.recipe),
					legacy: false,
					title: str(game.title),
				});
				continue;
			}
		} catch {
			// fall through to legacy detection
		}
		if (
			(await exists(join(base, "game.conf"))) &&
			(await exists(join(base, "src/boot/rom_head.c")))
		)
			games.push({
				slug,
				path: `games/${slug}`,
				kit: "genesis",
				target: "md",
				recipe: null,
				legacy: true,
				title: null,
			});
	}
	return games;
}

export interface ResultSummary {
	path: string;
	kit: string | null;
	target: string | null;
	recipe: string | null;
	game: string | null;
	ok: boolean | null;
	scenarios: { total: number; passed: number };
	timestamp: string | null;
	rev: string | null;
	captures: string[];
	artifact: {
		path: string;
		bytes: number | null;
		sha256: string | null;
	} | null;
	blockers: string[];
	scope: string | null;
}

/** Parse one result.json (contract v1). Unknown shapes give nulls, never throw. */
export async function readResult(
	root: string,
	rel: string,
): Promise<ResultSummary | null> {
	const safe = safeRel(rel);
	if (!safe) return null;
	let data: unknown;
	try {
		data = await readJson(join(root, safe));
	} catch {
		return null;
	}
	if (!isRecord(data)) return null;
	const scenarios = Array.isArray(data.scenarios)
		? data.scenarios.filter(isRecord)
		: [];
	const passed = scenarios.filter((s) => s.ok === true).length;
	const blockers = strings(data.blockers);
	const source = isRecord(data.source) ? data.source : {};
	const artifact = isRecord(data.artifact) ? data.artifact : null;
	const artifactPath = artifact ? safeRel(artifact.path) : null;
	return {
		path: safe,
		kit: str(data.kit),
		target: str(data.target),
		recipe: str(data.recipe),
		game: str(data.game),
		ok:
			typeof data.ok === "boolean"
				? data.ok
				: scenarios.length > 0
					? passed === scenarios.length && blockers.length === 0
					: null,
		scenarios: { total: scenarios.length, passed },
		timestamp: str(data.timestamp),
		rev: str(source.rev),
		captures: await existingCaptures(root, data.captures),
		artifact: artifactPath
			? {
					path: artifactPath,
					bytes: typeof artifact?.bytes === "number" ? artifact.bytes : null,
					sha256: str(artifact?.sha256),
				}
			: null,
		blockers,
		scope: str(data.scope),
	};
}

/** Where kit runs write result.json. Walked with a budget; symlinks ignored. */
export const RESULT_SEARCH_ROOTS: readonly string[] = [
	".cache/scratch",
	"games",
	"examples",
];

export async function findResults(
	root: string,
	options: { limit?: number; roots?: readonly string[] } = {},
): Promise<ResultSummary[]> {
	const limit = options.limit ?? 200;
	const found: string[] = [];
	for (const start of options.roots ?? RESULT_SEARCH_ROOTS) {
		for await (const rel of walkFiles(root, start, {
			maxEntries: 400_000,
			maxDepth: 10,
		})) {
			if (rel.endsWith("/result.json") && canRead(rel)) found.push(rel);
		}
	}
	const results: ResultSummary[] = [];
	for (const rel of found) {
		const result = await readResult(root, rel);
		if (result) results.push(result);
	}
	const when = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
	results.sort((a, b) => when(b.timestamp) - when(a.timestamp));
	return results.slice(0, limit);
}
