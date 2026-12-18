import { classifyCommit } from "../changes/classify";
import { commitMessages } from "../changes/repo";
import { listGames, listKits } from "../content/builds";
import { gametimeJson } from "../content/cli";
import {
	isSlug,
	listPages,
	readBaseline,
	readContentText,
	readGameSettings,
	TEMPLATE_IDS,
} from "../content/docs";
import { listEntries } from "../content/entries";
import { gitLog } from "../content/git";
import { type AgentMode, createConcept, startOf } from "../content/owner";
import { runOwner } from "../content/owner-live.server";
import { parseDocument } from "../content/pyjson";
import {
	feedbackCounts,
	listFeedback,
	listNotes,
	listProposals,
	readBoard,
	readGoals,
} from "../content/reads";
import { contentRoot } from "../content/root";
import { gatesReport } from "../goals/gates";
import { pendingCounts } from "../proposals/core";
import { kitChoices } from "../studio/choices";
import { discover } from "../studio/discover";

// Games list, the per-game header (layout) and overview. Shared by every
// per-game area; areas read their own data in their own server modules.

export async function gamesView() {
	const root = contentRoot();
	const [entries, kits, pending] = await Promise.all([
		listEntries(root),
		listKits(root),
		pendingCounts(root).catch(() => ({ total: 0, byGame: [] })),
	]);
	const reviewed = await Promise.all(
		entries.map(async (entry) =>
			entry.entry ? (await readBaseline(root, entry.slug)) !== null : true,
		),
	);
	const starts = await Promise.all(
		entries.map(async (entry) => {
			if (!entry.entry || entry.kitGame) return null;
			const found = await readGameSettings(root, entry.slug);
			return found ? startOf(found.settings) : null;
		}),
	);
	return {
		entries: entries.map((entry, index) => ({
			...entry,
			/** False for an entry with no owner baseline yet (made outside SlopPipe). */
			reviewed: reviewed[index] ?? true,
			/** The owner's pending start request (concepts only). */
			start: starts[index] ?? null,
		})),
		kitTitles: Object.fromEntries(kits.map((kit) => [kit.kit, kit.title])),
		/** Pending agent proposals per game: `{ slug: { pending, stale } }`. */
		proposals: Object.fromEntries(
			pending.byGame.map((game) => [
				game.slug,
				{ pending: game.pending, stale: game.stale },
			]),
		) as Record<string, { pending: number; stale: number }>,
	};
}

async function lastChange(root: string, slug: string) {
	try {
		const [commit] = await gitLog(root, [`content/games/${slug}`], {
			limit: 1,
		});
		return commit
			? {
					sha: commit.sha,
					subject: commit.subject,
					committedAt: commit.committedAt,
				}
			: null;
	} catch {
		return null;
	}
}

