import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gametimeJson, gametimeText } from "../content/cli";
import {
	docPath,
	entryHashes,
	isDocId,
	isPageId,
	isSlug,
	listPages,
	readBaseline,
	readGameSettings,
} from "../content/docs";
import {
	type AgentMode,
	type GameSettingsPatch,
	type OwnerContext,
	OwnerError,
	type OwnerResult,
	recordBaseline,
	revertDocument,
	saveGameSettings,
} from "../content/owner";
import { sha256Hex } from "../content/write";
import { findAbsentRevision, findVersionByHash } from "./versions";

// Area D core (no database, no env: tests drive it on scratch repos).
//
// Invariant protected here (CONTENT.md section 8, owner's brief "agent
// freedom"): an owner action that records documents in baseline.json blesses
// their current bytes as "the owner's version". Leaving `open` records every
// document, so it would silently bless agent edits the owner never saw. The
// settings save therefore needs a review token whenever a document it would
// record differs from the current baseline: the token is a hash of exactly
// what the owner was shown, recomputed on save, and the reviewed hashes go to
// owner.ts, whose baseline guard refuses (`needs-review`), under the content
// lock, any recorded hash that differs from them. A change made after the
// review (by an agent) therefore refuses the save instead of being blessed.

export type Change = "same" | "changed" | "added" | "deleted";

export interface DocState {
	id: string;
	title: string;
	path: string;
	locked: boolean;
	exists: boolean;
	current: string | null;
	baseline: string | null;
	/** Current file against the owner's baseline (`same` when no baseline: nothing guarded). */
	change: Change;
}

function changeOf(current: string | null, base: string | null): Change {
	if (current === base) return "same";
	if (current && base) return "changed";
	return current ? "added" : "deleted";
}

/** Every document of the entry (pages, goals, mood board, settings) against the baseline. */
export async function documentStates(root: string, slug: string) {
	const [found, pages, hashes, baseline] = await Promise.all([
		readGameSettings(root, slug),
		listPages(root, slug),
		entryHashes(root, slug),
		readBaseline(root, slug),
	]);
	const locks = new Set(found?.settings.locks ?? []);
	const titles = new Map<string, string>([
		["goals", "Goals and milestones"],
		["moodboard", "Mood board"],
		["settings", "Settings"],
	]);
	for (const page of pages) titles.set(page.id, page.title);
	const ids: string[] = [
		...pages.map((page) => page.id),
		// Pages on disk that do not parse still count (the CLI hashes them).
		...[...hashes.keys()].filter(
			(id) => isPageId(id) && !pages.some((page) => page.id === id),
		),
		...[...(baseline?.docs.keys() ?? [])].filter(
			(id) => isPageId(id) && !hashes.has(id),
		),
		...[...locks].filter(
			(id) => isPageId(id) && !hashes.has(id) && !baseline?.docs.has(id),
		),
		"goals",
		"moodboard",
		"settings",
	];
	const states: DocState[] = [...new Set(ids)].map((id) => {
		const current = hashes.get(id) ?? null;
		const base = baseline?.docs.get(id) ?? null;
		return {
			id,
			title: titles.get(id) ?? id,
			path: docPath(slug, id),
			locked: locks.has(id),
			exists: current !== null,
			current,
			baseline: base,
			change: baseline ? changeOf(current, base) : "same",
		};
	});
	return { found, baseline, states };
}

// ---------------------------------------------------------------- settings review

export interface SettingsPreview {
	ok: true;
	settingsSha256: string;
	mode: AgentMode;
	nextMode: AgentMode;
	locks: string[];
	nextLocks: string[];
	/** Why documents are recorded: no baseline yet, leaving open, or new locks only. */
	reason: "first-save" | "leaving-open" | "locks";
	/** Only records documents (the reviewed first save); no settings change. */
	recordOnly?: boolean;
	/** Every document this save records as the owner's version. */
	records: DocState[];
	/** The recorded documents whose current content differs from the owner's last version. */
	unseen: DocState[];
	token: string;
	/** False when the patch changes nothing. */
	changes: boolean;
}

