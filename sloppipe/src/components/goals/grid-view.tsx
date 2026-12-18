import { useState } from "react";
import { Select } from "#/components/form";
import { useRangeSelect } from "#/components/game-settings/range-select";
import { Button } from "#/components/ui";
import { cn } from "#/lib/utils";
import {
	GOAL_STATUS,
	type GoalDraft,
	ITEM_ID,
	MILESTONE_STATUS,
	type MilestoneDraft,
	splitList,
	today,
} from "./model";

// Desktop bulk edit: every milestone and goal as a grid row. Shift-click
// selects ranges; bulk status and delete apply to the selection.

const cell =
	"h-7 w-full min-w-0 rounded-sm border border-transparent bg-transparent px-1 text-[0.8rem] outline-none hover:border-border focus:border-ring focus:bg-background";

function ListCell({
	value,
	onCommit,
	check,
	label,
}: {
	value: readonly string[];
	onCommit: (list: string[]) => void;
	check?: (item: string) => boolean;
	label: string;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const text = draft ?? value.join(", ");
	const bad =
		draft !== null && check && splitList(draft).some((x) => !check(x));
	return (
		<input
			aria-label={label}
			className={cn(cell, "font-mono text-[0.72rem]", bad && "border-bad")}
			value={text}
			onChange={(event) => setDraft(event.target.value)}
			onBlur={() => {
				if (draft === null) return;
				if (!bad) onCommit(splitList(draft));
				setDraft(null);
			}}
		/>
	);
}

export function GridView({
	goals,
	milestones,
	readOnly,
	setGoals,
	setMilestones,
	confirmDelete,
}: {
	goals: readonly GoalDraft[];
	milestones: readonly MilestoneDraft[];
	readOnly: boolean;
	setGoals: (next: GoalDraft[]) => void;
	setMilestones: (next: MilestoneDraft[]) => void;
	confirmDelete: (what: string) => Promise<boolean>;
}) {
	const mSel = useRangeSelect(milestones.map((m) => m.id));
	const gSel = useRangeSelect(goals.map((g) => g.id));
	const [mStatus, setMStatus] = useState<string>("done");
	const [gStatus, setGStatus] = useState<string>("met");
	const goalIds = new Set(goals.map((g) => g.id));
	const patchM = (id: string, patch: Partial<MilestoneDraft>) =>
		setMilestones(
			milestones.map((m) => (m.id === id ? { ...m, ...patch } : m)),
		);
	const patchG = (id: string, patch: Partial<GoalDraft>) =>
		setGoals(goals.map((g) => (g.id === id ? { ...g, ...patch } : g)));

	return (
		<div className="flex flex-col gap-4">
			<section className="overflow-x-auto rounded-md border bg-card">
				<BulkBar
					title="Milestones"
					count={mSel.count}
					readOnly={readOnly}
					statuses={MILESTONE_STATUS}
					status={mStatus}
					setStatus={setMStatus}
					onApply={() =>
						setMilestones(
							milestones.map((m) =>
								mSel.has(m.id)
									? {
											...m,
											status: mStatus,
											done:
												mStatus === "done"
													? (m.done ?? today())
													: m.status === "done"
														? null
														: (m.done ?? null),
										}
									: m,
							),
						)
					}
					onDelete={async () => {
						if (await confirmDelete(`${mSel.count} milestone(s)`)) {
							setMilestones(milestones.filter((m) => !mSel.has(m.id)));
							mSel.clear();
						}
					}}
				/>
				<table className="w-full min-w-[56rem] text-left">
					<thead className="border-b font-mono text-[0.62rem] uppercase text-muted-foreground">
						<tr>
							<th className="w-8 px-2 py-1">
								<input
									type="checkbox"
									aria-label="Select all milestones"
									checked={mSel.all}
									disabled={readOnly}
									onChange={(event) => mSel.setAll(event.target.checked)}
								/>
							</th>
							<th className="px-1">id</th>
							<th className="px-1">title</th>
							<th className="w-24 px-1">status</th>
							<th className="w-36 px-1">goals</th>
							<th className="w-36 px-1">items</th>
							<th className="w-32 px-1">target</th>
							<th className="w-32 px-1">done</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{milestones.map((m) => (
							<tr key={m.id} className={cn(mSel.has(m.id) && "bg-accent/40")}>
								<td className="px-2">
									<input
										type="checkbox"
										aria-label={`Select ${m.title}`}
										checked={mSel.has(m.id)}
										disabled={readOnly}
										onChange={() => {}}
										onClick={(event) => mSel.toggle(m.id, event.shiftKey)}
									/>
								</td>
								<td className="px-1 font-mono text-[0.68rem] text-muted-foreground">
									{m.id}
								</td>
								<td className="px-1">
									<input
										aria-label="Title"
										className={cell}
										value={m.title}
										readOnly={readOnly}
										onChange={(event) =>
											patchM(m.id, { title: event.target.value })
										}
									/>
								</td>
								<td className="px-1">
									<select
										aria-label="Status"
										className={cell}
										value={m.status}
										disabled={readOnly}
										onChange={(event) => {
											const status = event.target.value;
											patchM(m.id, {
												status,
												done:
													status === "done"
														? (m.done ?? today())
														: (m.done ?? null),
											});
										}}
									>
										{MILESTONE_STATUS.map((s) => (
											<option key={s} value={s}>
												{s}
											</option>
										))}
									</select>
								</td>
								<td className="px-1">
									<ListCell
										label="Goals"
										value={m.goals ?? []}
										check={(id) => goalIds.has(id)}
										onCommit={(list) => patchM(m.id, { goals: list })}
									/>
								</td>
								<td className="px-1">
									<ListCell
										label="Items"
										value={m.items ?? []}
										check={(id) => ITEM_ID.test(id)}
										onCommit={(list) => patchM(m.id, { items: list })}
									/>
								</td>
								<td className="px-1">
									<input
										type="date"
										aria-label="Target"
										className={cell}
										value={m.due ?? ""}
										readOnly={readOnly}
										onChange={(event) =>
											patchM(m.id, { due: event.target.value || null })
										}
									/>
								</td>
								<td className="px-1">
									<input
										type="date"
										aria-label="Done"
										className={cell}
										value={m.done ?? ""}
										readOnly={readOnly}
										onChange={(event) =>
											patchM(m.id, { done: event.target.value || null })
										}
									/>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</section>
			<section className="overflow-x-auto rounded-md border bg-card">
				<BulkBar
					title="Goals"
					count={gSel.count}
					readOnly={readOnly}
					statuses={GOAL_STATUS}
					status={gStatus}
					setStatus={setGStatus}
					onApply={() =>
						setGoals(
							goals.map((g) =>
								gSel.has(g.id) ? { ...g, status: gStatus } : g,
							),
						)
					}
					onDelete={async () => {
						if (await confirmDelete(`${gSel.count} goal(s)`)) {
							const gone = gSel.selected;
							setGoals(goals.filter((g) => !gone.has(g.id)));
							setMilestones(
								milestones.map((m) =>
									m.goals?.some((id) => gone.has(id))
										? { ...m, goals: m.goals.filter((id) => !gone.has(id)) }
										: m,
								),
							);
							gSel.clear();
						}
					}}
				/>
				<table className="w-full min-w-[40rem] text-left">
					<thead className="border-b font-mono text-[0.62rem] uppercase text-muted-foreground">
						<tr>
							<th className="w-8 px-2 py-1">
								<input
									type="checkbox"
									aria-label="Select all goals"
									checked={gSel.all}
									disabled={readOnly}
									onChange={(event) => gSel.setAll(event.target.checked)}
								/>
							</th>
							<th className="px-1">id</th>
							<th className="px-1">title</th>
							<th className="w-24 px-1">status</th>
							<th className="px-1">detail</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{goals.map((g) => (
							<tr key={g.id} className={cn(gSel.has(g.id) && "bg-accent/40")}>
								<td className="px-2">
									<input
										type="checkbox"
										aria-label={`Select ${g.title}`}
										checked={gSel.has(g.id)}
										disabled={readOnly}
										onChange={() => {}}
										onClick={(event) => gSel.toggle(g.id, event.shiftKey)}
									/>
								</td>
								<td className="px-1 font-mono text-[0.68rem] text-muted-foreground">
									{g.id}
								</td>
								<td className="px-1">
									<input
										aria-label="Title"
										className={cell}
										value={g.title}
										readOnly={readOnly}
										onChange={(event) =>
											patchG(g.id, { title: event.target.value })
										}
									/>
								</td>
								<td className="px-1">
									<select
										aria-label="Status"
										className={cell}
										value={g.status}
										disabled={readOnly}
										onChange={(event) =>
											patchG(g.id, { status: event.target.value })
										}
									>
										{GOAL_STATUS.map((s) => (
											<option key={s} value={s}>
												{s}
											</option>
										))}
									</select>
								</td>
								<td className="px-1">
									<input
										aria-label="Detail"
										className={cell}
										value={g.detail ?? ""}
										readOnly={readOnly}
										onChange={(event) =>
											patchG(g.id, { detail: event.target.value })
										}
									/>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</section>
		</div>
	);
}

function BulkBar({
	title,
	count,
	readOnly,
	statuses,
	status,
	setStatus,
	onApply,
	onDelete,
}: {
	title: string;
	count: number;
	readOnly: boolean;
	statuses: readonly string[];
	status: string;
	setStatus: (value: string) => void;
	onApply: () => void;
	onDelete: () => void;
}) {
	return (
		<div className="flex min-h-9 items-center gap-2 border-b px-2 py-1">
			<h2 className="text-[0.78rem] font-semibold uppercase tracking-wider text-muted-foreground">
				{title}
			</h2>
			{count && !readOnly ? (
				<>
					<span className="ml-auto font-mono text-[0.68rem] text-muted-foreground">
						{count} selected
					</span>
					<Select
						aria-label="Status for the selection"
						className="h-7 w-28"
						value={status}
						options={statuses.map((s) => ({ value: s, label: s }))}
						onChange={(event) => setStatus(event.target.value)}
					/>
					<Button onClick={onApply}>Set status</Button>
					<Button onClick={onDelete}>Delete</Button>
				</>
			) : null}
		</div>
	);
}
