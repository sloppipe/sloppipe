import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { MAX_TEXT_BYTES } from "../content/allowlist";
import { type KitSummary, listKits } from "../content/builds";
import { discover, isRecord, readSmallJson, str, strings } from "./discover";
import { kitsEvidence } from "./freshness";
import { resolveStudioFile, studioReadable } from "./paths";
import type {
	BuildSummary,
	KitCard,
	KitDetail,
	KitEvidence,
	KitExample,
	StudioIndex,
} from "./types";

// The data behind the Studio routes: kit cards and kit pages. Build pages come
// from detail.ts.

const KIT_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

function toExample(build: BuildSummary): KitExample {
	return {
		id: build.id,
		title: build.title,
		target: build.target,
		recipe: build.recipe,
		ok: build.ok,
		playable: build.playable,
		thumb: build.thumb,
		kind: build.kind,
	};
}

async function rawStatus(
	root: string,
	kit: string,
): Promise<Record<string, unknown> | null> {
	try {
		const data = await readSmallJson(
			join(root, "platforms", kit, "status.json"),
		);
		return isRecord(data) ? data : null;
	} catch {
		return null;
	}
}

async function readReadme(
	root: string,
	kit: string,
): Promise<{ path: string; body: string } | null> {
	const path = `platforms/${kit}/README.md`;
	try {
		const target = await resolveStudioFile(root, path);
		const info = await stat(target.abs);
		if (info.size > MAX_TEXT_BYTES) return null;
		return { path, body: await readFile(target.abs, "utf8") };
	} catch {
		return null;
	}
}

function limitsOf(status: Record<string, unknown> | null): string[] {
	if (!status) return [];
	const value = status.limits;
	if (typeof value === "string") return [value];
	return strings(value);
}

function card(
	summary: KitSummary,
	status: Record<string, unknown> | null,
	builds: BuildSummary[],
	evidence: KitEvidence,
): KitCard {
	const examples = builds
		.filter(
			(b) =>
				b.kit === summary.kit && (b.kind === "example" || b.kind === "game"),
		)
		.map(toExample);
	const statusThumb = summary.status.captures.find(studioReadable) ?? null;
	return {
		kit: summary.kit,
		title: summary.title,
		ok: summary.status.ok,
		present: summary.status.present,
		timestamp: summary.status.timestamp,
		rev: summary.status.rev,
		dirty: summary.status.dirty,
		evidence,
		targets: summary.targets.map((t) => ({
			id: t.id,
			title: t.title,
			ok: t.ok,
			scenarios: t.scenarios,
		})),
		recipes: summary.recipes,
		blockers: summary.status.blockers,
		limits: limitsOf(status),
		thumb: statusThumb ?? examples.find((e) => e.thumb)?.thumb ?? null,
		examples,
	};
}

export async function studioIndex(root: string): Promise<StudioIndex> {
	const [kits, found] = await Promise.all([listKits(root), discover(root)]);
	const statuses = await Promise.all(
		kits.map(async (kit) => ({
			kit: kit.kit,
			status: await rawStatus(root, kit.kit),
		})),
	);
	const evidence = await kitsEvidence(root, statuses);
	const cards = kits.map((kit, index) =>
		card(
			kit,
			statuses[index]?.status ?? null,
			found.builds,
			evidence.get(kit.kit) as KitEvidence,
		),
	);
	const examples = found.builds.filter(
		(b) => b.kind === "example" || b.kind === "game",
	);
	return {
		kits: cards,
		totals: {
			kits: cards.length,
			green: cards.filter((c) => c.ok === true).length,
			examples: examples.length,
			playable: examples.filter((b) => b.playable).length,
		},
		other: {
			proofs: found.builds.filter((b) => b.kind === "proof").length,
			others: found.builds.filter((b) => b.kind === "other").length,
		},
	};
}

export async function kitDetail(
	root: string,
	name: string,
): Promise<KitDetail | null> {
	if (!KIT_NAME.test(name)) return null;
	const [kits, found] = await Promise.all([listKits(root), discover(root)]);
	const summary = kits.find((kit) => kit.kit === name);
	if (!summary) return null;
	const status = await rawStatus(root, name);
	const evidence = (await kitsEvidence(root, [{ kit: name, status }])).get(
		name,
	) as KitEvidence;
	let meta: Record<string, unknown> = {};
	try {
		const data = await readSmallJson(join(root, "platforms", name, "kit.json"));
		if (isRecord(data)) meta = data;
	} catch {
		// listKits already tolerated this
	}
	const rawTargets = Array.isArray(meta.targets)
		? meta.targets.filter(isRecord)
		: [];
	const statusTargets =
		status && isRecord(status.targets) ? status.targets : {};
	const readme = await readReadme(root, name);
	const scenarios =
		status && Array.isArray(status.scenarios)
			? status.scenarios.filter(isRecord)
			: [];
	const starters =
		status && isRecord(status.starters) ? Object.keys(status.starters) : [];
	const tools: Record<string, string> = {};
	if (status && isRecord(status.tools))
		for (const [key, value] of Object.entries(status.tools))
			if (typeof value === "string" || typeof value === "number")
				tools[key] = String(value);
	const mine = found.builds.filter((b) => b.kit === name);
	return {
		card: card(summary, status, found.builds, evidence),
		title: summary.title,
		defaultTarget: summary.defaultTarget,
		defaultRecipe: str(meta.default_recipe),
		capabilities: summary.capabilities,
		playNote: summary.playNote,
		targets: rawTargets.map((target) => {
			const id = str(target.id) ?? "?";
			const entry = isRecord(statusTargets[id]) ? statusTargets[id] : {};
			return {
				id,
				title: str(target.title),
				artifact: str(target.artifact),
				ok: typeof entry.ok === "boolean" ? entry.ok : null,
				scenarios: str(entry.scenarios),
				scope: str(entry.scope),
			};
		}),
		scope: status ? str(status.scope) : null,
		tools,
		selftest: scenarios.map((s) => ({
			name: str(s.name) ?? "scenario",
			ok: typeof s.ok === "boolean" ? s.ok : null,
			detail: str(s.detail),
		})),
		starters,
		readme,
		examples: mine.filter((b) => b.kind === "example" || b.kind === "game"),
		proofRuns: mine.filter((b) => b.kind === "proof" || b.kind === "other"),
	};
}
