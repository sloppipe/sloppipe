import { describe, expect, it } from "vitest";
import { clickSelect, rangeBetween } from "./select";

const ids = ["a", "b", "c", "d", "e"];

describe("range select", () => {
	it("a plain click toggles one row", () => {
		const one = clickSelect(ids, new Set(), 2, null, false);
		expect([...one]).toEqual(["c"]);
		expect([...clickSelect(ids, one, 2, 2, false)]).toEqual([]);
	});
	it("shift-click selects everything between the anchor and the click, either way", () => {
		expect(rangeBetween(ids, 1, 3)).toEqual(["b", "c", "d"]);
		expect(rangeBetween(ids, 3, 1)).toEqual(["b", "c", "d"]);
		const next = clickSelect(ids, new Set(["b"]), 3, 1, true);
		expect([...next].sort()).toEqual(["b", "c", "d"]);
		const back = clickSelect(ids, new Set(["d"]), 1, 3, true);
		expect([...back].sort()).toEqual(["b", "c", "d"]);
	});
	it("shift-click on a selected row unselects the range", () => {
		const all = new Set(ids);
		expect([...clickSelect(ids, all, 3, 1, true)].sort()).toEqual(["a", "e"]);
	});
	it("shift without an anchor acts as a plain click", () => {
		expect([...clickSelect(ids, new Set(), 2, null, true)]).toEqual(["c"]);
	});
});
