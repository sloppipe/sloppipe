import {
	bulkUpdateFeedback,
	createFeedback,
	type FeedbackInput,
	type FeedbackPatch,
	updateFeedback,
} from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import {
	feedbackCounts,
	listFeedback,
	readFeedback,
	readGoals,
} from "../content/reads";
import { contentRoot } from "../content/root";
import { discover } from "../studio/discover";
import { buildPageUrl } from "../studio/evidence";

// Area F: playtest feedback (content/games/<slug>/feedback/, CONTENT.md 9b).

async function builds(root: string, slug: string) {
	try {
		const { builds } = await discover(root);
		return builds
			.filter((b) => b.gameDir === `games/${slug}`)
			.map((b) => ({
				id: b.id,
				title: b.title,
				target: b.target,
				kit: b.kit,
				ok: b.ok,
				playable: b.playable,
				timestamp: b.timestamp,
				href: buildPageUrl(b.id),
			}));
	} catch {
		return [];
	}
}

export async function feedbackView(slug: string) {
	const root = contentRoot();
	const [entries, goals, gameBuilds] = await Promise.all([
		listFeedback(root, slug),
		readGoals(root, slug),
		builds(root, slug),
	]);
	return {
		entries,
		counts: feedbackCounts(entries),
		milestones: goals.milestones.map((m) => ({ id: m.id, title: m.title })),
		builds: gameBuilds,
	};
}

export async function feedbackEntry(slug: string, id: string) {
	const root = contentRoot();
	const [entry, goals, gameBuilds] = await Promise.all([
		readFeedback(root, slug, id),
		readGoals(root, slug),
		builds(root, slug),
	]);
	if (!entry) return null;
	return {
		entry,
		milestones: goals.milestones.map((m) => ({ id: m.id, title: m.title })),
		build: gameBuilds.find((b) => b.id === entry.build) ?? null,
	};
}

export function addFeedback(
	input: Omit<FeedbackInput, "source" | "who" | "link"> & { who?: string },
) {
	return runOwner((ctx) =>
		createFeedback(ctx, {
			...input,
			who: input.who?.trim() || "owner",
			source: "owner",
		}),
	);
}

export function editFeedback(input: {
	slug: string;
	id: string;
	patch: FeedbackPatch;
	expectedSha256?: string | undefined;
	capture?: boolean | undefined;
}) {
	return runOwner((ctx) => updateFeedback(ctx, input));
}

export function bulkEditFeedback(input: {
	slug: string;
	ids: string[];
	patch: Pick<FeedbackPatch, "status" | "milestone" | "addTags">;
}) {
	return runOwner((ctx) => bulkUpdateFeedback(ctx, input));
}
