// Client-side shapes and helpers for goals.json (CONTENT.md section 5).

export interface GoalDraft {
	id: string;
	title: string;
	status: string;
	detail?: string;
	[key: string]: unknown;
}

export interface MilestoneDraft {
	id: string;
	title: string;
	status: string;
	detail?: string;
	goals?: string[];
	items?: string[];
	gate?: string | null;
	/** Paths, or recorded kit results (objects, kept as they are). */
	evidence?: (string | Record<string, unknown>)[];
	due?: string | null;
	done?: string | null;
	accepted?: { by: string; at: string; evidence: string } | null;
	[key: string]: unknown;
}

export const GATES = [
	"prototype",
	"vertical-slice",
	"content-complete",
	"release-candidate",
	"release",
] as const;

/** Evidence entries that are plain paths (the form edits only these). */
export function evidencePaths(m: MilestoneDraft): string[] {
	return (m.evidence ?? []).filter(
		(entry): entry is string => typeof entry === "string",
	);
}

/**
 * New evidence after the path list was edited: recorded results and kept
 * paths stay where they were, new paths go last (order is part of the
 * acceptance digest, so untouched entries never move).
 */
export function withPaths(
	m: MilestoneDraft,
	paths: readonly string[],
): (string | Record<string, unknown>)[] {
	const keep = new Set(paths);
	const kept = (m.evidence ?? []).filter(
		(entry) => typeof entry !== "string" || keep.has(entry),
	);
	const have = new Set(kept.filter((e) => typeof e === "string"));
	return [...kept, ...paths.filter((p) => !have.has(p))];
}

export const GOAL_STATUS = ["active", "met", "dropped"] as const;
export const MILESTONE_STATUS = [
	"planned",
	"active",
	"done",
	"dropped",
] as const;
export const ITEM_ID = /^[a-z][a-z0-9]*-[a-z0-9]+(\.[0-9]+)*$/;
export const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const STATUS_CLASS: Record<string, string> = {
	active: "text-primary",
	planned: "text-muted-foreground",
	done: "text-ok",
	met: "text-ok",
	dropped: "text-muted-foreground line-through",
};

/** CONTENT.md slugify: lowercase, runs outside a-z0-9 become '-', trimmed, cut. */
export function slugify(text: string, limit = 40): string {
	const slug = text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, limit)
		.replace(/-+$/g, "");
	return slug || "untitled";
}

export function uniqueId(base: string, taken: ReadonlySet<string>): string {
	let id = base;
	for (let n = 2; taken.has(id); n += 1) id = `${base.slice(0, 37)}-${n}`;
	return id;
}

export function today(): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Done / total milestones linked to a goal; dropped milestones do not count. */
export function rollup(
	goalId: string | null,
	milestones: readonly MilestoneDraft[],
) {
	const linked = milestones.filter((m) =>
		goalId === null ? !m.goals?.length : m.goals?.includes(goalId),
	);
	const counted = linked.filter((m) => m.status !== "dropped");
	return {
		linked,
		done: counted.filter((m) => m.status === "done").length,
		total: counted.length,
	};
}

export function move<T>(list: readonly T[], from: number, to: number): T[] {
	if (to < 0 || to >= list.length || from === to) return [...list];
	const next = [...list];
	const [item] = next.splice(from, 1);
	next.splice(to, 0, item as T);
	return next;
}

/** Comma/space separated text to a clean list. */
export function splitList(text: string): string[] {
	return [
		...new Set(
			text
				.split(/[\s,]+/)
				.map((part) => part.trim())
				.filter(Boolean),
		),
	];
}

/**
 * The header roll-up: unique milestones done / total, and how many extra rows
 * the plan view lists because a milestone sits under more than one goal.
 */
export function planRollup(
	goals: readonly GoalDraft[],
	milestones: readonly MilestoneDraft[],
) {
	const counted = milestones.filter((m) => m.status !== "dropped");
	const rows =
		goals.reduce((n, goal) => n + rollup(goal.id, milestones).total, 0) +
		rollup(null, milestones).total;
	return {
		done: counted.filter((m) => m.status === "done").length,
		total: counted.length,
		shared: Math.max(0, rows - counted.length),
	};
}