function nextSettings(
	mode: AgentMode,
	locks: string[],
	patch: GameSettingsPatch,
): { mode: AgentMode; locks: string[] } {
	return {
		mode: patch.mode ?? mode,
		locks: patch.locks ? [...new Set(patch.locks)] : locks,
	};
}

/**
 * What saving `patch` would record in the baseline, mirroring owner.ts
 * `settingsBaselineDocs` and `computeBaseline`: everything on the first owner
 * save or when the mode leaves `open`; otherwise `settings` plus each newly
 * locked document.
 */
export async function previewSettings(
	root: string,
	slug: string,
	patch: GameSettingsPatch,
): Promise<SettingsPreview | { ok: false; error: string }> {
	if (!isSlug(slug)) return { ok: false, error: "Invalid game slug" };
	const { found, baseline, states } = await documentStates(root, slug);
	if (!found)
		return {
			ok: false,
			error: `content/games/${slug}/settings.json is missing or invalid`,
		};
	const before = found.settings;
	const next = nextSettings(before.mode, before.locks, patch);
	const reason: SettingsPreview["reason"] = !baseline
		? "first-save"
		: before.mode === "open" && next.mode !== "open"
			? "leaving-open"
			: "locks";
	const old = new Set(before.locks);
	const listed =
		reason === "locks"
			? new Set(["settings", ...next.locks.filter((lock) => !old.has(lock))])
			: null;
	const records = states.filter(
		(state) =>
			(listed ? listed.has(state.id) : true) &&
			// computeBaseline only records documents on disk or in the baseline.
			(state.current !== null || state.baseline !== null),
	);
	const unseen = records.filter((state) =>
		baseline ? state.change !== "same" : state.current !== null,
	);
	const token = sha256Hex(
		JSON.stringify([
			found.sha256,
			reason,
			records.map((state) => [state.id, state.current, state.baseline]),
		]),
	);
	return {
		ok: true,
		settingsSha256: found.sha256,
		mode: before.mode,
		nextMode: next.mode,
		locks: before.locks,
		nextLocks: next.locks,
		reason,
		records,
		unseen,
		token,
		changes:
			next.mode !== before.mode ||
			JSON.stringify(next.locks) !== JSON.stringify(before.locks) ||
			(patch.title !== undefined && patch.title.trim() !== before.title) ||
			(patch.summary !== undefined &&
				(patch.summary?.trim() || undefined) !== before.summary),
	};
}

function reviewedOf(preview: SettingsPreview) {
	return Object.fromEntries(
		preview.records.map((state) => [state.id, state.current]),
	);
}

function reviewRefusal(confirm: string | undefined, unseen: number) {
	return new OwnerError(
		"needs-review",
		confirm
			? "Documents changed since you reviewed them; review again"
			: `Review needed: this save records ${unseen} document(s) you have not saved as yours`,
	);
}

/**
 * Save settings only when the owner reviewed what gets recorded: `confirm`
 * must equal the preview token whenever an unseen document would be blessed.
 * The reviewed hashes travel to owner.ts, which checks them again under the
 * content lock while it computes the baseline (no check-then-write window).
 */
export async function saveSettingsReviewed(
	ctx: OwnerContext,
	input: {
		slug: string;
		patch: GameSettingsPatch;
		expectedSha256?: string | undefined;
		confirm?: string | undefined;
	},
): Promise<OwnerResult> {
	const preview = await previewSettings(ctx.root, input.slug, input.patch);
	if (!preview.ok) throw new OwnerError("not-found", preview.error);
	const confirmed = input.confirm === preview.token;
	if (preview.unseen.length > 0 && !confirmed)
		throw reviewRefusal(input.confirm, preview.unseen.length);
	return await saveGameSettings(ctx, {
		slug: input.slug,
		patch: input.patch,
		expectedSha256: input.expectedSha256 ?? preview.settingsSha256,
		reviewed: confirmed ? reviewedOf(preview) : undefined,
	});
}

/**
 * The first owner save of a game that has no baseline (it was created
 * outside SlopPipe, for example by an agent through the CLI): every document
 * as it is now, for review. Recording it is `./gametime owner save <slug>`.
 */
