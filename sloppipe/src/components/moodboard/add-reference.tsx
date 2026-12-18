import { useEffect, useRef, useState } from "react";
import { FileDrop } from "#/components/file-drop";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented } from "#/components/segmented";
import { Button } from "#/components/ui";
import { formatBytes } from "#/lib/upload-client";
import { fileUrl, KIND_LABEL, type MediaKind, mediaKind } from "./media";
import { Modal } from "./modal";
import {
	type FieldValues,
	fieldsValid,
	ReferenceFields,
} from "./reference-fields";

// Add references: upload files (or pick one already in the repo) or paste a
// link, fill in the fields, save them all in one go. Uploaded files are on
// disk as soon as they arrive; they join the board when you save.

export interface NewDraft extends FieldValues {
	key: number;
	kind: "file" | "link";
	file?: string;
	media_type?: string;
	name?: string;
	bytes?: number;
}

export interface RepoFile {
	file: string;
	name: string;
	media_type?: string | undefined;
	media: string;
	thumbable: boolean;
	/** Where it came from, for the picker label. */
	from: string;
}

function titleFromName(name: string): string {
	return (
		name
			.replace(/\.[^.]+$/, "")
			.replace(/[-_]+/g, " ")
			.replace(/\s+/g, " ")
			.trim() || name
	);
}

