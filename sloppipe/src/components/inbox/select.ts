// Shift-click range selection over an ordered list of ids.

/** Ids from `anchor` to `index` inclusive (either direction). */
export function rangeBetween(
	ids: readonly string[],
	anchor: number,
	index: number,
): string[] {
	const [from, to] = anchor <= index ? [anchor, index] : [index, anchor];
	return ids.slice(Math.max(from, 0), to + 1);
}

/**
 * The selection after a click on row `index`: a plain click toggles one row;
 * with shift (and a previous anchor) every row between them takes the state
 * the clicked row is moving to.
 */
export function clickSelect(
	ids: readonly string[],
	selected: ReadonlySet<string>,
	index: number,
	anchor: number | null,
	shift: boolean,
): Set<string> {
	const next = new Set(selected);
	const id = ids[index];
	if (id === undefined) return next;
	const checking = !selected.has(id);
	const targets =
		shift && anchor !== null ? rangeBetween(ids, anchor, index) : [id];
	for (const target of targets)
		if (checking) next.add(target);
		else next.delete(target);
	return next;
}