export async function previewFirstSave(
	root: string,
	slug: string,
): Promise<SettingsPreview | { ok: false; error: string }> {
	const preview = await previewSettings(root, slug, {});
	if (!preview.ok) return preview;
	if (preview.reason !== "first-save")
		return { ok: false, error: "This game already has an owner baseline" };
	return { ...preview, recordOnly: true, changes: preview.records.length > 0 };
}

/** Record every document as reviewed in `previewFirstSave` (token must match). */
export async function recordFirstSave(
	ctx: OwnerContext,
	input: { slug: string; confirm: string },
): Promise<OwnerResult> {
	const preview = await previewFirstSave(ctx.root, input.slug);
	if (!preview.ok) throw new OwnerError("refused", preview.error);
	if (input.confirm !== preview.token)
		throw reviewRefusal(input.confirm, preview.unseen.length);
	return await recordBaseline(ctx, {
		slug: input.slug,
		docs: "all",
		reviewed: reviewedOf(preview),
	});
}

// ---------------------------------------------------------------- accept current / revert

/**
 * "Accept current" on a plan-check row: record one document's current bytes
 * as the owner's version (`./gametime owner save <slug> --doc <id>`) through
 * owner.ts `recordBaseline`, which refuses (`needs-review`) when the document
 * is no longer at the hash the owner looked at.
 */
export function recordOwnerVersion(
	ctx: OwnerContext,
	input: { slug: string; docId: string; expectedSha256: string | null },
): Promise<OwnerResult> {
	return recordBaseline(ctx, {
		slug: input.slug,
		docs: [input.docId],
		reviewed: { [input.docId]: input.expectedSha256 },
	});
}

export interface RevertPlan {
	/** Revision to revert to, or null when none can be found. */
	rev: string | null;
	/** What the revert does. */
	action: "restore" | "delete" | null;
	/** Why there is no revert, in the owner's terms. */
	unavailable: string | null;
	subject: string | null;
	committedAt: string | null;
	/** Other documents the revert would also record (reverting settings out of open mode). */
	alsoRecords: string[];
}

/** How to put a document back to the owner's baseline version, if git still has it. */
export async function revertPlan(
	root: string,
	slug: string,
	docId: string,
): Promise<RevertPlan> {
	const none = (unavailable: string): RevertPlan => ({
		rev: null,
		action: null,
		unavailable,
		subject: null,
		committedAt: null,
		alsoRecords: [],
	});
	const baseline = await readBaseline(root, slug);
	if (!baseline) return none("No owner baseline yet");
	const path = docPath(slug, docId);
	const hash = baseline.docs.get(docId) ?? null;
	if (hash === null) {
		if (!isPageId(docId))
			return none(
				"The owner never saved this document; there is no owner version to go back to",
			);
		const rev = await findAbsentRevision(root, path);
		return rev
			? {
					rev,
					action: "delete",
					unavailable: null,
					subject: null,
					committedAt: null,
					alsoRecords: [],
				}
			: none("No revision without this page was found in git history");
	}
	const found = await findVersionByHash(root, path, hash);
	if (!found)
		return none(
			"The owner's version is not in git history (it was saved but never committed, or is older than the last 200 commits)",
		);
	let alsoRecords: string[] = [];
	if (docId === "settings") {
		const current = await readGameSettings(root, slug);
		let target: AgentMode | null = null;
		try {
			const mode = (JSON.parse(found.text) as { mode?: unknown }).mode;
			if (mode === "open" || mode === "guided" || mode === "strict")
				target = mode;
		} catch {
			target = null;
		}
		if (current?.settings.mode === "open" && target && target !== "open") {
			const { states } = await documentStates(root, slug);
			alsoRecords = states
				.filter((state) => state.id !== "settings" && state.change !== "same")
				.map((state) => state.id);
		}
	}
	return {
		rev: found.rev,
		action: "restore",
		unavailable: null,
		subject: found.subject,
		committedAt: found.committedAt,
		alsoRecords,
	};
}

