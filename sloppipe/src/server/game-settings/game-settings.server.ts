import {
	type GameSettingsPatch,
	OwnerError,
	type StartInput,
	startOf,
} from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import { contentRoot } from "../content/root";
import { isKitGame, kitChoices, startProblem } from "../studio/choices";
import {
	contextPack,
	documentStates,
	ownerVersionDiff,
	planCheckView,
	previewFirstSave,
	previewSettings,
	recordFirstSave,
	recordOwnerVersion,
	revertToOwnerVersion,
	saveSettingsReviewed,
} from "./core";

// Area D: per-game settings (agent mode, locks, title, summary), the plan
// check with accept/revert, and the agent's context pack.

export async function gameSettingsView(slug: string) {
	const root = contentRoot();
	const { found, baseline, states } = await documentStates(root, slug);
	if (!found) return { found: false as const, slug };
	const { extra: _extra, ...settings } = found.settings;
	return {
		found: true as const,
		settings,
		/** settings.json `release_needs_gates` (CONTENT.md section 5). */
		releaseNeedsGates: found.settings.extra.some(
			([key, value]) => key === "release_needs_gates" && value === true,
		),
		/** settings.json `start`, the owner's start request (CONTENT.md section 5). */
		start: startOf(found.settings),
		sha256: found.sha256,
		baseline: baseline ? { saved: baseline.saved } : null,
		/** Every document with its state against the owner's version; settings last. */
		documents: states,
	};
}

export function planCheck(slug: string) {
	return planCheckView(contentRoot(), slug);
}

export function contextView(slug: string) {
	return contextPack(contentRoot(), slug);
}

export function diffView(slug: string, docId: string) {
	return ownerVersionDiff(contentRoot(), slug, docId);
}

export function preview(slug: string, patch: GameSettingsPatch) {
	return previewSettings(contentRoot(), slug, patch);
}

export function saveSettingsDoc(input: {
	slug: string;
	patch: GameSettingsPatch;
	expectedSha256?: string | undefined;
	confirm?: string | undefined;
}) {
	return runOwner(async (ctx) => {
		if (input.patch.start)
			await assertStartable(ctx.root, input.slug, input.patch.start);
		return await saveSettingsReviewed(ctx, input);
	});
}

/** Refuse a start request the kits do not offer, or one for a concept that is a kit game already. */
export async function assertStartable(
	root: string,
	slug: string,
	start: StartInput,
): Promise<void> {
	if (await isKitGame(root, slug))
		throw new OwnerError(
			"refused",
			`games/${slug} exists: it is a game already`,
		);
	const problem = startProblem(await kitChoices(root), start);
	if (problem) throw new OwnerError("invalid", problem);
}

export function previewFirst(slug: string) {
	return previewFirstSave(contentRoot(), slug);
}

export function recordFirst(input: { slug: string; confirm: string }) {
	return runOwner((ctx) => recordFirstSave(ctx, input));
}

export function acceptCurrent(input: {
	slug: string;
	docId: string;
	expectedSha256: string | null;
}) {
	return runOwner((ctx) => recordOwnerVersion(ctx, input));
}

export function revertToBaseline(input: {
	slug: string;
	docId: string;
	expectedSha256: string | null;
}) {
	return runOwner((ctx) => revertToOwnerVersion(ctx, input));
}
