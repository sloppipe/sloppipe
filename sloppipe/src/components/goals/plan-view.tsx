import { useState } from "react";
import { Field, inputClass, Select, TextInput } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { TagInput } from "#/components/segmented";
import { Button, CopyButton, Id, Tip } from "#/components/ui";
import { cn } from "#/lib/utils";
import { AcceptPanel, type MilestoneProof, ProofChips } from "./acceptance";
import {
	evidencePaths,
	GATES,
	GOAL_STATUS,
	type GoalDraft,
	MILESTONE_STATUS,
	type MilestoneDraft,
	rollup,
	STATUS_CLASS,
	today,
	withPaths,
} from "./model";

// Goals with their milestones underneath (a milestone linked to two goals
// shows under both), plus unlinked milestones. Phone first: one column, the
// row expands into its form.

export interface EvidenceLink {
	path: string;
	exists: boolean;
	href: string | null;
	kind: string;
}

export interface PlanActions {
	updateGoal: (id: string, patch: Partial<GoalDraft>) => void;
	moveGoal: (id: string, delta: -1 | 1) => void;
	deleteGoal: (id: string) => void;
	addMilestone: (goalId: string | null) => void;
	updateMilestone: (id: string, patch: Partial<MilestoneDraft>) => void;
	moveMilestone: (id: string, delta: -1 | 1, within: string | null) => void;
	deleteMilestone: (id: string) => void;
}

export interface ProofContext {
	slug: string;
	proofs: Record<string, MilestoneProof>;
	/** Unsaved edits: acceptance actions wait for Save or Discard. */
	dirty: boolean;
	/** The review gate blocks owner writes. */
	blocked: boolean;
}

export function PlanView({
	goals,
	milestones,
	evidence,
	readOnly,
	actions,
	editing,
	setEditing,
	proof,
}: {
	goals: readonly GoalDraft[];
	milestones: readonly MilestoneDraft[];
	evidence: Record<string, EvidenceLink>;
	readOnly: boolean;
	actions: PlanActions;
	editing: string | null;
	setEditing: (key: string | null) => void;
	proof: ProofContext;
}) {
	const unlinked = rollup(null, milestones);
	return (
		<div className="flex flex-col gap-3">
			{goals.map((goal, index) => {
				const roll = rollup(goal.id, milestones);
				const key = `g:${goal.id}`;
				return (
					<section
						key={goal.id}
						className="rounded-md border bg-card"
						data-testid={`goal-${goal.id}`}
					>
						<header className="flex items-center gap-2 border-b px-3 py-1.5">
							<PixelIcon name="goal" size={14} className="text-primary" />
							<span
								title={goal.title}
								className={cn(
									"line-clamp-2 min-w-0 flex-1 font-medium leading-snug",
									goal.status === "dropped" && "text-muted-foreground",
								)}
							>
								{goal.title}
							</span>
							<span
								className={cn(
									"font-mono text-[0.62rem] uppercase",
									STATUS_CLASS[goal.status],
								)}
							>
								{goal.status}
							</span>
							<Tip tip="Milestones done / total (dropped ones not counted)">
								<span className="rounded-sm bg-muted px-1 font-mono text-[0.66rem]">
									{roll.done}/{roll.total}
								</span>
							</Tip>
							{readOnly ? null : (
								<RowTools
									first={index === 0}
									last={index === goals.length - 1}
									onUp={() => actions.moveGoal(goal.id, -1)}
									onDown={() => actions.moveGoal(goal.id, 1)}
									onEdit={() => setEditing(editing === key ? null : key)}
									editing={editing === key}
									onDelete={() => actions.deleteGoal(goal.id)}
									what="goal"
								/>
							)}
						</header>
						{editing === key && !readOnly ? (
							<GoalForm
								goal={goal}
								onChange={(patch) => actions.updateGoal(goal.id, patch)}
								onClose={() => setEditing(null)}
							/>
						) : goal.detail ? (
							<p className="border-b px-3 py-1 text-[0.78rem] text-muted-foreground">
								{goal.detail}
							</p>
						) : null}
						<MilestoneList
							list={roll.linked}
							group={goal.id}
							evidence={evidence}
							goals={goals}
							readOnly={readOnly}
							actions={actions}
							editing={editing}
							setEditing={setEditing}
							proof={proof}
						/>
					</section>
				);
			})}
			{unlinked.linked.length || !goals.length ? (
				<section className="rounded-md border border-dashed bg-card">
					<header className="flex items-center gap-2 border-b px-3 py-1.5">
						<span className="flex-1 text-[0.78rem] font-semibold uppercase tracking-wider text-muted-foreground">
							Milestones without a goal
						</span>
						<span className="rounded-sm bg-muted px-1 font-mono text-[0.66rem]">
							{unlinked.done}/{unlinked.total}
						</span>
					</header>
					<MilestoneList
						list={unlinked.linked}
						group={null}
						evidence={evidence}
						goals={goals}
						readOnly={readOnly}
						actions={actions}
						editing={editing}
						setEditing={setEditing}
						proof={proof}
					/>
				</section>
			) : null}
		</div>
	);
}

