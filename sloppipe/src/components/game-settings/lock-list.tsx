import { PixelIcon } from "#/components/pixel-icons";
import { Button, Tip } from "#/components/ui";
import { cn } from "#/lib/utils";
import { DiffLink } from "./owner-diff";
import { useRangeSelect } from "./range-select";

// Every lockable document (pages, goals, mood board) with a lock toggle per
// row, row selection with shift-click ranges, and bulk lock/unlock.

export interface LockRow {
	id: string;
	title: string;
	exists: boolean;
	change: "same" | "changed" | "added" | "deleted";
}

const CHANGE_TIP: Record<LockRow["change"], string> = {
	same: "Same as your version",
	changed: "Differs from your last saved version",
	added: "Not in your saved version (added since)",
	deleted: "Deleted since your last save",
};

export function LockList({
	slug,
	rows,
	locks,
	savedLocks,
	disabled,
	onChange,
}: {
	slug: string;
	rows: readonly LockRow[];
	locks: readonly string[];
	savedLocks: readonly string[];
	disabled?: boolean;
	onChange: (locks: string[]) => void;
}) {
	const ids = rows.map((row) => row.id);
	const sel = useRangeSelect(ids);
	const locked = new Set(locks);
	const set = (targets: Iterable<string>, on: boolean) => {
		const next = new Set(locks);
		for (const id of targets)
			if (on) next.add(id);
			else next.delete(id);
		// Keep the order rows are shown in (stable settings.json diffs).
		onChange([
			...ids.filter((id) => next.has(id)),
			...[...next].filter((id) => !ids.includes(id)),
		]);
	};
	return (
		<div>
			<div className="flex min-h-7 flex-wrap items-center gap-2 border-b pb-1.5">
				<label className="inline-flex items-center gap-1.5 text-[0.72rem] text-muted-foreground">
					<input
						type="checkbox"
						aria-label="Select all"
						checked={sel.all}
						disabled={disabled}
						onChange={(event) => sel.setAll(event.target.checked)}
					/>
					{sel.count ? `${sel.count} selected` : "All"}
				</label>
				<div className="ml-auto flex gap-1.5">
					<Button
						disabled={disabled || sel.count === 0}
						onClick={() => set(sel.selected, true)}
						tip="Lock the selected documents"
					>
						<PixelIcon name="lock" size={12} />
						Lock
					</Button>
					<Button
						disabled={disabled || sel.count === 0}
						onClick={() => set(sel.selected, false)}
						tip="Unlock the selected documents"
					>
						Unlock
					</Button>
				</div>
			</div>
			<ul className="divide-y">
				{rows.map((row) => {
					const on = locked.has(row.id);
					const pending = on !== savedLocks.includes(row.id);
					return (
						<li
							key={row.id}
							className={cn(
								"flex min-h-9 items-center gap-2 py-1",
								sel.has(row.id) && "bg-accent/40",
							)}
						>
							<input
								type="checkbox"
								aria-label={`Select ${row.title}`}
								checked={sel.has(row.id)}
								disabled={disabled}
								onChange={() => {}}
								onClick={(event) => sel.toggle(row.id, event.shiftKey)}
							/>
							<div className="min-w-0 flex-1">
								<div
									className={cn(
										"truncate text-[0.85rem]",
										!row.exists && "text-muted-foreground line-through",
									)}
								>
									{row.title}
								</div>
								<div className="font-mono text-[0.64rem] text-muted-foreground">
									{row.id}
									{!row.exists ? " · not on disk" : ""}
								</div>
							</div>
							{row.change !== "same" ? (
								<span className="flex items-center gap-1.5">
									<Tip tip={CHANGE_TIP[row.change]}>
										<span className="font-mono text-[0.62rem] uppercase text-amber">
											{row.change}
										</span>
									</Tip>
									<DiffLink slug={slug} docId={row.id} />
								</span>
							) : null}
							<button
								type="button"
								disabled={disabled}
								aria-pressed={on}
								aria-label={`${on ? "Unlock" : "Lock"} ${row.title}`}
								data-tip={
									on
										? "Locked: agents may not change it (click to unlock)"
										: "Unlocked (click to lock)"
								}
								data-tip-side="left"
								onClick={() => set([row.id], !on)}
								className={cn(
									"inline-flex size-8 items-center justify-center rounded-sm border",
									on
										? "border-border-strong bg-primary text-primary-foreground"
										: "text-muted-foreground hover:bg-muted",
									pending && "ring-2 ring-amber",
								)}
							>
								<PixelIcon name="lock" size={14} />
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
