import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import {
	discover,
	type Group,
	isRecord,
	type RawRun,
	resolveRunPath,
	str,
	strings,
} from "./discover";
import { sha256File } from "./hash";
import { studioReadable } from "./paths";
import { playId, playPrefix } from "./play";
import type {
	ArtifactView,
	BuildDetail,
	CaptureGroup,
	CaptureItem,
	RunLine,
	ScenarioView,
} from "./types";

const IMAGE = /\.(png|gif|jpe?g|webp)$/i;
const ARTIFACT_EXT =
	/\.(bin|gen|md|smd|gb|gbc|gba|nes|sfc|smc|sms|gg|a26|tic|exe|x86_64|pck|zip|bz2|gz|tgz|xz|7z|iso|cue|elf|app|dmg|apk)$/i;
const ARTIFACT_DIRS = [
	"dist",
	"release",
	"build/out",
	"build/dist",
	"build/linux",
	"build/windows",
	"build",
	"out",
];

function baseName(path: string): string {
	return path.split("/").pop() ?? path;
}

const SCALE = /[@_-]([2-9])x(\.[a-z]+)$/i;

/** `title@3x.png`, `title_3x.png`, `title-2x.png` → `title.png` (pairs a frame with its 1x twin). */
function scaleKey(path: string): { key: string; scale: number } {
	const match = SCALE.exec(path);
	return match
		? { key: path.replace(SCALE, "$2"), scale: Number(match[1]) }
		: { key: path, scale: 1 };
}

/** Prefer the largest scaled frame where several exist; keep first-seen order. */
export function dedupeScaled(paths: string[]): string[] {
	const best = new Map<string, { path: string; scale: number }>();
	for (const path of paths) {
		const { key, scale } = scaleKey(path);
		const have = best.get(key);
		if (!have || scale > have.scale) best.set(key, { path, scale });
	}
	return [...best.values()].map((entry) => entry.path);
}

/** How many trailing folders name a group: a generic `captures` folder needs its parent. */
function baseDepth(parts: string[]): number {
	const last = parts.at(-1) ?? "captures";
	return /^(captures|shots|screens|screenshots|frames)$/i.test(last) &&
		parts.length > 1
		? 2
		: 1;
}

/**
 * One heading per capture folder. Folders that would share a heading (the
 * same scenario run on two emulator cores: `gpgx/smoke`, `picodrive/smoke`)
 * take more of their path, parent by parent, until the headings differ.
 */
export function groupLabels(dirs: string[]): string[] {
	const parts = dirs.map((dir) => dir.split("/").filter(Boolean));
	const depth = parts.map(baseDepth);
	const label = (index: number) =>
		parts[index]?.slice(-(depth[index] ?? 1)).join("/") || "captures";
	for (;;) {
		const seen = new Map<string, number[]>();
		dirs.forEach((_, index) => {
			const key = label(index);
			seen.set(key, [...(seen.get(key) ?? []), index]);
		});
		let grew = false;
		for (const indexes of seen.values()) {
			if (indexes.length < 2) continue;
			for (const index of indexes)
				if ((depth[index] ?? 1) < (parts[index]?.length ?? 1)) {
					depth[index] = (depth[index] ?? 1) + 1;
					grew = true;
				}
		}
		if (!grew) break;
	}
	return dirs.map((_, index) => label(index));
}

function matchScenario(
	label: string,
	dir: string,
	scenarios: ScenarioView[],
): { name: string; ok: boolean | null } | null {
	const hay = `${dir}/${label}`.toLowerCase();
	for (const scenario of scenarios) {
		const name = scenario.name.toLowerCase();
		if (name.length >= 3 && hay.includes(name))
			return { name: scenario.name, ok: scenario.ok };
	}
	return null;
}

function toItem(path: string): CaptureItem {
	return { path, name: baseName(path), gif: /\.gif$/i.test(path) };
}