export function AddReference({
	open,
	onClose,
	slug,
	repoFiles,
	sources,
	onAdd,
	initial,
}: {
	open: boolean;
	onClose: () => void;
	slug: string;
	repoFiles: RepoFile[];
	sources: readonly string[];
	onAdd: (drafts: NewDraft[]) => Promise<boolean>;
	/** Files to start with (already in the repo). */
	initial?: RepoFile | null;
}) {
	const counter = useRef(0);
	const [mode, setMode] = useState<"file" | "link">("file");
	const [drafts, setDrafts] = useState<NewDraft[]>([]);
	const [busy, setBusy] = useState(false);
	const lastSource = useRef("");
	const seeded = useRef<string | null>(null);

	const blank = (extra: Partial<NewDraft>): NewDraft => {
		counter.current += 1;
		return {
			key: counter.current,
			kind: "file",
			title: "",
			source: lastSource.current,
			take: "",
			note: "",
			tags: [],
			...extra,
		};
	};
	const add = (draft: Partial<NewDraft>) =>
		setDrafts((all) => [...all, blank(draft)]);

	// Opening from "add this file to the board" starts with that file.
	// biome-ignore lint/correctness/useExhaustiveDependencies: seeds once per opening
	useEffect(() => {
		if (!open || !initial || seeded.current === initial.file) return;
		seeded.current = initial.file;
		add({
			kind: "file",
			file: initial.file,
			media_type: initial.media_type,
			name: initial.name,
			title: titleFromName(initial.name),
		});
	}, [open, initial?.file]);
	useEffect(() => {
		if (!open) seeded.current = null;
	}, [open]);

	const update = (key: number, values: FieldValues) => {
		if (values.source.trim()) lastSource.current = values.source;
		setDrafts((all) =>
			all.map((draft) => (draft.key === key ? { ...draft, ...values } : draft)),
		);
	};
	const valid =
		drafts.length > 0 &&
		drafts.every((draft) => fieldsValid(draft, draft.kind === "link"));
	const picked = new Set(drafts.map((draft) => draft.file));
	const close = () => {
		setDrafts([]);
		onClose();
	};

	const save = async () => {
		if (!valid || busy) return;
		setBusy(true);
		try {
			if (await onAdd(drafts)) {
				setDrafts([]);
				onClose();
			}
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={close}
			title="Add to the board"
			actions={
				<Segmented<"file" | "link">
					label="What to add"
					value={mode}
					onChange={(value) => {
						setMode(value);
						if (value === "link" && !drafts.some((d) => d.kind === "link"))
							add({ kind: "link", url: "" });
					}}
					options={[
						{ value: "file", label: "File" },
						{ value: "link", label: "Link" },
					]}
				/>
			}
		>
			<div className="flex flex-col gap-3 p-3">
				{mode === "file" ? (
					<>
						<FileDrop
							target={{ kind: "moodboard", slug }}
							label="Drop images, clips, PDFs or 3D models"
							onUploaded={(file) =>
								add({
									kind: "file",
									file: file.file,
									media_type: file.media_type,
									name: file.name,
									bytes: file.bytes,
									title: titleFromName(file.name),
								})
							}
						/>
						{repoFiles.some((item) => !picked.has(item.file)) ? (
							<details>
								<summary className="cursor-pointer text-[0.78rem] text-muted-foreground">
									Already in the repo (
									{repoFiles.filter((i) => !picked.has(i.file)).length})
								</summary>
								<ul className="mt-1 grid gap-1 sm:grid-cols-2">
									{repoFiles
										.filter((item) => !picked.has(item.file))
										.map((item) => (
											<li
												key={item.file}
												className="flex items-center gap-2 rounded-sm border px-1.5 py-1"
											>
												{item.thumbable ? (
													<img
														src={fileUrl(item.file)}
														alt=""
														loading="lazy"
														className="size-8 shrink-0 rounded-sm object-cover"
													/>
												) : (
													<span className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
														<PixelIcon name="file" size={14} />
													</span>
												)}
												<span className="min-w-0 flex-1">
													<span className="block truncate text-[0.78rem]">
														{item.name}
													</span>
													<span className="block truncate font-mono text-[0.62rem] text-muted-foreground">
														{item.from}
													</span>
												</span>
												<Button
													onClick={() =>
														add({
															kind: "file",
															file: item.file,
															media_type: item.media_type,
															name: item.name,
															title: titleFromName(item.name),
														})
													}
												>
													Add
												</Button>
											</li>
										))}
								</ul>
							</details>
						) : null}
					</>
				) : null}
				{drafts
					.filter((draft) => draft.kind === mode)
					.map((draft) => {
						const kind: MediaKind = mediaKind(draft.media_type, draft.name);
						return (
							<section
								key={draft.key}
								data-draft={draft.name ?? "link"}
								className="rounded-md border bg-background p-2"
							>
								<div className="mb-2 flex items-center gap-2">
									{draft.kind === "file" && draft.file ? (
										kind === "image" ? (
											<img
												src={fileUrl(draft.file)}
												alt=""
												className="size-12 shrink-0 rounded-sm object-cover"
											/>
										) : (
											<span className="inline-flex size-12 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
												<PixelIcon name="file" size={18} />
											</span>
										)
									) : (
										<PixelIcon
											name="board"
											size={18}
											className="text-muted-foreground"
										/>
									)}
									<span className="min-w-0 flex-1 truncate font-mono text-[0.72rem] text-muted-foreground">
										{draft.kind === "file"
											? `${draft.name} · ${KIND_LABEL[kind]}${draft.bytes ? ` · ${formatBytes(draft.bytes)}` : ""}`
											: "Link"}
									</span>
									<button
										type="button"
										aria-label="Discard"
										data-tip="Discard (an uploaded file stays on disk, unlisted)"
										onClick={() =>
											setDrafts((all) => all.filter((d) => d.key !== draft.key))
										}
										className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted"
									>
										<PixelIcon name="cross" size={12} />
									</button>
								</div>
								<ReferenceFields
									values={draft}
									onChange={(values) => update(draft.key, values)}
									link={draft.kind === "link"}
									sources={sources}
								/>
							</section>
						);
					})}
				{mode === "link" ? (
					<div>
						<Button onClick={() => add({ kind: "link", url: "" })}>
							<PixelIcon name="plus" size={12} />
							Another link
						</Button>
					</div>
				) : null}
				<div className="sticky bottom-0 -mx-3 -mb-3 flex items-center justify-end gap-2 border-t bg-card px-3 py-2">
					<span className="mr-auto font-mono text-[0.72rem] text-muted-foreground">
						{drafts.length} to add
					</span>
					<Button onClick={close}>Cancel</Button>
					<Button
						variant="primary"
						disabled={!valid || busy}
						onClick={() => void save()}
					>
						{busy ? "Saving" : "Add to board"}
					</Button>
				</div>
			</div>
		</Modal>
	);
}
