import { DiffView } from "#/components/diff-view";
import { Field, TextInput } from "#/components/form";
import { MarkdownEditor } from "#/components/markdown-editor";
import { TagInput } from "#/components/segmented";
import { Button, CopyButton } from "#/components/ui";

// The edit form of one page: title, tags, order and the markdown body, plus
// the conflict panel shown when the file changed while the owner was editing.

export interface Draft {
	title: string;
	body: string;
	tags: string[];
	order: string;
}

export interface TheirPage {
	found: boolean;
	sha256: string | null;
	title: string;
	body: string;
	tags: string[];
	order: number;
}

export function PageEditor({
	draft,
	onChange,
	path,
	template,
	onSave,
	disabled,
}: {
	draft: Draft;
	onChange: (draft: Draft) => void;
	path: string;
	template: string;
	onSave: () => void;
	disabled?: boolean;
}) {
	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-col gap-2 rounded-md border bg-card p-3">
				<Field label="Title">
					<TextInput
						value={draft.title}
						disabled={disabled}
						onChange={(event) =>
							onChange({ ...draft, title: event.target.value })
						}
					/>
				</Field>
				<Field label="Tags">
					<TagInput
						value={draft.tags}
						disabled={disabled}
						onChange={(tags) => onChange({ ...draft, tags })}
					/>
				</Field>
				<div className="flex flex-wrap items-center gap-x-6 gap-y-2">
					<Field
						label="Order"
						tip="Pages sort by this number, then id; the list also reorders"
						className="sm:w-52"
					>
						<TextInput
							inputMode="numeric"
							value={draft.order}
							disabled={disabled}
							onChange={(event) =>
								onChange({
									...draft,
									order: event.target.value.replace(/[^0-9]/g, ""),
								})
							}
							className="w-20 font-mono"
						/>
					</Field>
					<span
						className="rounded-sm bg-muted px-1.5 font-mono text-[0.66rem] text-muted-foreground"
						data-tip="Template this page was made from"
					>
						template: {template}
					</span>
				</div>
			</div>
			<MarkdownEditor
				value={draft.body}
				onChange={(body) => onChange({ ...draft, body })}
				path={path}
				label="Page body"
				minRows={16}
				disabled={disabled}
				onSave={onSave}
			/>
		</div>
	);
}

export function ConflictPanel({
	mine,
	theirs,
	merging,
	busy,
	onKeepMine,
	onTakeTheirs,
	onMerge,
	onDismiss,
}: {
	mine: Draft;
	theirs: TheirPage;
	merging: boolean;
	busy: boolean;
	onKeepMine: () => void;
	onTakeTheirs: () => void;
	onMerge: () => void;
	onDismiss: () => void;
}) {
	return (
		<section
			role="alert"
			className="mb-3 overflow-hidden rounded-md border border-amber/70 bg-card"
		>
			<div className="flex flex-wrap items-center gap-2 border-b bg-amber/15 px-3 py-1.5">
				<span className="rounded-sm bg-amber px-1.5 font-mono text-[0.66rem] font-bold uppercase text-black">
					conflict
				</span>
				<span className="text-[0.8rem]">
					{theirs.found
						? "The file changed while you were editing."
						: "The page was deleted while you were editing."}
				</span>
			</div>
			<div className="flex flex-col gap-2 p-3">
				{theirs.found && theirs.title !== mine.title ? (
					<p className="font-mono text-[0.72rem] text-muted-foreground">
						title: <span className="text-bad">{theirs.title}</span> (theirs) /{" "}
						<span className="text-ok">{mine.title}</span> (yours)
					</p>
				) : null}
				{theirs.found ? (
					<DiffView
						before={theirs.body}
						after={mine.body}
						beforeLabel="theirs (the file now)"
						afterLabel="yours"
					/>
				) : null}
				<div className="flex flex-wrap items-center gap-2">
					{!merging ? (
						<>
							<Button
								variant="primary"
								disabled={busy}
								onClick={onKeepMine}
								tip="Overwrite the file with your version"
							>
								Keep mine
							</Button>
							{theirs.found ? (
								<Button
									disabled={busy}
									onClick={onTakeTheirs}
									tip="Throw away your edits and load the file"
								>
									Take theirs
								</Button>
							) : null}
							{theirs.found ? (
								<Button
									disabled={busy}
									onClick={onMerge}
									tip="Keep your text in the editor, with theirs next to it, and save when merged"
								>
									Merge by hand
								</Button>
							) : null}
						</>
					) : (
						<span className="text-[0.75rem] text-muted-foreground">
							Merging: edit yours below, then Save.
						</span>
					)}
					<span className="inline-flex items-center gap-1 text-[0.72rem] text-muted-foreground">
						Copy mine <CopyButton value={mine.body} label="Copy your text" />
					</span>
					{theirs.found ? (
						<span className="inline-flex items-center gap-1 text-[0.72rem] text-muted-foreground">
							Copy theirs{" "}
							<CopyButton value={theirs.body} label="Copy their text" />
						</span>
					) : null}
					<Button variant="ghost" onClick={onDismiss}>
						{merging ? "Done" : "Dismiss"}
					</Button>
				</div>
			</div>
		</section>
	);
}
