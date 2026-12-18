import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { MAX_TEXT_BYTES } from "../content/allowlist";
import { listGames } from "../content/builds";
import { walkFiles } from "../content/walk";
import { studioReadable } from "./paths";
import { playId } from "./play";
import type { BuildKind, BuildSummary, RunKind } from "./types";

// Finds what the kits built: every result.json under .cache/scratch, games and
// examples, grouped per (kit, target, game folder). Read-only; symlinks are not
// followed. Path conventions differ per kit (relative to the repo, to the game
// folder or to the result's folder; the console kits record an absolute game
// path), so a path is tried against each base and kept only if the file exists.

export const SEARCH_ROOTS: readonly string[] = [
	".cache/scratch",
	"games",
	"examples",
];

export type Json = Record<string, unknown>;

/** The game's `protected` mark from content/games/<slug>/settings.json, with the kit's check script when it exists. */
async function protectedMark(
	root: string,
	gameDir: string,
	kit: string | null,
): Promise<{ check: string | null } | null> {
	const slug = gameDir.split("/").pop() ?? "";
	if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(slug)) return null;
	try {
		const settings = JSON.parse(
			await readFile(
				join(root, "content/games", slug, "settings.json"),
				"utf8",
			),
		) as Json;
		if (settings.protected !== true) return null;
	} catch {
		return null;
	}
	const check =
		kit && /^[a-z0-9]+$/.test(kit)
			? `platforms/${kit}/protected_check.sh`
			: null;
	const exists = check
		? await stat(join(root, check)).then(
				(info) => info.isFile(),
				() => false,
			)
		: false;
	return { check: exists ? check : null };
}

export function isRecord(value: unknown): value is Json {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function str(value: unknown): string | null {
	return typeof value === "string" && value !== "" ? value : null;
}
export function strings(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];
}

export async function readSmallJson(abs: string): Promise<unknown> {
	const info = await stat(abs);
	if (!info.isFile() || info.size > MAX_TEXT_BYTES)
		throw new Error("not a small file");
	return JSON.parse(await readFile(abs, "utf8")) as unknown;
}

