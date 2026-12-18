import { useEffect, useState } from "react";
import { getKitChoices } from "#/functions/studio";
import { cn } from "#/lib/utils";
import type { KitChoice } from "#/server/studio/choices";
import { KitBadge } from "../ui";

// Kit, target and recipe for a start request ("Make it a game", "Start
// building"). Phone first: a two-column grid of kits plus "Decide later",
// then the chosen kit's one-line description, targets (only when it has more
// than one) and recipes. `null` means decide later.

export interface StartPick {
	kit: string;
	/** null: the kit's default target. */
	target: string | null;
	recipe: string | null;
}

/** The kit list, fetched once when a picker opens (the overview passes it in). */
export function useKitChoices(given?: KitChoice[]): KitChoice[] | null {
	const [choices, setChoices] = useState<KitChoice[] | null>(given ?? null);
	useEffect(() => {
		if (given) return;
		let live = true;
		getKitChoices()
			.then((list) => {
				if (live) setChoices(list);
			})
			.catch(() => {
				if (live) setChoices([]);
			});
		return () => {
			live = false;
		};
	}, [given]);
	return given ?? choices;
}

/** First pick for a kit: its default recipe, the default target. */
export function pickFor(choice: KitChoice): StartPick {
	return { kit: choice.kit, target: null, recipe: choice.defaultRecipe };
}

/** `phaser · platformer` (target only when the owner picked one). */
export function pickLabel(pick: {
	kit: string;
	target: string | null;
	recipe: string | null;
}): string {
	return [pick.kit, pick.target, pick.recipe].filter(Boolean).join(" · ");
}

function Chip({
	active,
	onClick,
	tip,
	children,
	className,
	testId,
}: {
	active: boolean;
	onClick: () => void;
	tip?: string | undefined;
	children: React.ReactNode;
	className?: string;
	testId?: string;
}) {
	return (
		<button
			type="button"
			aria-pressed={active}
			data-tip={tip}
			data-testid={testId}
			onClick={onClick}
			className={cn(
				"flex h-8 min-w-0 items-center gap-1.5 rounded-sm border px-1.5 text-left text-[0.74rem]",
				active
					? "border-primary bg-accent ring-1 ring-primary"
					: "bg-card hover:bg-muted",
				className,
			)}
		>
			{children}
		</button>
	);
}

function Row({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
			<span className="shrink-0 pt-1 text-[0.75rem] text-muted-foreground sm:w-16">
				{label}
			</span>
			<fieldset className="m-0 flex min-w-0 flex-1 flex-wrap gap-1 border-0 p-0">
				<legend className="sr-only">{label}</legend>
				{children}
			</fieldset>
		</div>
	);
}

export function KitPicker({
	choices,
	value,
	onChange,
	allowLater = true,
}: {
	choices: KitChoice[] | null;
	value: StartPick | null;
	onChange: (value: StartPick | null) => void;
	allowLater?: boolean;
}) {
	if (choices === null)
		return (
			<p className="h-8 text-[0.75rem] text-muted-foreground">Loading kits</p>
		);
	const kit = value ? choices.find((c) => c.kit === value.kit) : undefined;
	return (
		<div className="flex flex-col gap-2" data-testid="kit-picker">
			<fieldset className="m-0 grid grid-cols-2 gap-1 border-0 p-0 sm:grid-cols-3">
				<legend className="sr-only">Kit</legend>
				{allowLater ? (
					<Chip
						active={value === null}
						onClick={() => onChange(null)}
						tip="Promote now, pick the kit later"
						testId="kit-later"
					>
						<span className="font-mono text-[0.66rem] uppercase tracking-wide text-muted-foreground">
							Decide later
						</span>
					</Chip>
				) : null}
				{choices.map((choice) => (
					<Chip
						key={choice.kit}
						active={value?.kit === choice.kit}
						onClick={() => onChange(pickFor(choice))}
						tip={choice.title}
						testId={`kit-${choice.kit}`}
					>
						<KitBadge kit={choice.kit} />
						<span className="min-w-0 truncate font-mono text-[0.62rem] text-muted-foreground">
							{choice.targets.map((t) => t.id).join(" ")}
						</span>
					</Chip>
				))}
			</fieldset>
			{kit && value ? (
				<>
					<p
						className="text-[0.78rem] leading-snug"
						data-testid="kit-description"
					>
						{kit.title}
					</p>
					{kit.targets.length > 1 ? (
						<Row label="Target">
							<Chip
								active={value.target === null}
								onClick={() => onChange({ ...value, target: null })}
								tip={`The kit's default (${kit.defaultTarget ?? "first"})`}
							>
								<span className="font-mono text-[0.68rem] uppercase">
									default
								</span>
							</Chip>
							{kit.targets.map((t) => (
								<Chip
									key={t.id}
									active={value.target === t.id}
									onClick={() => onChange({ ...value, target: t.id })}
									tip={t.title ?? undefined}
								>
									<span className="font-mono text-[0.68rem]">{t.id}</span>
								</Chip>
							))}
						</Row>
					) : null}
					{kit.recipes.length ? (
						<Row label="Recipe">
							{kit.recipes.map((r) => (
								<Chip
									key={r.id}
									active={value.recipe === r.id}
									onClick={() => onChange({ ...value, recipe: r.id })}
									tip={r.title ?? undefined}
									testId={`recipe-${r.id}`}
								>
									<span className="font-mono text-[0.68rem]">{r.id}</span>
								</Chip>
							))}
						</Row>
					) : null}
				</>
			) : null}
		</div>
	);
}