function RowTools({
	first,
	last,
	onUp,
	onDown,
	onEdit,
	editing,
	onDelete,
	what,
}: {
	first: boolean;
	last: boolean;
	onUp: () => void;
	onDown: () => void;
	onEdit: () => void;
	editing: boolean;
	onDelete: () => void;
	what: string;
}) {
	const tool =
		"inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30";
	return (
		<span className="flex shrink-0 items-center">
			<button
				type="button"
				className={tool}
				disabled={first}
				onClick={onUp}
				aria-label={`Move ${what} up`}
				data-tip="Move up"
			>
				<span className="font-mono text-[0.75rem]">▲</span>
			</button>
			<button
				type="button"
				className={tool}
				disabled={last}
				onClick={onDown}
				aria-label={`Move ${what} down`}
				data-tip="Move down"
			>
				<span className="font-mono text-[0.75rem]">▼</span>
			</button>
			<button
				type="button"
				className={cn(tool, editing && "bg-muted text-foreground")}
				onClick={onEdit}
				aria-label={`Edit ${what}`}
				data-tip="Edit"
			>
				<PixelIcon name="edit" size={12} />
			</button>
			<button
				type="button"
				className={cn(tool, "hover:text-bad")}
				onClick={onDelete}
				aria-label={`Delete ${what}`}
				data-tip="Delete"
				data-tip-side="left"
			>
				<PixelIcon name="trash" size={12} />
			</button>
		</span>
	);
}