export function classifyRun(path: string): RunKind {
	if (/(^|[/_-])(negative|neg)([/_-]|$)/.test(path)) return "negative";
	if (
		/(^|\/)(level-edit|source-edit|script-edit|asset-edit|clean-copy|copy-b|run-b-[^/]*)(\/|$)|-edit(\/|$)/.test(
			path,
		)
	)
		return "variant";
	if (/release/.test(path)) return "release";
	if (/preview/.test(path)) return "preview";
	if (/^\.cache\/scratch\/[a-z0-9]+-selftest\//.test(path)) return "selftest";
	return "other";
}

/** `/any/host/path/.cache/scratch/x` → `.cache/scratch/x`; null when no marker. */
export function rebaseAbsolute(value: string): string | null {
	for (const marker of ["/.cache/scratch/", "/games/", "/examples/"]) {
		const at = value.indexOf(marker);
		if (at >= 0) return value.slice(at + 1);
	}
	return null;
}

function cleanRel(value: string): string | null {
	const rel = value.replace(/^\.\//, "").replace(/\/+$/, "");
	if (!rel || rel.startsWith("/")) return null;
	if (rel.split("/").some((s) => s === "" || s === "." || s === ".."))
		return null;
	return rel;
}

export interface RawRun {
	path: string;
	dir: string;
	kind: RunKind;
	kit: string | null;
	target: string | null;
	recipe: string | null;
	gameDir: string;
	ok: boolean | null;
	timestamp: string | null;
	rev: string | null;
	scenarioTotal: number;
	scenarioPassed: number;
	scenarioSkipped: number;
	captureCount: number;
	data: Json;
}

function dirname(path: string): string {
	const at = path.lastIndexOf("/");
	return at < 0 ? "" : path.slice(0, at);
}

function gameDirOf(data: Json, resultPath: string): string {
	const game = str(data.game);
	if (game) {
		const rel = game.startsWith("/") ? rebaseAbsolute(game) : cleanRel(game);
		if (rel && studioReadable(`${rel}/x`)) return rel;
	}
	const at = resultPath.indexOf("/build/");
	return at > 0 ? resultPath.slice(0, at) : dirname(resultPath);
}

export async function parseRun(
	root: string,
	path: string,
): Promise<RawRun | null> {
	if (!studioReadable(path)) return null;
	let data: unknown;
	try {
		data = await readSmallJson(join(root, path));
	} catch {
		return null;
	}
	if (!isRecord(data)) return null;
	const scenarios = Array.isArray(data.scenarios)
		? data.scenarios.filter(isRecord)
		: [];
	// A scenario flagged `unsupported` is a disclosed gap (e.g. a package that
	// cannot run on this host), not a failure: it has no verdict.
	const skipped = scenarios.filter((s) => s.unsupported === true).length;
	const judged = scenarios.length - skipped;
	const passed = scenarios.filter(
		(s) => s.ok === true && s.unsupported !== true,
	).length;
	const source = isRecord(data.source) ? data.source : {};
	return {
		path,
		dir: dirname(path),
		kind: classifyRun(path),
		kit: str(data.kit),
		target: str(data.target),
		recipe: str(data.recipe),
		gameDir: gameDirOf(data, path),
		ok:
			typeof data.ok === "boolean"
				? data.ok
				: judged > 0
					? passed === judged
					: null,
		timestamp: str(data.timestamp),
		rev: str(source.rev),
		scenarioTotal: judged,
		scenarioPassed: passed,
		scenarioSkipped: skipped,
		captureCount: strings(data.captures).length,
		data,
	};
}

async function isFile(abs: string): Promise<boolean> {
	try {
		return (await stat(abs)).isFile();
	} catch {
		return false;
	}
}
async function isDir(abs: string): Promise<boolean> {
	try {
		return (await stat(abs)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * A path from a result file, as a repo-relative path that exists. Tries the
 * repo root, the game folder and the result's folder in turn.
 */
export async function resolveRunPath(
	root: string,
	run: Pick<RawRun, "gameDir" | "dir">,
	value: unknown,
	want: "file" | "any" = "file",
): Promise<{ rel: string; isDir: boolean } | null> {
	if (typeof value !== "string" || value === "") return null;
	const candidates: string[] = [];
	if (value.startsWith("/")) {
		const rebased = rebaseAbsolute(value);
		if (rebased) candidates.push(rebased);
	} else {
		const rel = cleanRel(value);
		if (rel) {
			candidates.push(rel, `${run.gameDir}/${rel}`, `${run.dir}/${rel}`);
		}
	}
	for (const rel of candidates) {
		if (!studioReadable(rel)) continue;
		const abs = join(root, rel);
		if (await isFile(abs)) return { rel, isDir: false };
		if (want === "any" && (await isDir(abs))) return { rel, isDir: true };
	}
	return null;
}

export interface Group {
	id: string;
	key: string;
	kit: string | null;
	target: string | null;
	recipe: string | null;
	gameDir: string;
	kind: BuildKind;
	runs: RawRun[];
	primary: RawRun | null;
}

export interface Discovery {
	at: number;
	groups: Map<string, Group>;
	builds: BuildSummary[];
	/** play id → repo-relative build folder, for the play route. */
	playable: Map<string, string>;
}

function groupId(key: string): string {
	return createHash("sha256").update(`group:${key}`).digest("hex").slice(0, 12);
}

const when = (value: string | null) => (value ? Date.parse(value) || 0 : 0);

function pickPrimary(runs: RawRun[]): RawRun | null {
	const rank = (run: RawRun) =>
		run.kind === "selftest"
			? 0
			: run.kind === "other" || run.kind === "release"
				? 1
				: run.kind === "preview"
					? 2
					: 3;
	return (
		[...runs].sort(
			(a, b) => rank(a) - rank(b) || when(b.timestamp) - when(a.timestamp),
		)[0] ?? null
	);
}

function groupKind(gameDir: string, runs: RawRun[]): BuildKind {
	if (gameDir.startsWith("games/")) return "game";
	if (runs.some((run) => run.kind === "selftest")) return "example";
	if (runs.every((run) => run.kind === "negative" || run.kind === "variant"))
		return "proof";
	return "other";
}

/** `<gameDir>/dist` or `/release` (or a recorded folder) holding an index.html. */
export async function findPlayDir(
	root: string,
	group: Pick<Group, "gameDir" | "kit" | "target">,
	runs: RawRun[],
): Promise<string | null> {
	if (
		group.target !== "web" &&
		group.kit !== "phaser" &&
		group.kit !== "playcanvas"
	)
		return null;
	const candidates: string[] = [];
	for (const run of runs) {
		const artifact = isRecord(run.data.artifact) ? run.data.artifact : null;
		const found = artifact
			? await resolveRunPath(root, run, artifact.path, "any")
			: null;
		if (found?.isDir) candidates.push(found.rel);
	}
	candidates.push(`${group.gameDir}/dist`, `${group.gameDir}/release`);
	for (const rel of candidates) {
		if (!studioReadable(`${rel}/x`)) continue;
		if (await isFile(join(root, rel, "index.html"))) return rel;
	}
	return null;
}

async function firstCapture(root: string, run: RawRun): Promise<string | null> {
	const list = strings(run.data.captures);
	const ordered = [
		...list.filter((c) => /title|menu|start/i.test(c) && !/@3x|_3x/.test(c)),
		...list,
	];
	for (const value of ordered.slice(0, 40)) {
		const found = await resolveRunPath(root, run, value);
		if (found && /\.(png|gif|jpe?g|webp)$/i.test(found.rel)) return found.rel;
	}
	return null;
}

async function previewThumb(
	root: string,
	gameDir: string,
): Promise<string | null> {
	const { readdir } = await import("node:fs/promises");
	try {
		const names = (await readdir(join(root, gameDir, "preview")))
			.filter((n) => /\.png$/i.test(n) && !/2x|3x/.test(n))
			.sort();
		const first = names[0];
		return first ? `${gameDir}/preview/${first}` : null;
	} catch {
		return null;
	}
}

export async function runDiscovery(root: string): Promise<Discovery> {
	const paths: string[] = [];
	for (const start of SEARCH_ROOTS) {
		for await (const rel of walkFiles(root, start, {
			maxEntries: 400_000,
			maxDepth: 12,
		})) {
			if (rel.endsWith("/result.json") && studioReadable(rel)) paths.push(rel);
		}
	}
	const runs: RawRun[] = [];
	for (const path of paths) {
		const run = await parseRun(root, path);
		if (run) runs.push(run);
	}

	const groups = new Map<string, Group>();
	const add = (
		run: RawRun | null,
		gameDir: string,
		kit: string | null,
		target: string | null,
		recipe: string | null,
	) => {
		const key = `${kit ?? "?"}|${target ?? "?"}|${gameDir}`;
		let group = groups.get(key);
		if (!group) {
			group = {
				id: groupId(key),
				key,
				kit,
				target,
				recipe,
				gameDir,
				kind: "other",
				runs: [],
				primary: null,
			};
			groups.set(key, group);
		}
		if (run) group.runs.push(run);
		group.recipe ??= recipe;
	};
	for (const run of runs)
		add(run, run.gameDir, run.kit, run.target, run.recipe);

	// Games under games/ exist even before they have a result.
	for (const game of await listGames(root)) {
		const known = [...groups.values()].some((g) => g.gameDir === game.path);
		if (!known) add(null, game.path, game.kit, game.target, game.recipe);
	}

	const playable = new Map<string, string>();
	const builds: BuildSummary[] = [];
	for (const group of groups.values()) {
		group.runs.sort((a, b) => when(b.timestamp) - when(a.timestamp));
		group.primary = pickPrimary(group.runs);
		group.kind = groupKind(group.gameDir, group.runs);
		const primary = group.primary;
		const playDir = await findPlayDir(root, group, group.runs);
		if (playDir) playable.set(playId(playDir), playDir);
		let thumb = primary ? await firstCapture(root, primary) : null;
		if (!thumb && group.kind === "game")
			thumb = await previewThumb(root, group.gameDir);
		const slug = group.gameDir.split("/").pop() ?? group.gameDir;
		builds.push({
			id: group.id,
			kit: group.kit,
			target: group.target,
			recipe: group.recipe,
			title: slug,
			gameDir: group.gameDir,
			kind: group.kind,
			ok: primary?.ok ?? null,
			timestamp: primary?.timestamp ?? null,
			rev: primary?.rev ?? null,
			scenarios: {
				total: primary?.scenarioTotal ?? 0,
				passed: primary?.scenarioPassed ?? 0,
				skipped: primary?.scenarioSkipped ?? 0,
			},
			captureCount: primary?.captureCount ?? 0,
			thumb,
			playable: playDir !== null,
			runCount: group.runs.length,
			hasResult: primary !== null,
			protected:
				primary === null && group.kind === "game"
					? await protectedMark(root, group.gameDir, group.kit)
					: null,
		});
	}
	const rankKind: Record<BuildKind, number> = {
		example: 0,
		game: 1,
		other: 2,
		proof: 3,
	};
	builds.sort(
		(a, b) =>
			rankKind[a.kind] - rankKind[b.kind] ||
			(a.kit ?? "").localeCompare(b.kit ?? "") ||
			(a.target ?? "").localeCompare(b.target ?? "") ||
			a.gameDir.localeCompare(b.gameDir),
	);
	return { at: Date.now(), groups, builds, playable };
}

const TTL_MS = 20_000;
const cache = new Map<string, Promise<Discovery>>();

/** Cached for a few seconds: a walk of the scratch tree is not free. */
export async function discover(
	root: string,
	fresh = false,
): Promise<Discovery> {
	const hit = cache.get(root);
	if (hit && !fresh) {
		const found = await hit;
		if (Date.now() - found.at < TTL_MS) return found;
	}
	const next = runDiscovery(root);
	cache.set(root, next);
	next.catch(() => cache.delete(root));
	return await next;
}

let lastMissScan = 0;
/**
 * Build folder for a play id. A miss may mean a build appeared since the last
 * scan, so rescan, at most once every 5 seconds (an unknown id is cheap to send).
 */
export async function playBuildDir(
	root: string,
	id: string,
): Promise<string | null> {
	const found = (await discover(root)).playable.get(id);
	if (found) return found;
	if (Date.now() - lastMissScan < 5000) return null;
	lastMissScan = Date.now();
	return (await discover(root, true)).playable.get(id) ?? null;
}

export function clearDiscoveryCache(): void {
	cache.clear();
	lastMissScan = 0;
}
