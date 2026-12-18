import { describe, expect, it } from "vitest";
import { type GoalDraft, type MilestoneDraft, planRollup } from "./model";

const goal = (id: string): GoalDraft => ({ id, title: id, status: "active" });
const ms = (
	id: string,
	status: string,
	goals: string[] = [],
): MilestoneDraft => ({ id, title: id, status, goals });

describe("planRollup", () => {
	it("counts a milestone linked to two goals once and reports the extra rows", () => {
		const goals = [goal("a"), goal("b")];
		const milestones = [
			ms("m1", "done", ["a"]),
			ms("m2", "done", ["a", "b"]),
			ms("m3", "done", ["a", "b"]),
			ms("m4", "done", ["b"]),
		];
		expect(planRollup(goals, milestones)).toEqual({
			done: 4,
			total: 4,
			shared: 2,
		});
	});
	it("ignores dropped milestones and counts unlinked ones", () => {
		const goals = [goal("a")];
		const milestones = [
			ms("m1", "done", ["a"]),
			ms("m2", "planned"),
			ms("m3", "dropped", ["a"]),
		];
		expect(planRollup(goals, milestones)).toEqual({
			done: 1,
			total: 2,
			shared: 0,
		});
	});
});
