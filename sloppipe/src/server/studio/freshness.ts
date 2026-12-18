import { realpath } from "node:fs/promises";
import { runGit } from "../content/git";
import type { KitEvidence } from "./types";

// Is a kit's platforms/<kit>/status.json still evidence for the kit as it is
// committed now? The same rule as `./gametime list` (kit_evidence in the CLI);
// both are tested against tests/cli/fixtures/kit-evidence.json.
//   fresh    source.rev exists, the kit's files (status.json aside) are the
//            same at HEAD as at that rev, and source.dirty is false
//   dirty    the same, but the selftest ran on a tree with uncommitted changes
//   stale    the kit's files changed after the rev (how many commits, newest)
//   unknown  no status, no rev, a rev git cannot find, or no git
// Read-only git through runGit (GIT_OPTIONAL_LOCKS=0, allowlisted
// subcommands). Never throws: a git failure is `unknown`.

const REV = /^[0-9a-f]{4,64}$/;
const KIT = /^[a-z0-9][a-z0-9-]{0,40}$/;

function base(kit: string, detail: string): KitEvidence {
	return {
		state: "unknown",
		rev: null,
		dirty: null,
		commits: 0,
		files: 0,
		newest: null,
		detail,
		refresh: `./gametime selftest --kit ${kit}`,
	};
}

async function git(root: string, args: string[]): Promise<string | null> {
	try {
		return await runGit(root, args);
	} catch {
		return null;
	}
}

async function isRepoTop(root: string): Promise<boolean> {
	const top = await git(root, ["rev-parse", "--show-toplevel"]);
	if (!top?.trim()) return false;
	try {
		return (await realpath(top.trim())) === (await realpath(root));
	} catch {
		return false;
	}
}

function commitLines(log: string | null): { subject: string }[] {
	return (log ?? "")
		.split("\n")
		.filter((line) => line.includes("\u001f"))
		.map((line) => ({ subject: line.slice(line.indexOf("\u001f") + 1) }));
}

export async function kitEvidence(
	root: string,
	kit: string,
	status: Record<string, unknown> | null,
	options: { head?: string | null; repo?: boolean } = {},
): Promise<KitEvidence> {
	if (!KIT.test(kit)) return base(kit, "not a kit id");
	if (!status) return base(kit, "no selftest recorded (status.json missing)");
	const source =
		typeof status.source === "object" &&
		status.source !== null &&
		!Array.isArray(status.source)
			? (status.source as Record<string, unknown>)
			: {};
	const out = base(kit, "");
	out.dirty = typeof source.dirty === "boolean" ? source.dirty : null;
	const rev = source.rev;
	if (typeof rev !== "string" || !REV.test(rev)) {
		out.detail = "the selftest recorded no source revision";
		return out;
	}
	out.rev = rev;
	const short = rev.slice(0, 12);
	if (!(options.repo ?? (await isRepoTop(root)))) {
		out.detail = `no git repository here to compare revision ${short} with`;
		return out;
	}
	const full = (
		await git(root, ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`])
	)?.trim();
	if (!full || !REV.test(full)) {
		out.detail = `revision ${short} is not in this repository`;
		return out;
	}
	const head = options.head ?? "HEAD";
	const paths = [
		"--",
		`platforms/${kit}`,
		`:(exclude)platforms/${kit}/status.json`,
	];
	const diff = await git(root, ["diff", "--name-only", full, head, ...paths]);
	if (diff === null) {
		out.detail = `git diff failed for platforms/${kit}`;
		return out;
	}
	const files = diff.split("\n").filter(Boolean).length;
	if (files > 0) {
		const range = `${full}..${head}`;
		let commits = commitLines(
			await git(root, [
				"log",
				"--no-merges",
				"--format=%H%x1f%s",
				range,
				...paths,
			]),
		);
		if (!commits.length)
			commits = commitLines(
				await git(root, ["log", "--format=%H%x1f%s", range, ...paths]),
			);
		out.state = "stale";
		out.files = files;
		out.commits = commits.length;
		out.newest = commits[0]?.subject ?? null;
		out.detail = `platforms/${kit}: ${files} file${files === 1 ? "" : "s"} changed in ${commits.length} commit${commits.length === 1 ? "" : "s"} after the selftest's revision ${short}${out.newest ? ` (newest: ${out.newest})` : ""}`;
	} else if (out.dirty === true) {
		out.state = "dirty";
		out.detail = `the selftest ran on a tree with uncommitted changes (revision ${short})`;
	} else {
		out.state = "fresh";
		out.detail = `the selftest matches the kit as committed (revision ${short})`;
	}
	return out;
}

// Evidence only changes with HEAD or status.json: cache per (HEAD, kit, rev, dirty).
const cache = new Map<string, KitEvidence>();

/** Evidence for many kits with one HEAD lookup; cached until HEAD or the status changes. */
export async function kitsEvidence(
	root: string,
	kits: { kit: string; status: Record<string, unknown> | null }[],
): Promise<Map<string, KitEvidence>> {
	const repo = await isRepoTop(root);
	const head = repo
		? ((
				await git(root, ["rev-parse", "--verify", "--quiet", "HEAD"])
			)?.trim() ?? null)
		: null;
	const out = new Map<string, KitEvidence>();
	for (const { kit, status } of kits) {
		const source =
			status && typeof status.source === "object" && status.source !== null
				? (status.source as Record<string, unknown>)
				: null;
		const key = head
			? `${root}|${head}|${kit}|${String(source?.rev)}|${String(source?.dirty)}`
			: null;
		const hit = key ? cache.get(key) : undefined;
		if (hit) {
			out.set(kit, hit);
			continue;
		}
		const evidence = await kitEvidence(root, kit, status, {
			repo: repo && head !== null,
			head,
		});
		if (key) {
			if (cache.size > 500) cache.clear();
			cache.set(key, evidence);
		}
		out.set(kit, evidence);
	}
	return out;
}