/** Header data for /games/$slug and its sub-pages; `found: false` when neither an entry nor a kit game exists. */
export async function gameView(slug: string) {
	if (!isSlug(slug)) return { found: false as const, slug };
	const root = contentRoot();
	const [settings, games, kits] = await Promise.all([
		readGameSettings(root, slug),
		listGames(root),
		listKits(root),
	]);
	const kitGame = games.find((game) => game.slug === slug) ?? null;
	const { stat } = await import("node:fs/promises");
	const hasEntry = await stat(`${root}/content/games/${slug}`)
		.then((info) => info.isDirectory())
		.catch(() => false);
	if (!hasEntry && !kitGame) return { found: false as const, slug };
	const [pages, goals, board, proposals, notes, change, baseline, feedback] =
		await Promise.all([
			listPages(root, slug),
			readGoals(root, slug),
			readBoard(root, slug),
			listProposals(root, slug),
			listNotes(root, slug),
			lastChange(root, slug),
			hasEntry ? readBaseline(root, slug) : Promise.resolve(null),
			hasEntry ? listFeedback(root, slug) : Promise.resolve([]),
		]);
	const kit = kitGame?.kit ?? null;
	return {
		found: true as const,
		slug,
		entry: hasEntry ? `content/games/${slug}` : null,
		title: settings?.settings.title ?? kitGame?.title ?? slug,
		summary: settings?.settings.summary ?? null,
		stage: kitGame ? ("game" as const) : ("concept" as const),
		kit,
		kitTitle: kits.find((k) => k.kit === kit)?.title ?? null,
		kitGamePath: kitGame?.path ?? null,
		mode: (settings?.settings.mode ?? null) as AgentMode | null,
		locks: settings?.settings.locks ?? [],
		protected:
			settings?.settings.protected === true || kitGame?.legacy === true,
		settingsError:
			hasEntry && !settings ? "settings.json is missing or invalid" : null,
		/**
		 * True when the entry has no owner baseline yet (made outside
		 * SlopPipe): owner writes are refused with `needs-review` until the
		 * owner records the first save (Settings). Editing controls disable.
		 */
		needsReview: hasEntry && baseline === null,
		/** The owner's start request while this is a concept (CONTENT.md section 5); null once the kit game exists. */
		start: settings && !kitGame ? startOf(settings.settings) : null,
		counts: {
			pages: pages.length,
			references: board.references.length,
			goals: goals.goals.length,
			milestones: goals.milestones.length,
			proposals: proposals.length,
			notes: notes.length,
			/** Open feedback (open + triaged). */
			feedback: feedbackCounts(feedback).open,
		},
		lastChange: change,
	};
}

const STANDARD_SECTIONS = TEMPLATE_IDS.filter((id) => id !== "free");

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * A page is a stub while its body is still its template's starting body, or
 * holds nothing but headings and template prompts (`<!-- -->`).
 */
