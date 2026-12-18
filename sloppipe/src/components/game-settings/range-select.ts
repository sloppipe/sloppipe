import { useCallback, useMemo, useRef, useState } from "react";

// Row selection with shift-click ranges (the owner's UI rule for selectable
// rows). Click toggles one row; shift-click sets every row between the last
// clicked row and this one to this row's new state.
//   const sel = useRangeSelect(ids);
//   <input type="checkbox" checked={sel.has(id)} onChange={() => {}}
//          onClick={(e) => sel.toggle(id, e.shiftKey)} />

export function useRangeSelect(ids: readonly string[]) {
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
	const anchor = useRef<string | null>(null);
	const live = useMemo(
		() => new Set([...selected].filter((id) => ids.includes(id))),
		[selected, ids],
	);
	const toggle = useCallback(
		(id: string, shift: boolean) => {
			// Read the anchor now: the state updater runs later, after it moves.
			const from = anchor.current ? ids.indexOf(anchor.current) : -1;
			setSelected((current) => {
				const next = new Set(current);
				const on = !current.has(id);
				const to = ids.indexOf(id);
				if (shift && from >= 0 && to >= 0) {
					const [a, b] = from < to ? [from, to] : [to, from];
					for (const rowId of ids.slice(a, b + 1))
						if (on) next.add(rowId);
						else next.delete(rowId);
				} else if (on) next.add(id);
				else next.delete(id);
				return next;
			});
			anchor.current = id;
		},
		[ids],
	);
	const setAll = useCallback(
		(on: boolean) => setSelected(on ? new Set(ids) : new Set()),
		[ids],
	);
	return {
		selected: live,
		has: (id: string) => live.has(id),
		toggle,
		setAll,
		clear: () => setSelected(new Set()),
		count: live.size,
		all: ids.length > 0 && live.size === ids.length,
	};
}
