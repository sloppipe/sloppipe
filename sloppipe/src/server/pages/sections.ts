// Pure: the order of design pages and which standard sections a game still
// lacks (CONTENT.md sections 5 and 6). Pages sort by `order`, then id; the
// standard sections are the templates other than `free`, in template order.

export interface TemplateInfo {
	id: string;
	title: string;
	order: number;
}

export interface PageLike {
	id: string;
	template: string;
	order: number;
}

export function comparePages(a: PageLike, b: PageLike): number {
	return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function orderPages<T extends PageLike>(pages: readonly T[]): T[] {
	return [...pages].sort(comparePages);
}

export function standardTemplates<T extends TemplateInfo>(
	templates: readonly T[],
): T[] {
	return templates
		.filter((template) => template.id !== "free")
		.sort(
			(a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
		);
}

/**
 * Standard sections with no page yet, in template order. A page covers a
 * section when it was made from that template or carries its id.
 */
export function missingSections<T extends TemplateInfo>(
	pages: readonly PageLike[],
	templates: readonly T[],
): T[] {
	const have = new Set<string>();
	for (const page of pages) {
		have.add(page.template);
		have.add(page.id);
	}
	return standardTemplates(templates).filter(
		(template) => !have.has(template.id),
	);
}

/** Page ids in display order after moving one by `delta` places (clamped). */
export function movePage(
	ids: readonly string[],
	id: string,
	delta: number,
): string[] {
	const from = ids.indexOf(id);
	if (from < 0) return [...ids];
	const to = Math.min(Math.max(from + delta, 0), ids.length - 1);
	const next = [...ids];
	next.splice(from, 1);
	next.splice(to, 0, id);
	return next;
}

/** Page ids after dragging `id` to sit at position `to` (clamped). */
export function moveTo(
	ids: readonly string[],
	id: string,
	to: number,
): string[] {
	const from = ids.indexOf(id);
	if (from < 0) return [...ids];
	const next = [...ids];
	next.splice(from, 1);
	next.splice(Math.min(Math.max(to, 0), next.length), 0, id);
	return next;
}
