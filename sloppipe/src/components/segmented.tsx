import { type KeyboardEvent, useState } from "react";
import { cn } from "#/lib/utils";
import { PixelIcon } from "./pixel-icons";

// Segmented control (one of a few choices, e.g. agent mode or a status) and
// a tag list editor (chips + an input; Enter or comma adds, Backspace on an
// empty input removes the last).

export interface SegmentOption<T extends string> {
	value: T;
	label: string;
	tip?: string;
}

export function Segmented<T extends string>({
	value,
	options,
	onChange,
	disabled,
	label,
}: {
	value: T;
	options: readonly SegmentOption<T>[];
	onChange: (value: T) => void;
	disabled?: boolean;
	/** Accessible name of the group. */
	label: string;
}) {
	return (
		<fieldset className="m-0 inline-flex h-7 min-w-0 shrink-0 overflow-hidden rounded-sm border bg-card p-0">
			<legend className="sr-only">{label}</legend>
			{options.map((option) => {
				const active = option.value === value;
				return (
					<button
						key={option.value}
						type="button"
						aria-pressed={active}
						disabled={disabled}
						data-tip={option.tip}
						onClick={() => onChange(option.value)}
						className={cn(
							"border-r px-1.5 font-mono text-[0.72rem] uppercase tracking-wide last:border-r-0 sm:px-2.5",
							active
								? "bg-primary text-primary-foreground"
								: "text-muted-foreground hover:bg-muted hover:text-foreground",
						)}
					>
						{option.label}
					</button>
				);
			})}
		</fieldset>
	);
}

export function Tag({
	children,
	onRemove,
}: {
	children: string;
	onRemove?: () => void;
}) {
	return (
		<span className="inline-flex h-5 items-center gap-0.5 rounded-sm bg-muted px-1.5 font-mono text-[0.68rem] text-muted-foreground">
			{children}
			{onRemove ? (
				<button
					type="button"
					aria-label={`Remove ${children}`}
					className="-mr-1 inline-flex size-4 items-center justify-center hover:text-foreground"
					onClick={onRemove}
				>
					<PixelIcon name="cross" size={10} />
				</button>
			) : null}
		</span>
	);
}

export function TagInput({
	value,
	onChange,
	placeholder = "tag",
	disabled,
	label = "Tags",
}: {
	value: readonly string[];
	onChange: (value: string[]) => void;
	placeholder?: string;
	disabled?: boolean;
	label?: string;
}) {
	const [draft, setDraft] = useState("");
	const add = (raw: string) => {
		const tag = raw.trim();
		if (tag && !value.includes(tag)) onChange([...value, tag]);
		setDraft("");
	};
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === "Enter" || event.key === ",") {
			event.preventDefault();
			add(draft);
		} else if (event.key === "Backspace" && !draft && value.length)
			onChange(value.slice(0, -1));
	};
	return (
		<div className="flex min-h-8 w-full min-w-0 flex-wrap items-center gap-1 rounded-sm border bg-background px-1.5 py-1 focus-within:border-ring">
			{value.map((tag) => (
				<Tag
					key={tag}
					onRemove={
						disabled
							? undefined
							: () => onChange(value.filter((t) => t !== tag))
					}
				>
					{tag}
				</Tag>
			))}
			<input
				aria-label={label}
				value={draft}
				disabled={disabled}
				placeholder={value.length ? "" : placeholder}
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={onKeyDown}
				onBlur={() => draft && add(draft)}
				className="h-5 min-w-16 flex-1 bg-transparent text-[0.8rem] outline-none"
			/>
		</div>
	);
}
