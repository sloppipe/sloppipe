import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

// The host committer (deploy/sloppipe-committer) writes
// `<COMMIT_REQUEST_DIR>/committer-status.json` after every run, skipped runs
// included: result, commits, push, validate, plan check per game, pending
// proposals, branch. The app only reads it. `commitIssues` turns it into the
// quiet banner the shell shows (review findings 7 and 10); the Settings page
// shows the whole status.

export const STATUS_FILE = "committer-status.json";
/** No run for this long and the banner says so (the timer runs every 10 minutes). */
export const STALE_AFTER_MS = 30 * 60 * 1000;
const MAX_STATUS_BYTES = 512 * 1024;

const text = (max: number) =>
	z
		.string()
		.transform((value) => value.slice(0, max))
		.nullable()
		.catch(null);
const count = z.number().int().nonnegative().nullable().catch(null);

const violation = z.object({
	path: z.string().max(400),
	rule: z.string().max(40),
	detail: z.string().max(400),
});

const statusSchema = z.object({
	version: z.literal(1),
	startedAt: text(40).optional(),
	finishedAt: z.string().max(40),
	result: z.enum(["ok", "failed", "skipped"]),
	reason: text(60),
	detail: text(500),
	branch: text(200),
	expectedBranch: text(200).optional(),
	onBranch: z.boolean(),
	head: text(64),
	commits: z
		.array(
			z.object({
				sha: z.string().max(64),
				kind: z.enum(["owner", "outside"]).catch("outside"),
				subject: z.string().max(200),
			}),
		)
		.max(50)
		.catch([]),
	push: z
		.object({
			result: z.string().max(20),
			remote: text(60).optional(),
			ahead: count.optional(),
		})
		.catch({ result: "not-run" }),
	validate: z
		.object({
			result: z.string().max(20),
			errors: count.optional(),
			warnings: count.optional(),
			first: z
				.array(
					z.object({ path: z.string().max(400), detail: z.string().max(400) }),
				)
				.max(10)
				.catch([])
				.optional(),
		})
		.catch({ result: "not-run" }),
	planCheck: z
		.object({
			result: z.string().max(20),
			games: z
				.array(
					z.object({
						slug: z.string().max(60),
						mode: text(20).optional(),
						violations: z.array(violation).max(50).catch([]),
					}),
				)
				.max(200)
				.catch([]),
		})
		.catch({ result: "not-run", games: [] }),
	pendingProposals: z
		.object({
			total: z.number().int().nonnegative(),
			games: z
				.array(z.object({ slug: z.string().max(60), count: z.number().int() }))
				.max(200)
				.catch([]),
		})
		.nullable()
		.catch(null),
	cli: z
		.object({ source: z.string().max(20), rootOverride: z.boolean() })
		.nullable()
		.catch(null),
});

export type CommitStatus = z.infer<typeof statusSchema>;

export type CommitServiceView =
	| { state: "missing"; file: string }
	| { state: "unreadable"; file: string; error: string }
	| { state: "ok"; file: string; status: CommitStatus };

/** Read and check the committer's status file (never throws). */
export async function readCommitStatus(
	requestDir: string,
): Promise<CommitServiceView> {
	const file = join(requestDir, STATUS_FILE);
	try {
		const stats = await lstat(file);
		if (!stats.isFile() || stats.size > MAX_STATUS_BYTES)
			return { state: "unreadable", file, error: "not a regular file" };
	} catch {
		return { state: "missing", file };
	}
	try {
		const parsed = statusSchema.safeParse(
			JSON.parse(await readFile(file, "utf8")),
		);
		if (!parsed.success)
			return { state: "unreadable", file, error: "unexpected format" };
		return { state: "ok", file, status: parsed.data };
	} catch (error) {
		return {
			state: "unreadable",
			file,
			error:
				error instanceof Error ? error.message.slice(0, 200) : "read failed",
		};
	}
}

export interface CommitIssue {
	kind: "stale" | "failed" | "push" | "branch" | "plancheck";
	text: string;
	/** Longer explanation for a tooltip. */
	tip: string;
	/** The game a plan-check issue is about. */
	slug?: string;
}

const REASONS: Record<string, string> = {
	validate: "content does not validate",
	gitattributes: ".gitattributes differs from HEAD",
	commit: "a commit failed",
	"no-cli": "HEAD has no gametime CLI",
	error: "it stopped unexpectedly",
};

/** What the shell banner shows; empty when all is well. */
export function commitIssues(
	view: CommitServiceView,
	now = Date.now(),
): CommitIssue[] {
	if (view.state === "missing")
		return [
			{
				kind: "stale",
				text: "Commit service has not reported yet",
				tip: "No status file from the host committer: saves may not be committed or pushed",
			},
		];
	if (view.state === "unreadable")
		return [
			{
				kind: "stale",
				text: "Commit service status is unreadable",
				tip: view.error,
			},
		];
	const status = view.status;
	const issues: CommitIssue[] = [];
	const finished = Date.parse(status.finishedAt);
	if (!Number.isFinite(finished) || now - finished > STALE_AFTER_MS)
		issues.push({
			kind: "stale",
			text: "Commit service has not run for over 30 minutes",
			tip: `Last run ${status.finishedAt}; the timer runs every 10 minutes`,
		});
	if (!status.onBranch)
		issues.push({
			kind: "branch",
			text: `Checkout is on ${status.branch ?? "a detached HEAD"}, not ${status.expectedBranch ?? "main"}`,
			tip: "The committer skips while the checkout is off its branch: saves stay uncommitted",
		});
	if (status.push.result === "failed")
		issues.push({
			kind: "push",
			text: "Push failed",
			tip: `Commits wait in the checkout${status.push.ahead ? ` (${status.push.ahead} ahead of ${status.push.remote ?? "the remote"})` : ""}; the committer retries every run`,
		});
	if (status.result === "failed" && status.reason !== "push")
		issues.push({
			kind: "failed",
			text: `Commit service failed: ${REASONS[status.reason ?? ""] ?? status.reason ?? "unknown"}`,
			tip: status.detail ?? "See the committer journal",
		});
	for (const game of status.planCheck.games) {
		if (game.violations.length === 0) continue;
		const first = game.violations[0];
		issues.push({
			kind: "plancheck",
			slug: game.slug,
			text: `${game.slug}: ${game.violations.length} plan-check ${game.violations.length === 1 ? "violation" : "violations"}`,
			tip: first ? `${first.rule}: ${first.detail}` : "Plan check failed",
		});
	}
	return issues;
}