function isStub(body: string, templateBody: string | null): boolean {
	if (templateBody !== null && squash(body) === squash(templateBody))
		return true;
	return (
		body
			.replace(/<!--[\s\S]*?-->/g, "")
			.split("\n")
			.filter((line) => line.trim() && !/^#{1,6}\s/.test(line.trim()))
			.join("").length === 0
	);
}

async function readTemplate(
	root: string,
	id: string,
): Promise<{ title: string; body: string | null }> {
	const read = await readContentText(root, `content/templates/${id}.md`);
	if (!("text" in read)) return { title: id, body: null };
	const parsed = parseDocument(read.text);
	if (!parsed.ok) return { title: id, body: null };
	const title = parsed.meta.get("title");
	return {
		title: typeof title === "string" && title ? title : id,
		body: parsed.body,
	};
}

/** The latest kit run for the game's folder (Studio), or null. */
async function latestBuild(root: string, gameDir: string | null) {
	if (!gameDir) return null;
	try {
		const { builds } = await discover(root);
		return builds.find((build) => build.gameDir === gameDir) ?? null;
	} catch {
		return null;
	}
}

/**
 * The overview page (the landing page of a game): page completeness against
 * the standard sections, goal roll-up, pending proposals, plan check, recent
 * changes and the latest build.
 */
export async function gameOverview(slug: string) {
	if (!isSlug(slug)) return null;
	const root = contentRoot();
	const [pages, goals, proposals, settings, games, feedback, gates] =
		await Promise.all([
			listPages(root, slug),
			readGoals(root, slug),
			listProposals(root, slug),
			readGameSettings(root, slug),
			listGames(root),
			listFeedback(root, slug),
			gatesReport(root, slug),
		]);
	const kitGame = games.find((game) => game.slug === slug) ?? null;
	let changes: {
		sha: string;
		subject: string;
		committedAt: string;
		actor: "owner" | "agent";
	}[] = [];
	try {
		const log = await gitLog(root, [`content/games/${slug}`], { limit: 6 });
		const messages = await commitMessages(
			root,
			log.map((commit) => commit.sha),
		).catch(() => new Map<string, { body: string }>());
		changes = log.map((commit) => ({
			sha: commit.sha,
			subject: commit.subject,
			committedAt: commit.committedAt,
			actor: classifyCommit({
				subject: commit.subject,
				body: messages.get(commit.sha)?.body ?? "",
				committedAt: commit.committedAt,
			}).kind,
		}));
	} catch {
		changes = [];
	}
	const locks = new Set(settings?.settings.locks ?? []);
	const templates = new Map(
		await Promise.all(
			TEMPLATE_IDS.map(
				async (id) => [id as string, await readTemplate(root, id)] as const,
			),
		),
	);
	const stubs = new Map<string, boolean>();
	for (const page of pages) {
		const read = await readContentText(root, page.path);
		if (!("text" in read)) continue;
		const parsed = parseDocument(read.text);
		if (parsed.ok)
			stubs.set(
				page.id,
				isStub(parsed.body, templates.get(page.template)?.body ?? null),
			);
	}
	const sections = await Promise.all(
		STANDARD_SECTIONS.map(async (template) => {
			const page =
				pages.find((p) => p.template === template) ??
				pages.find((p) => p.id === template) ??
				null;
			return {
				template,
				title: page?.title ?? templates.get(template)?.title ?? template,
				pageId: page?.id ?? null,
				state: !page
					? ("missing" as const)
					: stubs.get(page.id)
						? ("stub" as const)
						: ("written" as const),
			};
		}),
	);
	const counted = goals.milestones.filter((m) => m.status !== "dropped");
	const next =
		goals.milestones.find((m) => m.status === "active") ??
		goals.milestones.find((m) => m.status === "planned") ??
		null;
	const check = settings
		? await gametimeJson<{
				games: {
					slug: string;
					ok: boolean;
					baseline: boolean;
					violations: { doc: string | null; rule: string }[];
				}[];
			}>(root, "plancheck", slug)
				.then(({ data }) => {
					const game = data.games.find((g) => g.slug === slug);
					return game
						? {
								ok: game.ok,
								violations: game.violations.length,
								docs: [
									...new Set(game.violations.map((v) => v.doc).filter(Boolean)),
								] as string[],
							}
						: null;
				})
				.catch(() => null)
		: null;
	const baseline = await readBaseline(root, slug);
	return {
		sections,
		pages: pages.map((page) => ({
			id: page.id,
			title: page.title,
			template: page.template,
			path: page.path,
			locked: locks.has(page.id),
			stub: stubs.get(page.id) ?? false,
		})),
		goals: {
			total: goals.goals.filter((g) => g.status !== "dropped").length,
			met: goals.goals.filter((g) => g.status === "met").length,
			milestones: counted.length,
			done: counted.filter((m) => m.status === "done").length,
			next: next
				? {
						id: next.id,
						title: next.title,
						status: next.status,
						due: next.due ?? null,
					}
				: null,
		},
		milestones: goals.milestones
			.filter((m) => m.status === "active" || m.status === "planned")
			.map((m) => ({
				id: m.id,
				title: m.title,
				status: m.status,
				due: m.due ?? null,
			})),
		goalsError: goals.error,
		proposals: proposals.map((p) => ({
			id: p.id,
			target: p.target,
			author: p.author,
			summary: p.summary,
			stale: p.stale,
		})),
		review: {
			baselineSaved: baseline?.saved ?? null,
			check,
		},
		changes,
		build: await latestBuild(root, kitGame?.path ?? null),
		/** Kits for the "Start building" card (a concept with an entry only). */
		kitChoices: kitGame || !settings ? [] : await kitChoices(root),
		gates: gates
			? {
					track: gates.track,
					releaseNeedsGates: gates.release_needs_gates,
					releaseBlocked: gates.release_blocked,
				}
			: null,
		feedback: {
			...feedbackCounts(feedback),
			recent: feedback
				.filter((f) => f.status === "open" || f.status === "triaged")
				.slice(0, 3)
				.map((f) => ({
					id: f.id,
					who: f.who,
					source: f.source,
					created: f.created,
					rating: f.rating,
					text: Array.from(f.text).slice(0, 160).join(""),
				})),
		},
	};
}

export function newConcept(input: {
	slug: string;
	title?: string | undefined;
	mode?: AgentMode | undefined;
}) {
	return runOwner((ctx) => createConcept(ctx, input));
}