/** Revert a document to the owner's baseline version (the revision is recomputed here, never trusted from the client). */
export async function revertToOwnerVersion(
	ctx: OwnerContext,
	input: { slug: string; docId: string; expectedSha256?: string | null },
): Promise<OwnerResult> {
	if (!isDocId(input.docId))
		throw new OwnerError("invalid", "Invalid document id");
	const plan = await revertPlan(ctx.root, input.slug, input.docId);
	if (!plan.rev)
		throw new OwnerError("not-found", plan.unavailable ?? "No revision found");
	return await revertDocument(ctx, {
		slug: input.slug,
		docId: input.docId,
		rev: plan.rev,
		expectedSha256: input.expectedSha256,
	});
}

// ---------------------------------------------------------------- plan check

export interface Violation {
	doc: string | null;
	path: string;
	rule: string;
	change: string | null;
	detail: string;
}

interface PlanCheckJson {
	ok: boolean;
	games: {
		slug: string;
		mode: string | null;
		baseline: boolean;
		ok: boolean;
		violations: Violation[];
	}[];
}

/** `./gametime plancheck <slug> --json`, with a revert plan per violating document. */
export async function planCheckView(root: string, slug: string) {
	try {
		const { data } = await gametimeJson<PlanCheckJson>(root, "plancheck", slug);
		const game = data.games.find((g) => g.slug === slug) ?? data.games[0];
		const hashes = await entryHashes(root, slug);
		const violations = await Promise.all(
			(game?.violations ?? []).map(async (violation) => ({
				...violation,
				current: violation.doc ? (hashes.get(violation.doc) ?? null) : null,
				revert: violation.doc
					? await revertPlan(root, slug, violation.doc)
					: null,
			})),
		);
		return {
			ran: true as const,
			ok: game?.ok ?? data.ok,
			baseline: game?.baseline ?? false,
			violations,
			error: null,
		};
	} catch (error) {
		return {
			ran: false as const,
			ok: false,
			baseline: false,
			violations: [],
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

// ---------------------------------------------------------------- diff against the owner's version

export async function ownerVersionDiff(
	root: string,
	slug: string,
	docId: string,
) {
	const path = docPath(slug, docId);
	const currentBytes = await readFile(join(root, path)).catch(() => null);
	const baseline = await readBaseline(root, slug);
	const baseHash = baseline?.docs.get(docId) ?? null;
	const found = baseHash ? await findVersionByHash(root, path, baseHash) : null;
	return {
		docId,
		path,
		current: currentBytes ? currentBytes.toString("utf8") : null,
		currentSha256: currentBytes ? sha256Hex(currentBytes) : null,
		baselineSha256: baseHash,
		hasBaseline: baseline !== null,
		baselineText: found?.text ?? null,
		baselineRev: found?.rev ?? null,
		baselineSubject: found?.subject ?? null,
		/** The baseline names a version that git does not have. */
		baselineMissing: baseHash !== null && found === null,
	};
}

// ---------------------------------------------------------------- context pack

/**
 * The agent's view: `./gametime context <slug>` as text (what an agent reads)
 * plus the JSON `may_change` summary, both through the read-only CLI wrapper.
 */
export async function contextPack(root: string, slug: string) {
	if (!isSlug(slug)) return { ok: false as const, error: "Invalid slug" };
	const [text, json] = await Promise.all([
		gametimeText(root, "context", slug).then(
			(out) => ({ ok: true as const, out }),
			(error: unknown) => ({
				ok: false as const,
				out: error instanceof Error ? error.message : String(error),
			}),
		),
		gametimeJson<{
			may_change: {
				mode: string;
				docs: Record<string, string>;
				new_pages: string;
				proposals: boolean;
				notes: boolean;
				ideas: boolean;
				locked: string[];
			} | null;
			rules: string;
		}>(root, "context", slug).catch(() => null),
	]);
	if (!text.ok) return { ok: false as const, error: text.out.slice(0, 500) };
	return {
		ok: true as const,
		command: `./gametime context ${slug}`,
		text: text.out,
		rules: json?.data.rules ?? null,
		mayChange: json?.data.may_change ?? null,
	};
}
