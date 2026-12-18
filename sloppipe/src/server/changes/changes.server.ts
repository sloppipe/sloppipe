import { db } from "#/db";
import { env } from "#/env";
import { WRITE_GLOBS } from "../content/allowlist";
import { isSlug, readContentText, readGameSettings } from "../content/docs";
import { gitHead, gitLog } from "../content/git";
import { contentRoot } from "../content/root";
import { getLastSeen, markSeen } from "../content/seen";
import { sha256Hex } from "../content/write";
import { viewer } from "../viewer.server";
import { describePath, type FeedKind } from "./classify";
import { buildFeed, countNew, INBOX_GROUP, type RawCommit } from "./group";
import { commitMessages, fileVersions, pendingChanges } from "./repo";

// The change feed: commits that touched content paths (git log), grouped by
// game, each marked new or not against the viewer's last-seen marker, plus
// content changes still waiting for the host committer.

const CHANGES_SCOPE = "changes";
const FEED_LIMIT = 150;

async function newSince(
	root: string,
	seenRev: string | null | undefined,
	all: readonly { sha: string }[],
): Promise<Set<string>> {
	// Never looked, or the marker is gone from history: everything is new.
	if (!seenRev) return new Set(all.map((commit) => commit.sha));
	try {
		const fresh = await gitLog(root, [], {
			since: seenRev,
			globs: WRITE_GLOBS,
			limit: 500,
		});
		return new Set(fresh.map((commit) => commit.sha));
	} catch {
		return new Set(all.map((commit) => commit.sha));
	}
}

export interface ChangesQuery {
	game?: string | undefined;
	kind?: FeedKind | undefined;
	agentOnly?: boolean | undefined;
}

export async function changesView(query: ChangesQuery = {}) {
	const root = contentRoot();
	const who = await viewer();
	const head = await gitHead(root).catch(() => null);
	const seen = await getLastSeen(db, who.key, CHANGES_SCOPE);
	let log: Awaited<ReturnType<typeof gitLog>> = [];
	let error: string | null = null;
	try {
		log = await gitLog(root, [], { globs: WRITE_GLOBS, limit: FEED_LIMIT });
	} catch (caught) {
		error = caught instanceof Error ? caught.message : "git failed";
	}
	const messages = await commitMessages(
		root,
		log.map((commit) => commit.sha),
	).catch(() => new Map());
	const raw: RawCommit[] = log.map((commit) => ({
		sha: commit.sha,
		parents: commit.parents,
		subject: commit.subject,
		body: messages.get(commit.sha)?.body ?? "",
		authorName: commit.authorName,
		committedAt: commit.committedAt,
		files: commit.files,
	}));
	const newShas = await newSince(root, seen?.seenRev, raw);
	const everything = buildFeed(raw, newShas);
	const filtered =
		query.game || query.kind || query.agentOnly
			? buildFeed(raw, newShas, query)
			: everything;

	const slugs = new Set<string>();
	for (const group of everything) slugs.add(group.slug ?? INBOX_GROUP);

	let pendingFiles: Awaited<ReturnType<typeof pendingChanges>> = [];
	try {
		pendingFiles = await pendingChanges(root, env.COMMIT_REQUEST_DIR);
	} catch {
		pendingFiles = [];
	}
	for (const file of pendingFiles) {
		const info = describePath(file.path);
		slugs.add(info.slug ?? INBOX_GROUP);
	}
	const titles: Record<string, string> = {};
	for (const slug of slugs) {
		if (slug === INBOX_GROUP) titles[slug] = "Inbox and templates";
		else
			titles[slug] =
				(isSlug(slug)
					? (await readGameSettings(root, slug))?.settings.title
					: null) ?? slug;
	}

	// Working-tree hashes of the documents a one-tap revert targets, so a
	// revert refuses when the file moved on after the page loaded.
	const hashes = new Map<string, string | null>();
	for (const group of filtered)
		for (const commit of group.commits)
			for (const file of commit.files) {
				if (!file.revertible) continue;
				if (!hashes.has(file.path)) {
					const read = await readContentText(root, file.path);
					hashes.set(file.path, "text" in read ? sha256Hex(read.bytes) : null);
				}
				file.currentSha256 = hashes.get(file.path) ?? null;
			}

	const pendingBySlug = new Map<
		string,
		{ slug: string | null; files: (typeof pendingFiles)[number][] }
	>();
	for (const file of pendingFiles) {
		const info = describePath(file.path);
		const key = info.slug ?? INBOX_GROUP;
		const entry = pendingBySlug.get(key) ?? { slug: info.slug, files: [] };
		entry.files.push(file);
		pendingBySlug.set(key, entry);
	}
	const pending = [...pendingBySlug.values()].map((entry) => ({
		slug: entry.slug,
		files: entry.files.map((file) => ({
			...describePath(file.path),
			status: file.status,
			requested: file.requested,
		})),
	}));

	return {
		head,
		seenRev: seen?.seenRev ?? null,
		seenAt: seen?.seenAt.toISOString() ?? null,
		newCount: countNew(everything),
		total: raw.length,
		groups: filtered,
		pending,
		titles,
		games: [...slugs].sort().map((slug) => ({
			value: slug,
			label: titles[slug] ?? slug,
		})),
		query,
		error,
	};
}

export async function markChangesSeen() {
	const who = await viewer();
	const head = await gitHead(contentRoot()).catch(() => null);
	const marker = await markSeen(db, who.key, CHANGES_SCOPE, head);
	return { seenRev: marker.seenRev, seenAt: marker.seenAt.toISOString() };
}

/** How many content commits are newer than the viewer's marker (for the nav badge). */
export async function unseenChangeCount() {
	const root = contentRoot();
	const who = await viewer();
	const seen = await getLastSeen(db, who.key, CHANGES_SCOPE);
	try {
		const log = await gitLog(root, [], {
			...(seen?.seenRev ? { since: seen.seenRev } : {}),
			globs: WRITE_GLOBS,
			limit: 100,
		});
		return { count: log.length, capped: log.length >= 100 };
	} catch {
		return { count: 0, capped: false };
	}
}

/** One file's text before and after a commit, or HEAD versus the working tree for "pending". */
export async function changeDiff(rev: string, path: string) {
	return await fileVersions(contentRoot(), rev, path);
}
