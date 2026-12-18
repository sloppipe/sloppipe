import type {
	InputHTMLAttributes,
	ReactNode,
	SelectHTMLAttributes,
} from "react";
import { cn } from "#/lib/utils";
import { Tip } from "./ui";

// Small form controls in the app's look: dense, one line per field on wide
// screens, stacked on phones. Use these rather than raw inputs.

export const inputClass =
	"h-8 w-full min-w-0 rounded-sm border bg-background px-2 text-[0.85rem] outline-none focus:border-ring disabled:opacity-60";

export function Field({
	label,
	tip,
	children,
	className,
}: {
	label: string;
	tip?: string;
	children: ReactNode;
	className?: string;
}) {
	return (
		// biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
		<label
			className={cn(
				"flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3",
				className,
			)}
		>
			<span className="shrink-0 text-[0.75rem] text-muted-foreground sm:w-28">
				{tip ? (
					<Tip tip={tip} side="bottom">
						<span className="underline decoration-dotted underline-offset-2">
							{label}
						</span>
					</Tip>
				) : (
					label
				)}
			</span>
			<span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
		</label>
	);
}

export function TextInput({
	className,
	...props
}: InputHTMLAttributes<HTMLInputElement>) {
	return <input {...props} className={cn(inputClass, className)} />;
}

export function Select({
	className,
	options,
	...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
	options: readonly { value: string; label: string }[];
}) {
	return (
		<select {...props} className={cn(inputClass, "pr-6", className)}>
			{options.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	);
}
