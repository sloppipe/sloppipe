import { diffLines } from "diff";

// Line diff for proposals, page history and reverts: rows with old/new line
// numbers, unchanged runs folded down to `context` lines around each change.

export type DiffRow =
	| {
			kind: "same" | "add" | "del";
			text: string;
			oldLine: number | null;
			newLine: number | null;
	  }
	| { kind: "fold"; count: number };

export interface DiffResult {
	rows: DiffRow[];
	added: number;
	removed: number;
	/** True when nothing differs (byte for byte). */
	same: boolean;
}

function lines(value: string): string[] {
	const parts = value.split("\n");
	if (parts.at(-1) === "") parts.pop();
	return parts;
}

export function lineDiff(
	before: string,
	after: string,
	context = 3,
): DiffResult {
	const full: Exclude<DiffRow, { kind: "fold" }>[] = [];
	let oldLine = 1;
	let newLine = 1;
	let added = 0;
	let removed = 0;
	for (const part of diffLines(before, after)) {
		for (const text of lines(part.value)) {
			if (part.added) {
				full.push({ kind: "add", text, oldLine: null, newLine: newLine++ });
				added += 1;
			} else if (part.removed) {
				full.push({ kind: "del", text, oldLine: oldLine++, newLine: null });
				removed += 1;
			} else
				full.push({
					kind: "same",
					text,
					oldLine: oldLine++,
					newLine: newLine++,
				});
		}
	}
	const keep = full.map((row) => row.kind !== "same");
	const near = full.map((_, index) =>
		keep.slice(Math.max(0, index - context), index + context + 1).some(Boolean),
	);
	const rows: DiffRow[] = [];
	let folded = 0;
	full.forEach((row, index) => {
		if (near[index]) {
			if (folded) rows.push({ kind: "fold", count: folded });
			folded = 0;
			rows.push(row);
		} else folded += 1;
	});
	if (folded) rows.push({ kind: "fold", count: folded });
	return { rows, added, removed, same: before === after };
}