function MilestoneList({
	list,
	group,
	evidence,
	goals,
	readOnly,
	actions,
	editing,
	setEditing,
	proof,
}: {
	list: readonly MilestoneDraft[];
	group: string | null;
	evidence: Record<string, EvidenceLink>;
	goals: readonly GoalDraft[];
	readOnly: boolean;
	actions: PlanActions;
	editing: string | null;
	setEditing: (key: string | null) => void;
	proof: ProofContext;
}) {
	const [open, setOpen] = useState<string | null>(null);
	return (
		<ul className="divide-y">
			{list.map((m, index) => {
				const key = `m:${group ?? "-"}:${m.id}`;
				const done = m.status === "done";
				return (
					<li key={m.id} className="px-3 py-1.5">
						<div className="flex items-start gap-2">
							<input
								type="checkbox"
								className="mt-1"
								checked={done}
								disabled={readOnly || m.status === "dropped"}
								aria-label={`${done ? "Reopen" : "Complete"} ${m.title}`}
								data-tip={done ? "Done (click to reopen)" : "Mark done"}
								onChange={() =>
									actions.updateMilestone(
										m.id,
										done
											? { status: "active", done: null }
											: { status: "done", done: today() },
									)
								}
							/>
							<div className="min-w-0 flex-1">
								<div className="flex flex-wrap items-center gap-x-2">
									<span
										className={cn(
											"min-w-0 text-[0.85rem]",
											done && "text-muted-foreground",
											m.status === "dropped" &&
												"text-muted-foreground line-through",
										)}
									>
										{m.title}
									</span>
									<span
										className={cn(
											"font-mono text-[0.6rem] uppercase",
											STATUS_CLASS[m.status],
										)}
									>
										{m.status}
									</span>
									{m.due ? (
										<Tip tip="Target date">
											<span className="font-mono text-[0.64rem] text-muted-foreground">
												→ {m.due}
											</span>
										</Tip>
									) : null}
									{m.done ? (
										<Tip tip="Done on">
											<span className="font-mono text-[0.64rem] text-ok">
												✓ {m.done}
											</span>
										</Tip>
									) : null}
								</div>
								{proof.proofs[m.id] &&
								(proof.proofs[m.id]?.gate ||
									proof.proofs[m.id]?.status === "done" ||
									proof.proofs[m.id]?.evidence.state !== "none") ? (
									<div className="mt-0.5 flex flex-wrap items-center gap-1">
										<ProofChips proof={proof.proofs[m.id] as MilestoneProof} />
										{proof.proofs[m.id]?.status === "done" ||
										proof.proofs[m.id]?.evidence.results.length ? (
											<button
												type="button"
												className="inline-flex h-5 items-center rounded-sm px-1 font-mono text-[0.6rem] text-primary hover:bg-muted"
												aria-expanded={open === `${group}:${m.id}`}
												onClick={() =>
													setOpen(
														open === `${group}:${m.id}`
															? null
															: `${group}:${m.id}`,
													)
												}
												data-testid={`proof-toggle-${m.id}`}
											>
												{proof.proofs[m.id]?.status === "done" &&
												proof.proofs[m.id]?.acceptance !== "accepted"
													? "review"
													: "proof"}
											</button>
										) : null}
									</div>
								) : null}
								{m.items?.length || m.evidence?.length ? (
									<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
										{m.items?.map((item) => (
											<Tip key={item} tip="Tracker item">
												<span className="inline-flex items-center">
													<code className="font-mono text-[0.68rem] text-muted-foreground">
														{item}
													</code>
													<CopyButton value={item} label="Copy item id" />
												</span>
											</Tip>
										))}
										{m.evidence?.map((entry) => {
											const path =
												typeof entry === "string"
													? entry
													: String(entry.path ?? "");
											return (
												<Evidence
													key={path}
													link={evidence[path]}
													path={path}
													result={typeof entry !== "string"}
												/>
											);
										})}
									</div>
								) : null}
							</div>
							{readOnly ? null : (
								<RowTools
									first={index === 0}
									last={index === list.length - 1}
									onUp={() => actions.moveMilestone(m.id, -1, group)}
									onDown={() => actions.moveMilestone(m.id, 1, group)}
									onEdit={() => setEditing(editing === key ? null : key)}
									editing={editing === key}
									onDelete={() => actions.deleteMilestone(m.id)}
									what="milestone"
								/>
							)}
						</div>
						{open === `${group}:${m.id}` && proof.proofs[m.id] ? (
							<AcceptPanel
								slug={proof.slug}
								proof={proof.proofs[m.id] as MilestoneProof}
								links={evidence}
								disabled={proof.dirty || proof.blocked}
							/>
						) : null}
						{editing === key && !readOnly ? (
							<MilestoneForm
								milestone={m}
								goals={goals}
								onChange={(patch) => actions.updateMilestone(m.id, patch)}
								onClose={() => setEditing(null)}
							/>
						) : null}
					</li>
				);
			})}
			{readOnly ? null : (
				<li className="px-3 py-1">
					<button
						type="button"
						className="inline-flex h-7 items-center gap-1 text-[0.75rem] text-muted-foreground hover:text-primary"
						onClick={() => actions.addMilestone(group)}
					>
						<PixelIcon name="plus" size={10} />
						Milestone
					</button>
				</li>
			)}
		</ul>
	);
}

function Evidence({
	link,
	path,
	result,
}: {
	link: EvidenceLink | undefined;
	path: string;
	/** A recorded kit result (its state shows in the proof chips). */
	result?: boolean;
}) {
	const name = result
		? `${path.split("/").slice(-2, -1).join("")} result`
		: path.split("/").slice(-3).join("/");
	if (link?.href)
		return (
			<a
				href={link.href}
				className="inline-flex items-center gap-1 font-mono text-[0.68rem] text-primary hover:underline"
				data-tip={`${link.kind === "build" ? "Studio build" : link.kind}: ${path}`}
			>
				<PixelIcon name={link.kind === "build" ? "studio" : "file"} size={10} />
				{name}
			</a>
		);
	return (
		<Tip
			tip={
				link && !link.exists
					? "Not on disk (test output is gitignored)"
					: "No page for this file"
			}
		>
			<span
				className={cn(
					"inline-flex items-center font-mono text-[0.68rem]",
					link && !link.exists ? "text-amber" : "text-muted-foreground",
				)}
			>
				{name}
				<CopyButton value={path} label="Copy path" />
			</span>
		</Tip>
	);
}

function GoalForm({
	goal,
	onChange,
	onClose,
}: {
	goal: GoalDraft;
	onChange: (patch: Partial<GoalDraft>) => void;
	onClose: () => void;
}) {
	return (
		<div className="flex flex-col gap-2 border-b bg-muted/40 px-3 py-2">
			<Field label="Title">
				<TextInput
					value={goal.title}
					maxLength={300}
					onChange={(event) => onChange({ title: event.target.value })}
				/>
			</Field>
			<Field label="Status">
				<Select
					value={goal.status}
					options={GOAL_STATUS.map((s) => ({ value: s, label: s }))}
					onChange={(event) => onChange({ status: event.target.value })}
				/>
			</Field>
			<Field label="Detail">
				<textarea
					className={cn(inputClass, "h-16 py-1")}
					value={goal.detail ?? ""}
					onChange={(event) => onChange({ detail: event.target.value })}
				/>
			</Field>
			<div className="flex items-center gap-2">
				<Id value={goal.id} />
				<span className="flex-1" />
				<Button onClick={onClose}>Close</Button>
			</div>
		</div>
	);
}

