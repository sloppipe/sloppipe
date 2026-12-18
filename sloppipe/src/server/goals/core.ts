import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { readGameSettings } from "../content/docs";
import {
	type GoalInput,
	type MilestoneInput,
	type OwnerContext,
	OwnerError,
	type OwnerResult,
	saveGoals,
} from "../content/owner";
import { canRead, normaliseRelative } from "../content/paths";
import { readGoals } from "../content/reads";
import { evidencePath } from "./digest";

// Area D core for goals and milestones (no database, no env).

/**
 * Replace goals.json as the owner. A `goals` lock does not stop the owner:
 * it only makes the document read-only for agents (the CLI and plan check
 * enforce that).
 */
export async function saveGoalsUnlocked(
	ctx: OwnerContext,
	input: {
		slug: string;
		goals: GoalInput[];
		milestones: MilestoneInput[];
		expectedSha256?: string | null | undefined;
	},
): Promise<OwnerResult> {
	const goalIds = new Set(input.goals.map((goal) => goal.id));
	if (goalIds.size !== input.goals.length)
		throw new OwnerError("invalid", "Goal ids must be unique");
	const milestoneIds = new Set(input.milestones.map((m) => m.id));
	if (milestoneIds.size !== input.milestones.length)
		throw new OwnerError("invalid", "Milestone ids must be unique");
	for (const milestone of input.milestones)
		for (const goal of milestone.goals ?? [])
			if (!goalIds.has(goal))
				throw new OwnerError(
					"invalid",
					`Milestone ${milestone.id} names unknown goal ${goal}`,
				);
	return await saveGoals(ctx, input);
}

export interface EvidenceLink {
	path: string;
	exists: boolean;
	/** Where it opens in the app, or null (shown as a copyable path). */
	href: string | null;
	kind: "build" | "doc" | "file" | "missing";
}

/**
 * Evidence paths as links: a kit `result.json` or a capture opens its Studio
 * build page (the studio's own `evidenceBuildUrl`, so ids match `/studio`), a
 * markdown doc opens in the viewer, anything else stays a copyable path.
 */
export async function resolveEvidence(
	root: string,
	paths: readonly string[],
	buildUrl: (path: string) => Promise<string | null>,
): Promise<EvidenceLink[]> {
	const out: EvidenceLink[] = [];
	for (const raw of paths) {
		let path: string;
		try {
			path = normaliseRelative(raw);
		} catch {
			out.push({ path: raw, exists: false, href: null, kind: "missing" });
			continue;
		}
		const info = canRead(path)
			? await lstat(join(root, path)).catch(() => null)
			: null;
		if (!info?.isFile()) {
			out.push({ path, exists: false, href: null, kind: "missing" });
			continue;
		}
		const build = await buildUrl(path).catch(() => null);
		if (build) {
			out.push({ path, exists: true, href: build, kind: "build" });
			continue;
		}
		if (/\.(md|markdown)$/i.test(path)) {
			out.push({ path, exists: true, href: `/view/${path}`, kind: "doc" });
			continue;
		}
		out.push({ path, exists: true, href: null, kind: "file" });
	}
	return out;
}

export async function goalsDetail(
	root: string,
	slug: string,
	evidence: (paths: string[]) => Promise<EvidenceLink[]>,
) {
	const [data, settings] = await Promise.all([
		readGoals(root, slug),
		readGameSettings(root, slug),
	]);
	const paths = [
		...new Set(
			data.milestones.flatMap((m) => (m.evidence ?? []).map(evidencePath)),
		),
	].filter((path): path is string => typeof path === "string");
	const links = await evidence(paths);
	return {
		...data,
		locked: settings?.settings.locks.includes("goals") ?? false,
		mode: settings?.settings.mode ?? null,
		evidence: Object.fromEntries(links.map((link) => [link.path, link])),
	};
}
