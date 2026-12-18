import {
	type GoalInput,
	type MilestoneInput,
	setMilestoneAcceptance,
} from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import { contentRoot } from "../content/root";
import { evidenceBuildUrl } from "../studio/evidence";
import { goalsDetail, resolveEvidence, saveGoalsUnlocked } from "./core";
import { gatesReport } from "./gates";

// Area D: goals and milestones (goals.json).

export async function goalsView(slug: string) {
	const root = contentRoot();
	const [detail, gates] = await Promise.all([
		goalsDetail(root, slug, (paths) =>
			resolveEvidence(root, paths, (path) => evidenceBuildUrl(root, path)),
		),
		gatesReport(root, slug),
	]);
	return { ...detail, gates };
}

/** The owner's Accept / Withdraw acceptance / Reopen on one milestone. */
export function milestoneAcceptance(input: {
	slug: string;
	id: string;
	action: "accept" | "withdraw" | "reopen";
	expectedSha256?: string | undefined;
}) {
	return runOwner((ctx) => setMilestoneAcceptance(ctx, input));
}

export function saveGoalsDoc(input: {
	slug: string;
	goals: GoalInput[];
	milestones: MilestoneInput[];
	expectedSha256?: string | null | undefined;
}) {
	return runOwner((ctx) => saveGoalsUnlocked(ctx, input));
}
