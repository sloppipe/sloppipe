import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { Field, inputClass, TextInput } from "#/components/form";
import { MarkdownEditor } from "#/components/markdown-editor";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented, TagInput } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Id, relativeTime, Section } from "#/components/ui";
import { deleteIdea, getIdea, updateIdea } from "#/functions/inbox";
import type { IdeaAttachment, InboxIdea } from "#/server/inbox/shape";
import { ConflictPanel } from "../moodboard/conflict-panel";
import { Attachments } from "./attachments";
import { parseLinks } from "./capture-flow";
import { PromoteDialog } from "./promote-dialog";

// One idea: edit title, text, tags and links (saved together with Save or
// Ctrl+S), status, files, and promotion to a concept.

interface Draft {
	title: string;
	body: string;
	tags: string[];
	links: string;
}

const draftOf = (idea: InboxIdea, body: string): Draft => ({
	title: idea.title,
	body,
	tags: idea.tags,
	links: idea.links.join("\n"),
});

const same = (a: Draft, b: Draft) =>
	a.title === b.title &&
	a.body === b.body &&
	a.links === b.links &&
	a.tags.length === b.tags.length &&
	a.tags.every((tag, i) => tag === b.tags[i]);

async function latestSha(id: string): Promise<string | undefined> {
	const latest = await getIdea({ data: { id } });
	return latest.found ? (latest.sha256 ?? undefined) : undefined;
}

/** The draft as text, for the conflict diff. */
function draftText(draft: Draft): string {
	return `title: ${draft.title}\ntags: ${draft.tags.join(", ")}\nlinks: ${draft.links.split("\n").filter(Boolean).join(" ")}\n\n${draft.body}`;
}

export interface IdeaData {
	id: string;
	path: string;
	sha256: string | null;
	body: string;
	idea: InboxIdea;
	attachments: IdeaAttachment[];
	suggestedSlug: string;
}

