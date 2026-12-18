import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { GateTrack } from "#/components/gates/gate-track";
import type { MilestoneProof } from "#/components/goals/acceptance";
import { GridView } from "#/components/goals/grid-view";
import {
	type GoalDraft,
	type MilestoneDraft,
	move,
	planRollup,
	slugify,
	uniqueId,
} from "#/components/goals/model";
import { PlanView } from "#/components/goals/plan-view";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { Segmented } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Empty, Id, Tip } from "#/components/ui";
import { getGoals, saveGoals } from "#/functions/goals";

const GOALS_LOCK_TIP = "Locked for agents: you can still edit";

// Area D: goals and milestones (goals.json, array order is display order).
// Edits stay in a draft until Save; one save writes the whole file through
// the owner layer. A `goals` lock binds agents only: the owner still edits
// here. Gate track, evidence states and acceptance come from the CLI's gate
// report; Accept / Withdraw / Reopen write at once (not part of the draft).
export const Route = createFileRoute("/_app/games/$slug/goals/")({
	loader: ({ params }) => getGoals({ data: { slug: params.slug } }),
	component: Goals,
});

function Goals() {
	const { slug } = Route.useParams();
	const data = Route.useLoaderData();
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [goals, setGoals] = useState<GoalDraft[]>(data.goals as GoalDraft[]);
	const [milestones, setMilestones] = useState<MilestoneDraft[]>(
		data.milestones as MilestoneDraft[],
	);
	const [view, setView] = useState<"plan" | "grid">("plan");
	const [editing, setEditing] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [conflict, setConflict] = useState(false);

	useEffect(() => {
		setGoals(data.goals as GoalDraft[]);
		setMilestones(data.milestones as MilestoneDraft[]);
		setConflict(false);
	}, [data]);

	const dirty = useMemo(
		() =>
			JSON.stringify([goals, milestones]) !==
			JSON.stringify([data.goals, data.milestones]),
		[goals, milestones, data],
	);
	const gate = useReviewGate();
	const readOnly = data.error !== null || busy || gate.blocked;
	const proofs = useMemo(
		() =>
			Object.fromEntries(
				(data.gates?.milestones ?? []).map((m) => [m.id, m as MilestoneProof]),
			),
		[data.gates],
	);

	const takenIds = () =>
		new Set([...goals.map((g) => g.id), ...milestones.map((m) => m.id)]);

	const savedGoalIds = new Set(data.goals.map((g) => g.id));
	const actions = {
		updateGoal: (id: string, patch: Partial<GoalDraft>) =>
			setGoals((list) =>
				list.map((g) => (g.id === id ? { ...g, ...patch } : g)),
			),
		moveGoal: (id: string, delta: -1 | 1) =>
			setGoals((list) => {
				const at = list.findIndex((g) => g.id === id);
				return move(list, at, at + delta);
			}),
		deleteGoal: async (id: string) => {
			const goal = goals.find((g) => g.id === id);
			const linked = milestones.filter((m) => m.goals?.includes(id)).length;
			if (
				!(await confirm({
					title: `Delete goal "${goal?.title ?? id}"?`,
					detail: linked
						? `${linked} milestone(s) stay, unlinked from it.`
						: undefined,
					action: "Delete",
					danger: true,
				}))
			)
				return;
			setGoals((list) => list.filter((g) => g.id !== id));
			setMilestones((list) =>
				list.map((m) =>
					m.goals?.includes(id)
						? { ...m, goals: m.goals.filter((g) => g !== id) }
						: m,
				),
			);
		},
		addMilestone: (goalId: string | null) => {
			const id = uniqueId(`m${milestones.length + 1}`, takenIds());
			setMilestones((list) => [
				...list,
				{
					id,
					title: "New milestone",
					detail: "",
					status: "planned",
					goals: goalId ? [goalId] : [],
					items: [],
					evidence: [],
					due: null,
					done: null,
				},
			]);
			setEditing(`m:${goalId ?? "-"}:${id}`);
		},
		updateMilestone: (id: string, patch: Partial<MilestoneDraft>) =>
			setMilestones((list) =>
				list.map((m) => (m.id === id ? { ...m, ...patch } : m)),
			),
		moveMilestone: (id: string, delta: -1 | 1, within: string | null) =>
			setMilestones((list) => {
				// Swap with the neighbour in the same group (array order is display order).
				const inGroup = (m: MilestoneDraft) =>
					within === null ? !m.goals?.length : m.goals?.includes(within);
				const group = list
					.map((m, index) => ({ m, index }))
					.filter(({ m }) => inGroup(m));
				const at = group.findIndex(({ m }) => m.id === id);
				const other = group[at + delta];
				const self = group[at];
				if (!other || !self) return list;
				const next = [...list];
				next[self.index] = other.m;
				next[other.index] = self.m;
				return next;
			}),
		deleteMilestone: async (id: string) => {
			const m = milestones.find((x) => x.id === id);
			if (
				!(await confirm({
					title: `Delete milestone "${m?.title ?? id}"?`,
					action: "Delete",
					danger: true,
				}))
			)
				return;
			setMilestones((list) => list.filter((x) => x.id !== id));
		},
	};

	const addGoal = () => {
		const id = uniqueId(slugify("new goal"), takenIds());
		setGoals((list) => [
			...list,
			{ id, title: "New goal", detail: "", status: "active" },
		]);
		setEditing(`g:${id}`);
	};

	/** New goals take their id from their title at save time; saved ids never change. */
	const withFinalIds = () => {
		const taken = new Set([...savedGoalIds, ...milestones.map((m) => m.id)]);
		const renames = new Map<string, string>();
		const finalGoals = goals.map((g) => {
			if (savedGoalIds.has(g.id)) return g;
			const id = uniqueId(slugify(g.title), taken);
			taken.add(id);
			renames.set(g.id, id);
			return { ...g, id };
		});
		const finalMilestones = milestones.map((m) =>
			m.goals?.some((id) => renames.has(id))
				? { ...m, goals: m.goals.map((id) => renames.get(id) ?? id) }
				: m,
		);
		return { goals: finalGoals, milestones: finalMilestones };
	};

	const save = async () => {
		setBusy(true);
		try {
			const outcome = await saveGoals({
				data: {
					slug,
					...withFinalIds(),
					expectedSha256: data.sha256,
				},
			});
			if (!outcome.ok && outcome.code === "conflict") setConflict(true);
			if (toastOutcome(outcome, "Goals saved")) {
				setEditing(null);
				await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const {
		done: doneAll,
		total: countedAll,
		shared,
	} = planRollup(goals, milestones);
	const met = goals.filter((g) => g.status === "met").length;

	return (
		<>
			{dialog}
			{data.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{data.error}</p>
			) : null}
			{conflict ? (
				<div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border-[1.5px] border-bad bg-card px-3 py-2 text-[0.8rem]">
					<span className="flex-1">
						goals.json changed since you opened it.
					</span>
					<a
						href={`/view/${data.path}`}
						target="_blank"
						rel="noreferrer"
						className="text-primary underline"
					>
						See the other version
					</a>
					<Button onClick={() => router.invalidate()}>
						Load it (drop mine)
					</Button>
				</div>
			) : null}
			{data.gates?.track.some((row) => row.state !== "empty") ? (
				<GateTrack track={data.gates.track} className="mb-2" />
			) : null}
			<div className="mb-3 flex flex-wrap items-center gap-2">
				{data.locked ? (
					<Tip tip={GOALS_LOCK_TIP}>
						<span
							className="inline-flex items-center gap-1 rounded-sm border border-amber px-1 font-mono text-[0.62rem] text-amber"
							data-testid="goals-lock"
						>
							<PixelIcon name="lock" size={10} />
							locked
						</span>
					</Tip>
				) : null}
				<Tip
					tip={
						shared
							? `Unique milestones done / total, goals met / total. ${shared} milestone${shared === 1 ? " is" : "s are"} linked to more than one goal: listed under each goal below, counted once here.`
							: "Milestones done / total, goals met / total"
					}
				>
					<span className="font-mono text-[0.72rem] text-muted-foreground">
						{doneAll}/{countedAll} milestones
						{shared ? ` (${shared} shared)` : ""} · {met}/{goals.length} goals
					</span>
				</Tip>
				<span className="flex-1" />
				<span className="hidden md:inline-flex">
					<Segmented
						label="View"
						value={view}
						onChange={setView}
						options={[
							{
								value: "plan",
								label: "Plan",
								tip: "Goals with their milestones",
							},
							{ value: "grid", label: "Grid", tip: "Bulk edit every row" },
						]}
					/>
				</span>
				{readOnly ? null : (
					<Button onClick={addGoal}>
						<PixelIcon name="plus" size={10} />
						Goal
					</Button>
				)}
			</div>
			{!goals.length && !milestones.length && readOnly ? (
				<Empty icon="goal" title="No goals or milestones yet" />
			) : view === "grid" ? (
				<div className="hidden md:block">
					<GridView
						goals={goals}
						milestones={milestones}
						readOnly={readOnly}
						setGoals={setGoals}
						setMilestones={setMilestones}
						confirmDelete={(what) =>
							confirm({
								title: `Delete ${what}?`,
								action: "Delete",
								danger: true,
							})
						}
					/>
				</div>
			) : null}
			<div className={view === "grid" ? "md:hidden" : undefined}>
				{goals.length || milestones.length || !readOnly ? (
					<PlanView
						goals={goals}
						milestones={milestones}
						evidence={data.evidence}
						readOnly={readOnly}
						actions={actions}
						editing={editing}
						setEditing={setEditing}
						proof={{ slug, proofs, dirty, blocked: gate.blocked }}
					/>
				) : null}
			</div>
			{dirty ? (
				<div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 md:bottom-2 mt-3 flex items-center gap-2 rounded-md border-[1.5px] border-border-strong bg-card px-3 py-2 shadow-[3px_3px_0_var(--shadow-hard)]">
					<span className="flex-1 text-[0.78rem] text-muted-foreground">
						Unsaved changes
					</span>
					<Button
						disabled={busy}
						onClick={() => {
							setGoals(data.goals as GoalDraft[]);
							setMilestones(data.milestones as MilestoneDraft[]);
							setEditing(null);
						}}
					>
						Discard
					</Button>
					<Button
						variant="primary"
						disabled={busy || gate.blocked}
						onClick={save}
					>
						Save
					</Button>
				</div>
			) : null}
			<div className="mt-3 flex min-w-0">
				<Id value={data.path} />
			</div>
		</>
	);
}