async function resolveCaptures(
	root: string,
	run: RawRun,
): Promise<{ groups: CaptureGroup[]; missing: number }> {
	const scenariosRaw = Array.isArray(run.data.scenarios)
		? run.data.scenarios.filter(isRecord)
		: [];
	const scenarioViews = scenariosRaw.map(scenarioView);
	const claimed = new Set<string>();
	const groups: CaptureGroup[] = [];

	// Scenarios that list their own captures (godot) get a group each.
	for (const scenario of scenariosRaw) {
		const own: string[] = [];
		for (const value of strings(scenario.captures)) {
			const found = await resolveRunPath(root, run, value);
			if (found && IMAGE.test(found.rel)) own.push(found.rel);
		}
		if (own.length === 0) continue;
		for (const path of own) claimed.add(path);
		groups.push({
			label: str(scenario.name) ?? "scenario",
			scenario: {
				name: str(scenario.name) ?? "scenario",
				ok: typeof scenario.ok === "boolean" ? scenario.ok : null,
			},
			items: dedupeScaled(own).map(toItem),
		});
	}

	const listed = strings(run.data.captures);
	const byDir = new Map<string, string[]>();
	let missing = 0;
	const seen = new Set<string>();
	for (const value of listed) {
		const found = await resolveRunPath(root, run, value);
		if (!found || !IMAGE.test(found.rel)) {
			if (!found) missing += 1;
			continue;
		}
		if (claimed.has(found.rel) || seen.has(found.rel)) continue;
		seen.add(found.rel);
		const dir = found.rel.slice(0, found.rel.lastIndexOf("/"));
		const list = byDir.get(dir) ?? [];
		list.push(found.rel);
		byDir.set(dir, list);
	}
	const dirLabels = groupLabels([...byDir.keys()]);
	for (const [position, [dir, paths]] of [...byDir].entries()) {
		const label = dirLabels[position] ?? dir;
		groups.push({
			label,
			scenario: matchScenario(label, dir, scenarioViews),
			items: dedupeScaled(paths).map(toItem),
		});
	}
	return { groups, missing };
}

function scenarioView(raw: Record<string, unknown>): ScenarioView {
	const frame = raw.last_good_frame;
	const skipped = raw.unsupported === true;
	return {
		name: str(raw.name) ?? "scenario",
		ok: skipped ? null : typeof raw.ok === "boolean" ? raw.ok : null,
		skipped,
		detail: str(raw.detail),
		lastGoodFrame:
			typeof frame === "string" || typeof frame === "number"
				? String(frame)
				: null,
		captures: strings(raw.captures).length,
	};
}

/** Failures first, then the rest in the run's order. */
export function orderScenarios(list: ScenarioView[]): ScenarioView[] {
	const rank = (s: ScenarioView) =>
		s.ok === false ? 0 : s.ok === null ? 1 : 2;
	return list
		.map((s, index) => ({ s, index }))
		.sort((a, b) => rank(a.s) - rank(b.s) || a.index - b.index)
		.map((entry) => entry.s);
}

async function artifactView(
	root: string,
	rel: string,
	isDir: boolean,
	recorded: {
		sha256: string | null;
		bytes: number | null;
		note: string | null;
	},
): Promise<ArtifactView> {
	const abs = join(root, rel);
	let bytes: number | null = null;
	let sha = recorded.sha256;
	let hashSource: ArtifactView["hashSource"] = sha ? "recorded" : null;
	if (!isDir) {
		try {
			const info = await stat(abs);
			bytes = info.size;
			if (!sha) {
				sha = await sha256File(abs, info.size, info.mtimeMs);
				hashSource = sha ? "computed" : null;
			}
		} catch {
			// vanished since discovery
		}
	} else bytes = recorded.bytes;
	return {
		name: baseName(rel),
		path: rel,
		isDir,
		bytes,
		recordedBytes: recorded.bytes,
		changedSinceRun:
			!isDir &&
			bytes !== null &&
			recorded.bytes !== null &&
			bytes !== recorded.bytes,
		sha256: sha,
		hashSource,
		note: recorded.note,
	};
}

async function recordedArtifacts(
	root: string,
	run: RawRun | null,
): Promise<ArtifactView[]> {
	if (!run || !isRecord(run.data.artifact)) return [];
	const art = run.data.artifact;
	const out: ArtifactView[] = [];
	const main = await resolveRunPath(root, run, art.path, "any");
	if (main) {
		out.push(
			await artifactView(root, main.rel, main.isDir, {
				sha256: str(art.sha256),
				bytes: typeof art.bytes === "number" ? art.bytes : null,
				note: main.isDir ? "web bundle" : null,
			}),
		);
	}
	const pck = await resolveRunPath(root, run, art.pck);
	if (pck)
		out.push(
			await artifactView(root, pck.rel, false, {
				sha256: str(art.pck_sha256),
				bytes: typeof art.pck_bytes === "number" ? art.pck_bytes : null,
				note: "data pack, keep beside the executable",
			}),
		);
	return out;
}