export function IdeaEditor({ data }: { data: IdeaData }) {
	const router = useRouter();
	const navigate = useNavigate();
	const [confirm, dialog] = useConfirm();
	const { idea } = data;
	const server = draftOf(idea, data.body);
	const baseline = useRef<Draft>(server);
	const [draft, setDraft] = useState<Draft>(server);
	const [conflict, setConflict] = useState<Draft | null>(null);
	const [busy, setBusy] = useState(false);
	const [promoting, setPromoting] = useState(false);
	const [making, setMaking] = useState(false);
	const promoted = idea.status === "promoted";
	const archived = idea.status === "archived";
	const dirty = !same(draft, baseline.current);

	// The file changed under us (an agent edit, or our own file change): adopt
	// it while the form is clean, flag it when there are unsaved edits.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs when the file's hash changes
	useEffect(() => {
		const fresh = draftOf(idea, data.body);
		if (same(fresh, baseline.current)) return;
		if (same(draft, baseline.current)) {
			baseline.current = fresh;
			setDraft(fresh);
		} else setConflict(fresh);
	}, [data.sha256]);

	const save = async (force = false) => {
		if (busy) return;
		const { links, invalid } = parseLinks(draft.links);
		if (invalid.length) {
			toastError(`Not a web link: ${invalid[0]}`);
			return;
		}
		setBusy(true);
		try {
			const outcome = await updateIdea({
				data: {
					id: idea.id,
					expectedSha256: force
						? await latestSha(idea.id)
						: (data.sha256 ?? undefined),
					patch: {
						title: draft.title,
						body: draft.body,
						tags: draft.tags,
						links,
					},
				},
			});
			if (!outcome.ok && outcome.code === "conflict") {
				const latest = await getIdea({ data: { id: idea.id } });
				if (latest.found) setConflict(draftOf(latest.idea, latest.body));
				toastError(outcome.error);
				return;
			}
			if (toastOutcome(outcome, "Idea saved")) {
				baseline.current = draft;
				setConflict(null);
				await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const setStatus = async (status: "new" | "kept" | "archived") => {
		const outcome = await updateIdea({
			data: {
				id: idea.id,
				expectedSha256: data.sha256 ?? undefined,
				patch: { status },
			},
		});
		if (
			toastOutcome(
				outcome,
				status === "archived"
					? "Archived"
					: status === "kept"
						? "Kept"
						: "Marked new",
			)
		)
			await router.invalidate();
	};

	const remove = async () => {
		const files = data.attachments.length;
		const ok = await confirm({
			title: "Delete this idea?",
			detail: `Deletes the idea${files ? ` and its ${files} attached file${files === 1 ? "" : "s"}` : ""} from the repo. Git keeps the history.`,
			action: "Delete",
			danger: true,
		});
		if (!ok || busy) return;
		setBusy(true);
		try {
			const outcome = await deleteIdea({
				data: { id: idea.id, expectedSha256: data.sha256 ?? undefined },
			});
			if (toastOutcome(outcome, "Idea deleted"))
				await navigate({ to: "/inbox" });
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			{dialog}
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<Link
					to="/inbox"
					className="inline-flex h-7 items-center gap-1 rounded-sm px-1.5 text-[0.78rem] text-muted-foreground hover:bg-muted"
				>
					<PixelIcon name="inbox" size={12} />
					Inbox
				</Link>
				<Id value={idea.id} />
				<time
					className="text-[0.72rem] text-muted-foreground"
					suppressHydrationWarning
				>
					{relativeTime(idea.created)}
				</time>
				<div className="ml-auto flex flex-wrap items-center gap-1.5">
					{promoted ? null : archived ? (
						<Button onClick={() => void setStatus("kept")}>Restore</Button>
					) : (
						<>
							<Segmented<"new" | "kept">
								label="Status"
								value={idea.status === "kept" ? "kept" : "new"}
								onChange={(value) => void setStatus(value)}
								options={[
									{ value: "new", label: "New", tip: "Not looked at yet" },
									{ value: "kept", label: "Kept", tip: "Worth coming back to" },
								]}
							/>
							<Button
								onClick={() => void setStatus("archived")}
								tip="Move out of the active list"
							>
								Archive
							</Button>
						</>
					)}
					{promoted || archived ? null : (
						<>
							<Button
								onClick={() => setPromoting(true)}
								tip="A concept with a pitch page, no kit yet"
							>
								Promote to concept
							</Button>
							<Button
								variant="primary"
								onClick={() => setMaking(true)}
								tip="Concept plus a kit and recipe: an agent starts building it"
							>
								<PixelIcon name="plus" size={12} />
								Make it a game
							</Button>
						</>
					)}
					<Button
						variant="danger"
						disabled={busy}
						onClick={() => void remove()}
						tip="Delete the idea and its files"
					>
						<PixelIcon name="trash" size={12} />
						Delete
					</Button>
				</div>
			</div>

			{promoted && idea.concept ? (
				<div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border bg-accent px-3 py-2 text-[0.82rem]">
					<span>Promoted to</span>
					<Link
						to="/games/$slug"
						params={{ slug: idea.concept }}
						className="font-mono font-medium text-primary hover:underline"
					>
						{idea.concept}
					</Link>
					<Link
						to="/games/$slug/moodboard"
						params={{ slug: idea.concept }}
						className="ml-auto text-primary hover:underline"
					>
						Mood board
					</Link>
				</div>
			) : null}

			{idea.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{idea.error}</p>
			) : null}

			{conflict ? (
				<ConflictPanel
					what="This idea"
					theirs={draftText(conflict)}
					mine={draftText(draft)}
					busy={busy}
					onTakeTheirs={() => {
						baseline.current = conflict;
						setDraft(conflict);
						setConflict(null);
					}}
					onKeepMine={() => void save(true)}
				/>
			) : null}

			<Section
				title="Idea"
				aside={
					<Button
						variant="primary"
						disabled={!dirty || busy}
						onClick={() => void save()}
					>
						{busy ? "Saving" : "Save"}
					</Button>
				}
			>
				<div className="flex flex-col gap-2">
					<Field label="Title">
						<TextInput
							aria-label="Title"
							value={draft.title}
							maxLength={200}
							onChange={(event) =>
								setDraft({ ...draft, title: event.target.value })
							}
						/>
					</Field>
					<MarkdownEditor
						value={draft.body}
						onChange={(body) => setDraft({ ...draft, body })}
						path={data.path}
						label="Idea text"
						minRows={8}
						onSave={() => void save()}
					/>
					<Field label="Tags">
						<TagInput
							value={draft.tags}
							onChange={(tags) => setDraft({ ...draft, tags })}
						/>
					</Field>
					<Field label="Links" tip="One web link per line">
						<textarea
							aria-label="Links"
							value={draft.links}
							rows={Math.max(2, draft.links.split("\n").length)}
							inputMode="url"
							onChange={(event) =>
								setDraft({ ...draft, links: event.target.value })
							}
							className={`${inputClass} h-auto resize-none py-1.5 font-mono text-[0.78rem]`}
						/>
					</Field>
					{idea.links.length ? (
						<ul className="flex flex-wrap gap-x-3 gap-y-0.5 sm:pl-31">
							{idea.links.map((link) => (
								<li key={link} className="min-w-0 max-w-full truncate">
									<a
										href={link}
										target="_blank"
										rel="noreferrer noopener"
										className="text-[0.75rem] text-primary hover:underline"
									>
										{link}
									</a>
								</li>
							))}
						</ul>
					) : null}
				</div>
			</Section>

			<Attachments id={idea.id} attachments={data.attachments} />

			<PromoteDialog
				open={promoting}
				onClose={() => setPromoting(false)}
				ideaId={idea.id}
				title={idea.title}
				suggestedSlug={data.suggestedSlug}
			/>
			<PromoteDialog
				make
				open={making}
				onClose={() => setMaking(false)}
				ideaId={idea.id}
				title={idea.title}
				suggestedSlug={data.suggestedSlug}
			/>
		</>
	);
}
