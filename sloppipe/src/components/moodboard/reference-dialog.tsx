import { useEffect, useState } from "react";
import { Tag } from "#/components/segmented";
import { Button, Id } from "#/components/ui";
import type { BoardRef } from "./board-types";
import { fileName, fileUrl } from "./media";
import { Modal } from "./modal";
import { RefOnly } from "./ref-only";
import {
	type FieldValues,
	fieldsValid,
	ReferenceFields,
} from "./reference-fields";
import { ReferenceViewer } from "./reference-viewer";

// One reference at full size: the right viewer for its type, provenance
// always shown, edit in place, reorder (Earlier / Later) and remove.

function valuesOf(ref: BoardRef): FieldValues {
	return {
		title: ref.title,
		source: ref.source,
		take: ref.take,
		note: ref.note,
		tags: ref.tags ?? [],
		url: ref.url,
	};
}

export function ReferenceDialog({
	refs,
	id,
	onClose,
	onOpen,
	canEdit,
	sources,
	onSave,
	onNudge,
	onRemove,
}: {
	refs: BoardRef[];
	id: string | null;
	onClose: () => void;
	onOpen: (id: string) => void;
	canEdit: boolean;
	sources: readonly string[];
	onSave: (id: string, values: FieldValues) => Promise<boolean>;
	onNudge: (id: string, direction: -1 | 1) => void;
	onRemove: (id: string) => void;
}) {
	const index = refs.findIndex((ref) => ref.id === id);
	const ref = index >= 0 ? (refs[index] as BoardRef) : null;
	const [editing, setEditing] = useState(false);
	const [values, setValues] = useState<FieldValues | null>(null);
	const [busy, setBusy] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: a different item starts out read-only
	useEffect(() => {
		setEditing(false);
	}, [id]);

	useEffect(() => {
		if (!ref || editing) return;
		const onKey = (event: KeyboardEvent) => {
			const target = event.target as HTMLElement | null;
			if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
			if (event.key === "ArrowLeft" && index > 0)
				onOpen((refs[index - 1] as BoardRef).id);
			if (event.key === "ArrowRight" && index < refs.length - 1)
				onOpen((refs[index + 1] as BoardRef).id);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [ref, editing, index, refs, onOpen]);

	const startEdit = () => {
		if (!ref) return;
		setValues(valuesOf(ref));
		setEditing(true);
	};
	const save = async () => {
		if (!ref || !values || busy) return;
		setBusy(true);
		try {
			if (await onSave(ref.id, values)) setEditing(false);
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open={ref !== null}
			onClose={onClose}
			title={ref?.title ?? ""}
			actions={
				ref ? (
					<span className="flex items-center gap-1">
						<button
							type="button"
							aria-label="Previous reference"
							disabled={index <= 0}
							onClick={() => onOpen((refs[index - 1] as BoardRef).id)}
							className="inline-flex size-8 items-center justify-center rounded-sm font-mono hover:bg-muted disabled:opacity-30"
						>
							‹
						</button>
						<span className="font-mono text-[0.68rem] text-muted-foreground">
							{index + 1}/{refs.length}
						</span>
						<button
							type="button"
							aria-label="Next reference"
							disabled={index >= refs.length - 1}
							onClick={() => onOpen((refs[index + 1] as BoardRef).id)}
							className="inline-flex size-8 items-center justify-center rounded-sm font-mono hover:bg-muted disabled:opacity-30"
						>
							›
						</button>
					</span>
				) : null
			}
		>
			{ref ? (
				<div className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_22rem]">
					<div className="min-w-0">
						{ref.kind === "file" && ref.file ? (
							ref.missing ? (
								<p className="rounded-md border border-dashed p-6 text-center text-[0.8rem] text-bad">
									The file is not on disk here.
								</p>
							) : (
								<ReferenceViewer
									file={ref.file}
									mediaType={ref.media_type}
									name={fileName(ref.file)}
								/>
							)
						) : (
							<div className="scanlines flex flex-col items-center gap-2 rounded-md border border-dashed p-8 text-center">
								<a
									href={ref.url}
									target="_blank"
									rel="noreferrer noopener"
									className="max-w-full break-all font-mono text-[0.85rem] text-primary hover:underline"
								>
									{ref.url}
								</a>
							</div>
						)}
					</div>
					<div className="flex min-w-0 flex-col gap-3">
						{editing && values ? (
							<>
								<ReferenceFields
									values={values}
									onChange={setValues}
									link={ref.kind === "link"}
									sources={sources}
								/>
								<div className="flex justify-end gap-2">
									<Button onClick={() => setEditing(false)}>Cancel</Button>
									<Button
										variant="primary"
										disabled={busy || !fieldsValid(values, ref.kind === "link")}
										onClick={() => void save()}
									>
										{busy ? "Saving" : "Save"}
									</Button>
								</div>
							</>
						) : (
							<>
								<dl className="flex flex-col gap-2 text-[0.82rem]">
									<div>
										<dt className="text-[0.68rem] uppercase tracking-wide text-muted-foreground">
											Source
										</dt>
										<dd data-testid="provenance">{ref.source}</dd>
									</div>
									<div>
										<dt className="text-[0.68rem] uppercase tracking-wide text-muted-foreground">
											Take
										</dt>
										<dd>
											{ref.take || <span className="text-amber">empty</span>}
										</dd>
									</div>
									<div>
										<dt className="text-[0.68rem] uppercase tracking-wide text-muted-foreground">
											Note
										</dt>
										<dd className="whitespace-pre-wrap">
											{ref.note || <span className="text-amber">empty</span>}
										</dd>
									</div>
								</dl>
								<div className="flex flex-wrap items-center gap-1">
									<RefOnly />
									<span className="font-mono text-[0.66rem] text-muted-foreground">
										added {ref.added}
									</span>
									{ref.tags?.map((tag) => (
										<Tag key={tag}>{tag}</Tag>
									))}
								</div>
								<div className="flex flex-col gap-0.5">
									<Id value={ref.id} />
									{ref.file ? <Id value={ref.file} /> : null}
									{ref.sha256 ? <Id value={ref.sha256} short={12} /> : null}
								</div>
								<div className="flex flex-wrap items-center gap-1.5">
									{ref.file ? (
										<a
											href={fileUrl(ref.file, true)}
											className="inline-flex h-7 items-center rounded-sm border bg-card px-2 text-[0.8rem] hover:bg-muted"
										>
											Download
										</a>
									) : null}
									{canEdit ? (
										<>
											<Button onClick={startEdit}>Edit</Button>
											<Button
												onClick={() => onNudge(ref.id, -1)}
												disabled={index <= 0}
												tip="Move one place earlier on the board"
											>
												← Earlier
											</Button>
											<Button
												onClick={() => onNudge(ref.id, 1)}
												disabled={index >= refs.length - 1}
												tip="Move one place later on the board"
											>
												Later →
											</Button>
											<Button onClick={() => onRemove(ref.id)}>Remove</Button>
										</>
									) : null}
								</div>
							</>
						)}
					</div>
				</div>
			) : null}
		</Modal>
	);
}
