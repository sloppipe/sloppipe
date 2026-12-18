import { useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { FileDrop } from "#/components/file-drop";
import { PixelIcon } from "#/components/pixel-icons";
import { toastError, toastOutcome } from "#/components/toast";
import { Id, Section } from "#/components/ui";
import { getIdea, updateIdea } from "#/functions/inbox";
import { formatBytes } from "#/lib/upload-client";
import type { IdeaAttachment } from "#/server/inbox/shape";
import { fileUrl, KIND_LABEL } from "../moodboard/media";
import { ReferenceViewer } from "../moodboard/reference-viewer";
import { ViewerDialog } from "../moodboard/viewer-dialog";

// Attachments of one idea: add (FileDrop through /api/upload, then
// updateIdea records them), preview, remove. Every change reads the idea
// again first and writes with its sha256, one at a time, so two uploads in a
// row (or an agent attaching at the same moment) never lose each other.

export function Attachments({
	id,
	attachments,
}: {
	id: string;
	attachments: IdeaAttachment[];
}) {
	const router = useRouter();
	const queue = useRef<Promise<unknown>>(Promise.resolve());
	const [viewing, setViewing] = useState<IdeaAttachment | null>(null);
	const [confirm, dialog] = useConfirm();

	const change = (
		edit: (current: string[]) => string[] | null,
		done: string,
		removeFiles?: string[],
	) => {
		queue.current = queue.current
			.then(async () => {
				const latest = await getIdea({ data: { id } });
				if (!latest.found) throw new Error("The idea no longer exists");
				const current = latest.attachments.map((item) => item.file);
				const next = edit(current);
				if (!next) return;
				toastOutcome(
					await updateIdea({
						data: {
							id,
							expectedSha256: latest.sha256 ?? undefined,
							patch: {
								attachments: next,
								...(removeFiles ? { removeFiles } : {}),
							},
						},
					}),
					done,
				);
			})
			.catch((error: unknown) => toastError(error))
			.finally(() => void router.invalidate());
	};

	const remove = async (item: IdeaAttachment) => {
		const ok = await confirm({
			title: `Remove ${item.name}?`,
			detail:
				"The file is deleted from the idea and from disk. Git history keeps it.",
			action: "Remove",
			danger: true,
		});
		if (ok)
			change(
				(current) => current.filter((file) => file !== item.file),
				"Attachment removed",
				[item.file],
			);
	};

	return (
		<Section
			title="Files"
			aside={
				<span className="font-mono text-[0.7rem] text-muted-foreground">
					{attachments.length}
				</span>
			}
		>
			{dialog}
			<div className="flex flex-col gap-2">
				{attachments.length ? (
					<ul className="grid gap-2 sm:grid-cols-2">
						{attachments.map((item) => (
							<li
								key={item.file}
								className="flex min-w-0 flex-col gap-1 rounded-md border bg-background p-1.5"
							>
								<div className="flex min-h-20 items-center justify-center overflow-hidden rounded-sm bg-muted">
									{item.thumbable ? (
										<button
											type="button"
											aria-label={`View ${item.name}`}
											onClick={() => setViewing(item)}
											className="block w-full"
										>
											<img
												src={fileUrl(item.file)}
												alt={item.name}
												loading="lazy"
												className="max-h-56 w-full object-contain"
											/>
										</button>
									) : item.kind === "audio" || item.kind === "video" ? (
										<div className="w-full">
											<ReferenceViewer
												file={item.file}
												mediaType={item.media_type}
											/>
										</div>
									) : (
										<button
											type="button"
											onClick={() => setViewing(item)}
											className="flex h-20 w-full flex-col items-center justify-center gap-1 text-muted-foreground hover:text-foreground"
										>
											<PixelIcon name="file" size={24} />
											<span className="font-mono text-[0.68rem] uppercase">
												View {KIND_LABEL[item.kind]}
											</span>
										</button>
									)}
								</div>
								<div className="flex items-center gap-1">
									<span
										className="min-w-0 flex-1 truncate text-[0.78rem]"
										title={item.name}
									>
										{item.name}
									</span>
									<span className="shrink-0 font-mono text-[0.66rem] text-muted-foreground">
										{formatBytes(item.bytes)}
									</span>
									<a
										href={fileUrl(item.file, true)}
										aria-label={`Download ${item.name}`}
										data-tip="Download"
										className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
									>
										<PixelIcon name="upload" size={12} className="rotate-180" />
									</a>
									<button
										type="button"
										aria-label={`Remove ${item.name}`}
										data-tip="Remove from the idea"
										onClick={() => void remove(item)}
										className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-bad"
									>
										<PixelIcon name="trash" size={12} />
									</button>
								</div>
							</li>
						))}
					</ul>
				) : null}
				<FileDrop
					target={{ kind: "idea", id }}
					label="Drop files, or take a photo"
					onUploaded={(file) =>
						change(
							(current) =>
								current.includes(file.file) ? null : [...current, file.file],
							"File attached",
						)
					}
				/>
				{attachments.length ? (
					<details className="text-[0.75rem] text-muted-foreground">
						<summary className="cursor-pointer">Paths</summary>
						<ul className="mt-1 flex flex-col gap-0.5">
							{attachments.map((item) => (
								<li key={item.file}>
									<Id value={item.file} />
								</li>
							))}
						</ul>
					</details>
				) : null}
			</div>
			<ViewerDialog
				file={viewing?.file ?? null}
				mediaType={viewing?.media_type}
				onClose={() => setViewing(null)}
			/>
		</Section>
	);
}