async function scannedArtifacts(
	root: string,
	gameDir: string,
	have: Set<string>,
): Promise<ArtifactView[]> {
	const out: ArtifactView[] = [];
	for (const dir of ARTIFACT_DIRS) {
		const rel = `${gameDir}/${dir}`;
		if (!studioReadable(`${rel}/x`)) continue;
		let entries: import("node:fs").Dirent[];
		try {
			entries = await readdir(join(root, rel), { withFileTypes: true });
		} catch {
			continue;
		}
		for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
			if (!entry.isFile() || !ARTIFACT_EXT.test(entry.name)) continue;
			const path = `${rel}/${entry.name}`;
			if (have.has(path) || !studioReadable(path)) continue;
			have.add(path);
			out.push(
				await artifactView(root, path, false, {
					sha256: null,
					bytes: null,
					note: null,
				}),
			);
			if (out.length >= 30) return out;
		}
	}
	return out;
}

async function previewCaptures(
	root: string,
	gameDir: string,
): Promise<CaptureGroup | null> {
	const rel = `${gameDir}/preview`;
	if (!studioReadable(`${rel}/x`)) return null;
	try {
		const names = (await readdir(join(root, rel)))
			.filter((name) => IMAGE.test(name) && !name.startsWith("."))
			.sort();
		if (names.length === 0) return null;
		return {
			label: "preview",
			scenario: null,
			items: dedupeScaled(names.map((n) => `${rel}/${n}`)).map(toItem),
		};
	} catch {
		return null;
	}
}

function runLine(run: RawRun): RunLine {
	return {
		path: run.path,
		kind: run.kind,
		ok: run.ok,
		scenarios: {
			total: run.scenarioTotal,
			passed: run.scenarioPassed,
			skipped: run.scenarioSkipped,
		},
		timestamp: run.timestamp,
		target: run.target,
	};
}

function stringMap(value: unknown): Record<string, string> {
	if (!isRecord(value)) return {};
	const out: Record<string, string> = {};
	for (const [key, item] of Object.entries(value))
		if (typeof item === "string" || typeof item === "number")
			out[key] = String(item);
	return out;
}

function rebuildHint(group: Group): string | null {
	if (group.kind === "game") return null;
	if (!group.kit) return null;
	return `./gametime selftest --kit ${group.kit}`;
}

export async function buildDetail(
	root: string,
	id: string,
): Promise<BuildDetail | null> {
	const found = await discover(root);
	const group = [...found.groups.values()].find((g) => g.id === id);
	const summary = found.builds.find((b) => b.id === id);
	if (!group || !summary) return null;
	const primary = group.primary;

	const scenarios = orderScenarios(
		(Array.isArray(primary?.data.scenarios)
			? primary.data.scenarios.filter(isRecord)
			: []
		).map(scenarioView),
	);
	let captureGroups: CaptureGroup[] = [];
	let missing = 0;
	if (primary) {
		const resolved = await resolveCaptures(root, primary);
		captureGroups = resolved.groups;
		missing = resolved.missing;
	}
	if (captureGroups.length === 0 && group.kind === "game") {
		const preview = await previewCaptures(root, group.gameDir);
		if (preview) captureGroups = [preview];
	}

	const artifacts = await recordedArtifacts(root, primary);
	const have = new Set(artifacts.map((a) => a.path));
	artifacts.push(...(await scannedArtifacts(root, group.gameDir, have)));

	const playDirRel = [...found.playable.values()].find(
		(rel) =>
			rel === `${group.gameDir}/dist` ||
			rel === `${group.gameDir}/release` ||
			artifacts.some((a) => a.isDir && a.path === rel),
	);
	const playIdValue = playDirRel ? playId(playDirRel) : null;

	const audio =
		primary && isRecord(primary.data.audio) ? primary.data.audio : null;
	return {
		summary,
		scenarios,
		captureGroups,
		missingCaptures: missing,
		artifacts,
		runs: group.runs.map(runLine),
		resultPath: primary?.path ?? null,
		launch: primary ? str(primary.data.launch) : null,
		scope: primary ? str(primary.data.scope) : null,
		blockers: primary ? strings(primary.data.blockers) : [],
		tools: primary ? stringMap(primary.data.tools) : {},
		audio: audio
			? [audio.checked === true ? "checked" : "not checked", str(audio.detail)]
					.filter(Boolean)
					.join(": ")
			: null,
		play: playIdValue
			? { id: playIdValue, url: `${playPrefix(playIdValue)}index.html` }
			: null,
		rebuildHint:
			artifacts.length === 0 && captureGroups.length === 0
				? rebuildHint(group)
				: null,
	};
}
