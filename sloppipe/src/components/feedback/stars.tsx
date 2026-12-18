import { cn } from "#/lib/utils";
import { PixelIcon } from "../pixel-icons";

// Rating 1 to 5: read-only stars, or buttons when onChange is given (tap the
// current value again to clear it).

export function Stars({
	value,
	onChange,
	size = 12,
}: {
	value: number | null;
	onChange?: (value: number | null) => void;
	size?: number;
}) {
	if (!onChange)
		return value ? (
			<span
				className="inline-flex items-center text-amber"
				title={`${value} of 5`}
				role="img"
				aria-label={`${value} of 5`}
			>
				{Array.from({ length: value }, (_, n) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: fixed list
					<PixelIcon key={n} name="star" size={size} />
				))}
			</span>
		) : null;
	return (
		<span className="inline-flex items-center">
			{[1, 2, 3, 4, 5].map((n) => (
				<button
					key={n}
					type="button"
					aria-pressed={value === n}
					aria-label={`${n} of 5`}
					onClick={() => onChange(value === n ? null : n)}
					className={cn(
						"inline-flex size-8 items-center justify-center rounded-sm hover:bg-muted",
						value !== null && n <= value
							? "text-amber"
							: "text-muted-foreground/50",
					)}
				>
					<PixelIcon name="star" size={size + 4} />
				</button>
			))}
		</span>
	);
}
