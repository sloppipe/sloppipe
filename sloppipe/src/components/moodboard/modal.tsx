import { type ReactNode, useEffect, useRef } from "react";
import { PixelIcon } from "#/components/pixel-icons";
import { cn } from "#/lib/utils";

// A native <dialog> sheet: full screen on a phone, a centred panel on wide
// screens (focus trap, Esc and the backdrop come with the element). Children
// mount only while open, so viewers load on demand.

export function Modal({
	open,
	onClose,
	title,
	actions,
	children,
	size = "wide",
}: {
	open: boolean;
	onClose: () => void;
	title: ReactNode;
	actions?: ReactNode;
	children: ReactNode;
	size?: "narrow" | "wide";
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			dialog.focus();
		}
		if (!open && dialog.open) dialog.close();
	}, [open]);
	return (
		<dialog
			ref={ref}
			tabIndex={-1}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
			className={cn(
				"m-0 max-h-dvh w-screen max-w-none overflow-hidden border-0 bg-card p-0 text-foreground outline-none backdrop:bg-black/50",
				size === "wide" ? "h-dvh" : "h-fit",
				"sm:m-auto sm:h-fit sm:max-h-[92dvh] sm:rounded-md sm:border-[1.5px] sm:border-border-strong sm:shadow-[3px_3px_0_var(--shadow-hard)]",
				size === "wide"
					? "sm:w-[min(68rem,calc(100vw-2rem))]"
					: "sm:w-[min(32rem,calc(100vw-2rem))]",
			)}
		>
			{open ? (
				<div
					className={cn(
						"flex max-h-dvh flex-col sm:h-auto sm:max-h-[92dvh]",
						size === "wide" && "h-dvh",
					)}
				>
					<header className="flex min-h-10 shrink-0 items-center gap-2 border-b px-3">
						<h2 className="min-w-0 flex-1 truncate text-[0.9rem] font-semibold">
							{title}
						</h2>
						{actions}
						<button
							type="button"
							aria-label="Close"
							data-tip="Close"
							data-tip-side="left"
							onClick={onClose}
							className="inline-flex size-8 items-center justify-center rounded-sm hover:bg-muted"
						>
							<PixelIcon name="cross" size={14} />
						</button>
					</header>
					<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
				</div>
			) : null}
		</dialog>
	);
}