function MilestoneForm({
	milestone: m,
	goals,
	onChange,
	onClose,
}: {
	milestone: MilestoneDraft;
	goals: readonly GoalDraft[];
	onChange: (patch: Partial<MilestoneDraft>) => void;
	onClose: () => void;
}) {
	const [itemError, setItemError] = useState<string | null>(null);
	return (
		<div className="mt-1.5 flex flex-col gap-2 rounded-sm border bg-muted/40 p-2">
			<Field label="Title">
				<TextInput
					value={m.title}
					maxLength={300}
					onChange={(event) => onChange({ title: event.target.value })}
				/>
			</Field>
			<Field label="Status">
				<Select
					value={m.status}
					options={MILESTONE_STATUS.map((s) => ({ value: s, label: s }))}
					onChange={(event) => {
						const status = event.target.value;
						onChange({
							status,
							done: status === "done" ? (m.done ?? today()) : (m.done ?? null),
						});
					}}
				/>
			</Field>
			<Field label="Gate" tip="Optional: the gate this milestone counts toward">
				<Select
					value={m.gate ?? ""}
					aria-label="Gate"
					options={[
						{ value: "", label: "none" },
						...GATES.map((g) => ({ value: g, label: g })),
					]}
					onChange={(event) => onChange({ gate: event.target.value || null })}
				/>
			</Field>
			<Field label="Target" tip="Due date (optional)">
				<input
					type="date"
					className={inputClass}
					value={m.due ?? ""}
					onChange={(event) => onChange({ due: event.target.value || null })}
				/>
			</Field>
			<Field label="Done on">
				<input
					type="date"
					className={inputClass}
					value={m.done ?? ""}
					onChange={(event) => onChange({ done: event.target.value || null })}
				/>
			</Field>
			<Field label="Goals">
				<span className="flex flex-wrap gap-1">
					{goals.map((goal) => {
						const on = m.goals?.includes(goal.id) ?? false;
						return (
							<button
								key={goal.id}
								type="button"
								aria-pressed={on}
								onClick={() =>
									onChange({
										goals: on
											? (m.goals ?? []).filter((id) => id !== goal.id)
											: [...(m.goals ?? []), goal.id],
									})
								}
								className={cn(
									"h-6 rounded-sm border px-1.5 font-mono text-[0.68rem]",
									on
										? "border-border-strong bg-primary text-primary-foreground"
										: "text-muted-foreground hover:bg-muted",
								)}
							>
								{goal.id}
							</button>
						);
					})}
				</span>
			</Field>
			<Field label="Items" tip="Tracker item ids, e.g. game-7k2.6">
				<span className="flex w-full flex-col gap-0.5">
					<TagInput
						label="Tracker items"
						placeholder="game-7k2.6"
						value={m.items ?? []}
						onChange={(items) => {
							const bad = items.find(
								(item) => !/^[a-z][a-z0-9]*-[a-z0-9]+(\.[0-9]+)*$/.test(item),
							);
							setItemError(bad ? `Not an item id: ${bad}` : null);
							if (!bad) onChange({ items });
						}}
					/>
					{itemError ? (
						<span className="text-[0.7rem] text-bad">{itemError}</span>
					) : null}
				</span>
			</Field>
			<Field
				label="Evidence"
				tip="Repo paths: a capture or a doc. Kit results are recorded with ./gametime milestone --evidence"
			>
				<TagInput
					label="Evidence paths"
					placeholder="games/<slug>/QA.md"
					value={evidencePaths(m)}
					onChange={(paths) =>
						onChange({
							evidence: withPaths(
								m,
								paths.map((p) => p.replace(/^\/+/, "")),
							),
						})
					}
				/>
			</Field>
			<Field label="Detail">
				<textarea
					className={cn(inputClass, "h-16 py-1")}
					value={m.detail ?? ""}
					onChange={(event) => onChange({ detail: event.target.value })}
				/>
			</Field>
			<div className="flex items-center gap-2">
				<Id value={m.id} />
				<span className="flex-1" />
				<Button onClick={onClose}>Close</Button>
			</div>
		</div>
	);
}
