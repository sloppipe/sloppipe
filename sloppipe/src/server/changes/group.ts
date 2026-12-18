import {
	type Actor,
	type ChangeStatus,
	changeStatus,
	classifyCommit,
	describePath,
	type FeedKind,
	type PathInfo,
} from "./classify";

// Pure: turn git log entries into the change feed. Grouped by game, then by
// commit (newest first), each commit carrying its own files, who made it and
// whether it is newer than the viewer's last-seen marker.

export interface RawCommit {
	sha: string;
	parents: string[];
	subject: string;
	body: string;
	authorName: string;
	committedAt: string;
	files: { status: string; path: string }[];
}

export interface FeedFile extends PathInfo {
	status: ChangeStatus;
	/** No newer commit in the feed touches this path. */
	latest: boolean;
	/** Revision whose content restores the file to how it was before this commit. */
	revertRev: string | null;
	/** The owner can revert this change with one tap. */
	revertible: boolean;
	/** sha256 of the working-tree file (filled in by the server for revertible docs). */
	currentSha256: string | null;
}

export interface FeedCommit {
	sha: string;
	subject: string;
	authorName: string;
	committedAt: string;
	actor: Actor;
	isNew: boolean;
	files: FeedFile[];
}

export interface FeedGroup {
	/** Game slug; null for the inbox, templates and the content README. */
	slug: string | null;
	commits: FeedCommit[];
	newCount: number;
}

export interface FeedFilter {
	/** A game slug, or "_" for the inbox group. */
	game?: string | undefined;
	kind?: FeedKind | undefined;
	agentOnly?: boolean | undefined;
}

export const INBOX_GROUP = "_";

export function buildFeed(
	commits: readonly RawCommit[],
	newShas: ReadonlySet<string>,
	filter: FeedFilter = {},
): FeedGroup[] {
	const latestAt = new Map<string, string>();
	for (const commit of commits)
		for (const file of commit.files)
			if (!latestAt.has(file.path)) latestAt.set(file.path, commit.sha);

	const groups = new Map<string, FeedGroup>();
	for (const commit of commits) {
		const actor = classifyCommit(commit);
		if (filter.agentOnly && actor.kind !== "agent") continue;
		const bySlug = new Map<string | null, FeedFile[]>();
		for (const file of commit.files) {
			const info = describePath(file.path);
			if (filter.kind && info.feedKind !== filter.kind) continue;
			const status = changeStatus(file.status);
			const revertRev = commit.parents[0] ?? null;
			const revertible =
				info.docId !== null &&
				revertRev !== null &&
				// a game's goals, mood board or settings that did not exist before cannot be restored to "nothing"
				!(status === "added" && info.kind !== "page");
			const entry: FeedFile = {
				...info,
				status,
				latest: latestAt.get(file.path) === commit.sha,
				revertRev,
				revertible,
				currentSha256: null,
			};
			const list = bySlug.get(info.slug) ?? [];
			list.push(entry);
			bySlug.set(info.slug, list);
		}
		for (const [slug, files] of bySlug) {
			const key = slug ?? INBOX_GROUP;
			if (
				filter.game !== undefined &&
				filter.game !== "" &&
				filter.game !== key
			)
				continue;
			const group = groups.get(key) ?? { slug, commits: [], newCount: 0 };
			const isNew = newShas.has(commit.sha);
			group.commits.push({
				sha: commit.sha,
				subject: commit.subject,
				authorName: commit.authorName,
				committedAt: commit.committedAt,
				actor,
				isNew,
				files: files.sort(
					(a, b) =>
						Number(a.minor) - Number(b.minor) ||
						(a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
				),
			});
			if (isNew) group.newCount += 1;
			groups.set(key, group);
		}
	}
	return [...groups.values()];
}

/** Total commits in the feed that are new to the viewer, each commit once. */
export function countNew(groups: readonly FeedGroup[]): number {
	const shas = new Set<string>();
	for (const group of groups)
		for (const commit of group.commits) if (commit.isNew) shas.add(commit.sha);
	return shas.size;
}
