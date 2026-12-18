import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { inputClass } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { toastError, toastOk } from "#/components/toast";
import { Button } from "#/components/ui";
import { addFeedback, editFeedback } from "#/functions/feedback";
import { formatBytes, MAX_UPLOAD_BYTES, uploadFile } from "#/lib/upload-client";
import { cn } from "#/lib/utils";
import { Stars } from "./stars";

// The owner's fast "add feedback": rating, text, optional photos or
// screenshots. Phone first. With files the entry is written first (commit
// deferred), the files go through /api/upload, and one closing edit attaches
// them and requests the single commit.

export function QuickFeedback({
	slug,
	build,
	target,
	autoFocus,
}: {
	slug: string;
	build?: string | null;
	target?: string | null;
	autoFocus?: boolean;
}) {
	const router = useRouter();
	const [text, setText] = useState("");
	const [rating, setRating] = useState<number | null>(null);
	const [files, setFiles] = useState<File[]>([]);
	const [busy, setBusy] = useState(false);
	const picker = useRef<HTMLInputElement>(null);

	const stage = (list: FileList | null) => {
		const next: File[] = [];
		for (const file of Array.from(list ?? [])) {
			if (file.size > MAX_UPLOAD_BYTES)
				toastError(`${file.name} is over ${formatBytes(MAX_UPLOAD_BYTES)}`);
			else next.push(file);
		}
		setFiles((all) => [...all, ...next].slice(0, 8));
	};

	const save = async () => {
		if (!text.trim() || busy) return;
		setBusy(true);
		try {
			const created = await addFeedback({
				data: {
					slug,
					text,
					rating,
					build: build ?? null,
					target: target ?? null,
					...(files.length ? { deferCommit: true } : {}),
				},
			});
			if (!created.ok) {
				toastError(created.error);
				return;
			}
			if (files.length) {
				const attached: string[] = [];
				for (const file of files) {
					try {
						attached.push(
							(
								await uploadFile(
									{ kind: "feedback", slug, id: created.id },
									file,
								)
							).file,
						);
					} catch (error) {
						toastError(error, `${file.name} was not uploaded`);
					}
				}
				const closed = await editFeedback({
					data: {
						slug,
						id: created.id,
						capture: true,
						patch: attached.length ? { attachments: attached } : {},
					},
				});
				if (!closed.ok) toastError(closed.error);
			}
			setText("");
			setRating(null);
			setFiles([]);
			toastOk("Feedback saved");
			await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="flex flex-col gap-1.5" data-testid="quick-feedback">
			<textarea
				className={cn(inputClass, "h-20 py-1.5")}
				placeholder="What did you notice?"
				aria-label="Feedback"
				value={text}
				maxLength={20_000}
				// biome-ignore lint/a11y/noAutofocus: opened on purpose
				autoFocus={autoFocus}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
				}}
			/>
			<div className="flex flex-wrap items-center gap-1">
				<Stars value={rating} onChange={setRating} />
				<input
					ref={picker}
					type="file"
					accept="image/*"
					multiple
					hidden
					onChange={(event) => {
						stage(event.target.files);
						event.target.value = "";
					}}
				/>
				<button
					type="button"
					className="inline-flex size-8 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted"
					onClick={() => picker.current?.click()}
					aria-label="Add a photo or screenshot"
					data-tip="Add a photo or screenshot"
				>
					<PixelIcon name="camera" size={14} />
				</button>
				{files.map((file, n) => (
					<button
						// biome-ignore lint/suspicious/noArrayIndexKey: staged files have no id
						key={n}
						type="button"
						className="inline-flex h-6 max-w-32 items-center gap-1 truncate rounded-sm border px-1 font-mono text-[0.66rem]"
						data-tip="Remove"
						onClick={() => setFiles((all) => all.filter((_, i) => i !== n))}
					>
						{file.name}
						<PixelIcon name="cross" size={8} />
					</button>
				))}
				<span className="flex-1" />
				<Button
					variant="primary"
					disabled={busy || !text.trim()}
					onClick={save}
				>
					Save
				</Button>
			</div>
		</div>
	);
}
