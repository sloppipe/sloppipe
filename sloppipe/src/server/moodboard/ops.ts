import { slugify } from "../content/layout";
import type { Reference as ReadReference } from "../content/reads";

// Area A: pure edits of the mood board's reference list. The UI builds the
// whole next list with these and sends it to saveMoodboard, which recomputes
// every file hash, writes board.json and deletes the files named in
// removeFiles. Unknown keys on a reference are carried through untouched.

/** A stored reference; open to unknown keys, which are carried through untouched. */
export type Reference = ReadReference & Record<string, unknown>;

export type RefFields = Pick<
	ReadReference,
	"title" | "note" | "take" | "source" | "tags"
>;

export function filesDirOf(slug: string): string {
	return `content/games/${slug}/moodboard/files/`;
}

/** `YYYY-MM-DD` in UTC (CONTENT.md timestamps are UTC). */
export function todayUtc(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

/** A reference id from a title: slug, at most 41 characters, unique in the list. */
export function refIdFor(title: string, taken: ReadonlySet<string>): string {
	const base = slugify(title, 36);
	let id = base;
	for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
	return id;
}

export function takenIds(refs: readonly Reference[]): Set<string> {
	return new Set(refs.map((ref) => ref.id));
}

export function newFileReference(
	refs: readonly Reference[],
	input: RefFields & { file: string; media_type: string },
	now: Date = new Date(),
): Reference {
	return {
		id: refIdFor(input.title, takenIds(refs)),
		kind: "file",
		title: input.title.trim(),
		note: input.note,
		take: input.take,
		source: input.source.trim(),
		added: todayUtc(now),
		file: input.file,
		media_type: input.media_type,
		...(input.tags?.length ? { tags: input.tags } : {}),
	};
}

export function newLinkReference(
	refs: readonly Reference[],
	input: RefFields & { url: string },
	now: Date = new Date(),
): Reference {
	return {
		id: refIdFor(input.title, takenIds(refs)),
		kind: "link",
		title: input.title.trim(),
		note: input.note,
		take: input.take,
		source: input.source.trim(),
		added: todayUtc(now),
		url: input.url.trim(),
		...(input.tags?.length ? { tags: input.tags } : {}),
	};
}

export function addReference(
	refs: readonly Reference[],
	ref: Reference,
): Reference[] {
	return [...refs, ref];
}

export function updateReference(
	refs: readonly Reference[],
	id: string,
	fields: Partial<RefFields> & { url?: string | undefined },
): Reference[] {
	return refs.map((ref) => {
		if (ref.id !== id) return ref;
		const next: Reference = { ...ref };
		if (fields.title !== undefined) next.title = fields.title.trim();
		if (fields.note !== undefined) next.note = fields.note;
		if (fields.take !== undefined) next.take = fields.take;
		if (fields.source !== undefined) next.source = fields.source.trim();
		if (fields.url !== undefined && ref.kind === "link")
			next.url = fields.url.trim();
		if (fields.tags !== undefined) {
			if (fields.tags.length) next.tags = fields.tags;
			else delete next.tags;
		}
		return next;
	});
}

/** Move one reference to a position (0-based, clamped). */
export function moveReference(
	refs: readonly Reference[],
	id: string,
	to: number,
): Reference[] {
	const from = refs.findIndex((ref) => ref.id === id);
	if (from < 0) return [...refs];
	const target = Math.min(Math.max(to, 0), refs.length - 1);
	if (target === from) return [...refs];
	const next = [...refs];
	const [item] = next.splice(from, 1);
	next.splice(target, 0, item as Reference);
	return next;
}

export function nudgeReference(
	refs: readonly Reference[],
	id: string,
	direction: -1 | 1,
): Reference[] {
	const from = refs.findIndex((ref) => ref.id === id);
	return from < 0 ? [...refs] : moveReference(refs, id, from + direction);
}

/**
 * Remove a reference. Its file is deleted only when it is one of this board's
 * own files and no other remaining reference still uses it (an idea
 * attachment the reference merely pointed at stays where it is).
 */
export function removeReference(
	refs: readonly Reference[],
	id: string,
	slug: string,
): { references: Reference[]; removeFiles: string[] } {
	const removed = refs.find((ref) => ref.id === id);
	const references = refs.filter((ref) => ref.id !== id);
	const file = removed?.file;
	const dir = filesDirOf(slug);
	const removeFiles =
		file?.startsWith(dir) &&
		!file.slice(dir.length).includes("/") &&
		!references.some((ref) => ref.file === file)
			? [file]
			: [];
	return { references, removeFiles };
}

/** Display-only keys the view adds to each reference; never written back. */
const VIEW_KEYS = ["media", "thumb", "own", "missing"] as const;

/** A reference as stored: the view's extra keys removed, unknown stored keys kept. */
export function toStored(ref: Reference): Reference {
	const copy: Record<string, unknown> = { ...ref };
	for (const key of VIEW_KEYS) delete copy[key];
	return copy as Reference;
}
