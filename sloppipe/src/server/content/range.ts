// Single byte-range requests (RFC 9110 section 14) for /api/file, so audio and
// video can seek (Safari will not play video without them). Multiple ranges
// are answered with the whole file, which the RFC allows.

export type RangeDecision =
	| { kind: "full" }
	| { kind: "partial"; start: number; end: number }
	| { kind: "unsatisfiable" };

export function parseRange(header: string | null, size: number): RangeDecision {
	if (!header) return { kind: "full" };
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) return { kind: "full" };
	const [, from = "", to = ""] = match;
	if (from === "" && to === "") return { kind: "full" };
	if (from === "") {
		const suffix = Number(to);
		if (suffix === 0 || size === 0) return { kind: "unsatisfiable" };
		return {
			kind: "partial",
			start: Math.max(0, size - suffix),
			end: size - 1,
		};
	}
	const start = Number(from);
	if (start >= size) return { kind: "unsatisfiable" };
	const end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
	if (end < start) return { kind: "full" };
	return { kind: "partial", start, end };
}
