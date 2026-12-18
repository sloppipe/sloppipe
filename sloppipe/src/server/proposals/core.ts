import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
	docPath,
	entryPath,
	readContentText,
	readGameSettings,
} from "../content/docs";
import { SLUG } from "../content/layout";
import {
	decideProposal,
	type OwnerContext,
	OwnerError,
	type OwnerResult,
} from "../content/owner";
import { parseDocument } from "../content/pyjson";
import { listProposals, readDoc } from "../content/reads";
import { sha256Hex } from "../content/write";
import { findVersionByHash } from "../game-settings/versions";

// Area D core for proposals (no database, no env). A proposal is the full new
// text of one document plus the hash of the version it was written against
// (`base`). Stale = the target changed since; the owner then sees base,
// current and proposed before accepting, and an accept only goes through
// when the current version is still the one the owner looked at. A stale
// accept is refused (`stale`) unless the owner forces it after seeing the
// three-way picture; "reject as stale" is the other way out. A proposal an
// agent superseded (`./gametime propose --supersedes`) stays on disk and is
// marked `withdrawn` in decisions.jsonl: never pending, never decided again.

export interface Decision {
	id: string;
	target: string;
	decision: string;
	at: string;
	by: string;
	author: string | null;
	summary: string | null;
	stale: boolean;
	result: string | null;
	/** withdrawn only: the proposal that replaced it. */
	supersededBy: string | null;
}

/** decisions.jsonl, newest first; bad lines are skipped. */
export async function readDecisions(
	root: string,
	slug: string,
	limit = 50,
): Promise<Decision[]> {
	return (await readAllDecisions(root, slug)).reverse().slice(0, limit);
}

/** Withdrawn proposal ids -> their decision row. */
export async function withdrawnProposals(
	root: string,
	slug: string,
): Promise<Map<string, Decision>> {
	const out = new Map<string, Decision>();
	for (const row of await readAllDecisions(root, slug))
		if (row.decision === "withdrawn" && !out.has(row.id)) out.set(row.id, row);
	return out;
}

async function readAllDecisions(
	root: string,
	slug: string,
): Promise<Decision[]> {
	const text = await readFile(
		join(root, entryPath(slug), "proposals/decisions.jsonl"),
		"utf8",
	).catch(() => "");
	const out: Decision[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			const row = JSON.parse(line) as Record<string, unknown>;
			const str = (key: string) =>
				typeof row[key] === "string" ? (row[key] as string) : null;
			out.push({
				id: str("id") ?? "",
				target: str("target") ?? "",
				decision: str("decision") ?? "",
				at: str("at") ?? "",
				by: str("by") ?? "",
				author: str("author"),
				summary: str("summary"),
				stale: row.stale === true,
				result: str("result"),
				supersededBy: str("superseded_by"),
			});
		} catch {
			// not a JSON line: `./gametime validate` reports it
		}
	}
	return out;
}

export async function proposalsList(root: string, slug: string) {
	const [proposals, decisions, settings] = await Promise.all([
		listProposals(root, slug),
		readDecisions(root, slug),
		readGameSettings(root, slug),
	]);
	const locks = new Set(settings?.settings.locks ?? []);
	return {
		mode: settings?.settings.mode ?? null,
		proposals: proposals
			.map((p) => ({ ...p, locked: locks.has(p.target) }))
			.sort((a, b) => (a.created < b.created ? 1 : -1)),
		decisions,
	};
}

export async function proposalDetail(root: string, slug: string, id: string) {
	const summary = (
		await listProposals(root, slug, { includeWithdrawn: true })
	).find((p) => p.id === id);
	if (!summary) return { found: false as const, id };
	const withdrawn = (await withdrawnProposals(root, slug)).get(id) ?? null;
	const read = await readContentText(root, summary.path);
	const parsed = "text" in read ? parseDocument(read.text) : null;
	const current = summary.error
		? null
		: await readDoc(root, slug, summary.target);
	const currentText = current && current.error === null ? current.text : null;
	const currentSha = current && current.error === null ? current.sha256 : null;
	let base: {
		text: string | null;
		rev: string | null;
		found: boolean;
	} = { text: null, rev: null, found: summary.base === null };
	if (summary.stale && summary.base) {
		const version = await findVersionByHash(
			root,
			docPath(slug, summary.target),
			summary.base,
		);
		base = {
			text: version?.text ?? null,
			rev: version?.rev ?? null,
			found: version !== null,
		};
	}
	const settings = await readGameSettings(root, slug);
	return {
		found: true as const,
		...summary,
		locked: settings?.settings.locks.includes(summary.target) ?? false,
		mode: settings?.settings.mode ?? null,
		proposed: parsed?.ok ? parsed.body : "",
		proposedSha256: parsed?.ok ? sha256Hex(parsed.body) : null,
		current: currentText ?? "",
		currentSha256: currentSha,
		currentExists: current !== null,
		/** The version the agent started from, when stale and git still has it. */
		baseText: base.text,
		baseRev: base.rev,
		baseFound: base.found,
		/** Set when an agent withdrew it: nothing to decide. */
		withdrawn: withdrawn
			? {
					at: withdrawn.at,
					by: withdrawn.by,
					supersededBy: withdrawn.supersededBy,
				}
			: null,
	};
}

/**
 * Accept or reject. An accept names the current hash the owner reviewed
 * (null when the target does not exist); if the document changed since, the
 * accept is refused (`conflict`). A stale proposal is refused (`stale`)
 * unless `force`. Both are checked by owner.ts `decideProposal` under the
 * content lock, in the same step as the write. Without a reviewed hash, an
 * accept goes through only while the target is still at the proposal's base.
 */
export async function decideReviewed(
	ctx: OwnerContext,
	input: {
		slug: string;
		proposalId: string;
		decision: "accept" | "reject";
		expectedCurrentSha256?: string | null | undefined;
		force?: boolean | undefined;
	},
): Promise<OwnerResult & { target: string; stale: boolean }> {
	if (input.decision === "reject") return await decideProposal(ctx, input);
	const summary = (await listProposals(ctx.root, input.slug)).find(
		(p) => p.id === input.proposalId,
	);
	if (!summary)
		throw new OwnerError(
			"not-found",
			`No proposal ${input.proposalId} (already decided?)`,
		);
	if (summary.error)
		throw new OwnerError(
			"invalid",
			`Proposal ${input.proposalId}: ${summary.error}`,
		);
	if (summary.stale && input.expectedCurrentSha256 === undefined)
		throw new OwnerError(
			"refused",
			`${summary.target} changed since this was proposed; review the current version first`,
		);
	return await decideProposal(ctx, {
		...input,
		expectedCurrentSha256:
			input.expectedCurrentSha256 !== undefined
				? input.expectedCurrentSha256
				: summary.base,
	});
}

/** Pending proposals across every entry, for the navigation badge. */
export async function pendingCounts(root: string) {
	let slugs: string[] = [];
	try {
		slugs = (
			await readdir(join(root, "content/games"), { withFileTypes: true })
		)
			.filter((d) => d.isDirectory() && SLUG.test(d.name))
			.map((d) => d.name)
			.sort();
	} catch {
		slugs = [];
	}
	const byGame: { slug: string; pending: number; stale: number }[] = [];
	for (const slug of slugs) {
		const list = (await listProposals(root, slug)).filter((p) => !p.error);
		if (list.length)
			byGame.push({
				slug,
				pending: list.length,
				stale: list.filter((p) => p.stale).length,
			});
	}
	return {
		total: byGame.reduce((sum, game) => sum + game.pending, 0),
		byGame,
	};
}
