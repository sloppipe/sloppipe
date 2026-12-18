import {
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { cn } from "#/lib/utils";
import { Button } from "./ui";

// Confirm dialog on the native <dialog> (focus trap, Esc, backdrop for free).
//   const [confirm, dialog] = useConfirm();
//   if (await confirm({ title: "Delete page?", action: "Delete", danger: true })) ...
//   return <>{dialog}...</>;

export interface ConfirmOptions {
	title: string;
	detail?: ReactNode;
	action?: string;
	cancel?: string;
	danger?: boolean;
}

export function ConfirmDialog({
	open,
	options,
	onClose,
}: {
	open: boolean;
	options: ConfirmOptions | null;
	onClose: (confirmed: boolean) => void;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) dialog.close();
	}, [open]);
	return (
		<dialog
			ref={ref}
			onCancel={(event) => {
				event.preventDefault();
				onClose(false);
			}}
			className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-md border-[1.5px] border-border-strong bg-card p-0 text-foreground shadow-[3px_3px_0_var(--shadow-hard)] backdrop:bg-black/40"
		>
			{options ? (
				<form
					method="dialog"
					className="flex flex-col gap-3 p-4"
					onSubmit={(event) => {
						event.preventDefault();
						onClose(true);
					}}
				>
					<h2 className="font-semibold">{options.title}</h2>
					{options.detail ? (
						<div className="text-[0.8rem] text-muted-foreground">
							{options.detail}
						</div>
					) : null}
					<div className="flex justify-end gap-2">
						<Button onClick={() => onClose(false)}>
							{options.cancel ?? "Cancel"}
						</Button>
						<button
							type="submit"
							// biome-ignore lint/a11y/noAutofocus: the dialog's main action takes focus
							autoFocus
							className={cn(
								"chunky inline-flex h-7 items-center rounded-sm px-2.5 text-[0.8rem] font-medium",
								options.danger
									? "bg-bad text-white"
									: "bg-primary text-primary-foreground",
							)}
						>
							{options.action ?? "OK"}
						</button>
					</div>
				</form>
			) : null}
		</dialog>
	);
}

export function useConfirm(): [
	(options: ConfirmOptions) => Promise<boolean>,
	ReactNode,
] {
	const [state, setState] = useState<{
		options: ConfirmOptions;
		resolve: (value: boolean) => void;
	} | null>(null);
	const confirm = useCallback(
		(options: ConfirmOptions) =>
			new Promise<boolean>((resolve) => setState({ options, resolve })),
		[],
	);
	const dialog = (
		<ConfirmDialog
			open={state !== null}
			options={state?.options ?? null}
			onClose={(confirmed) => {
				state?.resolve(confirmed);
				setState(null);
			}}
		/>
	);
	return [confirm, dialog];
}
