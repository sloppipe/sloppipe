import {
	createFileRoute,
	Link,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import {
	AddReference,
	type NewDraft,
	type RepoFile,
} from "#/components/moodboard/add-reference";
import { BoardGrid } from "#/components/moodboard/board-grid";
import type { BoardRef } from "#/components/moodboard/board-types";
import { ConflictPanel } from "#/components/moodboard/conflict-panel";
import {
	fileUrl,
	KIND_LABEL,
	type MediaKind,
} from "#/components/moodboard/media";
import { ReferenceDialog } from "#/components/moodboard/reference-dialog";
import type { FieldValues } from "#/components/moodboard/reference-fields";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Empty, Id, Tip } from "#/components/ui";
import { getMoodboard, saveMoodboard } from "#/functions/moodboard";
import { useGame } from "#/lib/game-route";
import {
	addReference,
	moveReference,
	newFileReference,
	newLinkReference,
	nudgeReference,
	type Reference,
	removeReference,
	toStored,
	updateReference,
} from "#/server/moodboard/ops";

// Area A: the mood board (files and links with provenance): a grid of
// references, a viewer per type, add, edit, reorder and remove. The owner
// edits through saveMoodboard (never the files directly). A lock binds agents
// only: the owner can always edit here (CONTENT.md section 8).
export const Route = createFileRoute("/_app/games/$slug/moodboard/")({
	validateSearch: (search: Record<string, unknown>): { item?: string } =>
		typeof search.item === "string" && search.item ? { item: search.item } : {},
	loader: ({ params }) => getMoodboard({ data: { slug: params.slug } }),
	component: Moodboard,
});

type Conflict = {
	theirs: string;
	mine: Reference[];
	removeFiles: string[];
	latestSha: string | null;
	done: string;
};

const json = (refs: readonly Reference[]) =>
	JSON.stringify(refs.map(toStored), null, 2);

function Moodboard() {
	const board = Route.useLoaderData();
	const { slug } = Route.useParams();
	const search = Route.useSearch();
	const game = useGame();
	const router = useRouter();
	const navigate = useNavigate({ from: Route.fullPath });
	const [confirm, dialog] = useConfirm();
	const [adding, setAdding] = useState<RepoFile | "new" | null>(null);
	const [conflict, setConflict] = useState<Conflict | null>(null);
	const [busy, setBusy] = useState(false);

	const locked = game.locks.includes("moodboard");
	const hasEntry = Boolean(game.entry);
	const gate = useReviewGate();
	const canEdit = hasEntry && !board.error && !gate.blocked;
	const refs = board.references as BoardRef[];
	const sources = [...new Set(refs.map((ref) => ref.source).filter(Boolean))];
	const repoFiles: RepoFile[] = [
		...board.ideaFiles.map((item) => ({
			file: item.file,
			name: item.name,
			media_type: item.media_type,
			media: item.media,
			thumbable: item.thumbable,
			from: `idea ${item.idea}`,
		})),
		...board.unlisted.map((item) => ({
			file: item.file,
			name: item.name,
			media_type: undefined,
			media: item.media,
			thumbable: item.thumbable,
			from: "on disk, not on the board",
		})),
	];

	const open = (item: string | undefined) =>
		void navigate({ search: item ? { item } : {}, replace: true });

	/** Write the whole next list; false when it was not saved. */
	const commit = async (
		next: readonly Reference[],
		removeFiles: string[],
		done: string,
		expected: string | null = board.sha256,
	): Promise<boolean> => {
		setBusy(true);
		try {
			const outcome = await saveMoodboard({
				data: {
					slug,
					references: next.map((ref) => ({ ...toStored(ref) })),
					removeFiles,
					expectedSha256: expected,
				},
			});
			if (!outcome.ok && outcome.code === "conflict") {
				const latest = await getMoodboard({ data: { slug } });
				setConflict({
					theirs: json(latest.references),
					mine: [...next],
					removeFiles,
					latestSha: latest.sha256,
					done,
				});
				toastError(outcome.error);
				return false;
			}
			if (!toastOutcome(outcome, done)) return false;
			setConflict(null);
			await router.invalidate();
			return true;
		} catch (error) {
			toastError(error);
			return false;
		} finally {
			setBusy(false);
		}
	};

	const move = (id: string, to: number) =>
		void commit(moveReference(refs, id, to), [], "Reordered");

	const remove = async (id: string) => {
		const ref = refs.find((item) => item.id === id);
		if (!ref) return;
		const next = removeReference(refs, id, slug);
		const ok = await confirm({
			title: `Remove ${ref.title}?`,
			detail: next.removeFiles.length
				? "The reference and its file are deleted from the board. Git history keeps the file."
				: "The reference leaves the board; the file it points at stays where it is.",
			action: "Remove",
			danger: true,
		});
		if (!ok) return;
		if (await commit(next.references, next.removeFiles, "Reference removed"))
			open(undefined);
	};

	const edit = (id: string, values: FieldValues) =>
		commit(updateReference(refs, id, values), [], "Reference saved");

	const addDrafts = async (drafts: NewDraft[]) => {
		let next: Reference[] = [...refs];
		for (const draft of drafts) {
			const fields = {
				title: draft.title,
				note: draft.note,
				take: draft.take,
				source: draft.source,
				tags: draft.tags,
			};
			next = addReference(
				next,
				draft.kind === "link"
					? newLinkReference(next, { ...fields, url: draft.url ?? "" })
					: newFileReference(next, {
							...fields,
							file: draft.file ?? "",
							media_type: draft.media_type ?? "",
						}),
			);
		}
		return commit(
			next,
			[],
			drafts.length === 1
				? "Reference added"
				: `${drafts.length} references added`,
		);
	};

	const deleteUnlisted = async (file: string) => {
		const ok = await confirm({
			title: `Delete ${file.split("/").pop()}?`,
			detail: "It is not on the board. Git history keeps it.",
			action: "Delete",
			danger: true,
		});
		if (ok) await commit(refs, [file], "File deleted");
	};

	return (
		<>
			{dialog}
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<span className="font-mono text-[0.75rem] text-muted-foreground">
					{refs.length} reference{refs.length === 1 ? "" : "s"}
				</span>
				{locked ? (
					<Tip tip="Locked for agents: they may only read it. You can still edit.">
						<span className="inline-flex items-center gap-1 rounded-sm border px-1.5 font-mono text-[0.66rem] uppercase text-muted-foreground">
							<PixelIcon name="lock" size={11} />
							locked
						</span>
					</Tip>
				) : null}
				{board.pendingProposals ? (
					<Link
						to="/games/$slug/proposals"
						params={{ slug }}
						className="rounded-sm bg-amber px-1.5 font-mono text-[0.68rem] font-bold text-black"
					>
						{board.pendingProposals} proposal
						{board.pendingProposals === 1 ? "" : "s"}
					</Link>
				) : null}
				<div className="ml-auto">
					<Button
						variant="primary"
						disabled={!canEdit}
						onClick={() => setAdding("new")}
						tip={
							gate.blocked
								? gate.tip
								: hasEntry
									? "Add images, clips, PDFs, 3D models or links"
									: "This game has no SlopPipe entry"
						}
					>
						<PixelIcon name="plus" size={12} />
						Add
					</Button>
				</div>
			</div>

			{board.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{board.error}</p>
			) : null}
			{conflict ? (
				<ConflictPanel
					what="The mood board"
					theirs={conflict.theirs}
					mine={json(conflict.mine)}
					busy={busy}
					onTakeTheirs={() => {
						setConflict(null);
						void router.invalidate();
					}}
					onKeepMine={() =>
						void commit(
							conflict.mine,
							conflict.removeFiles,
							conflict.done,
							conflict.latestSha,
						)
					}
				/>
			) : null}

			{refs.length === 0 ? (
				<Empty
					icon="board"
					title="No references yet"
					detail={
						hasEntry
							? "Images, clips and links to look at, never to copy. Each one records where it came from."
							: "Add a SlopPipe entry for this game first: ./gametime concept <slug>."
					}
				/>
			) : (
				<BoardGrid
					refs={refs}
					onOpen={(id) => open(id)}
					onMove={move}
					canEdit={canEdit && !busy}
				/>
			)}

			{board.unlisted.length ? (
				<section className="mt-4">
					<h2 className="mb-1 text-[0.72rem] font-semibold uppercase tracking-wider text-muted-foreground">
						On disk, not on the board
					</h2>
					<ul className="divide-y rounded-md border bg-card">
						{board.unlisted.map((item) => (
							<li
								key={item.file}
								className="flex items-center gap-2 px-2 py-1.5"
							>
								{item.thumbable ? (
									<img
										src={fileUrl(item.file)}
										alt=""
										loading="lazy"
										className="size-9 shrink-0 rounded-sm object-cover"
									/>
								) : (
									<span className="inline-flex size-9 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
										<PixelIcon name="file" size={14} />
									</span>
								)}
								<span className="min-w-0 flex-1">
									<span className="block truncate text-[0.8rem]">
										{item.name}
									</span>
									<Id value={item.file} />
								</span>
								<span className="hidden font-mono text-[0.66rem] text-muted-foreground sm:inline">
									{KIND_LABEL[item.media as MediaKind]}
								</span>
								{canEdit ? (
									<>
										<Button
											onClick={() => {
												const repo = repoFiles.find(
													(f) => f.file === item.file,
												);
												if (repo) setAdding(repo);
											}}
										>
											Add
										</Button>
										<Button onClick={() => void deleteUnlisted(item.file)}>
											<PixelIcon name="trash" size={12} />
										</Button>
									</>
								) : null}
							</li>
						))}
					</ul>
				</section>
			) : null}

			<ReferenceDialog
				refs={refs}
				id={search.item ?? null}
				onClose={() => open(undefined)}
				onOpen={(id) => open(id)}
				canEdit={canEdit && !busy}
				sources={sources}
				onSave={edit}
				onNudge={(id, direction) =>
					void commit(nudgeReference(refs, id, direction), [], "Reordered")
				}
				onRemove={(id) => void remove(id)}
			/>
			<AddReference
				open={adding !== null}
				onClose={() => setAdding(null)}
				slug={slug}
				repoFiles={repoFiles}
				sources={sources}
				onAdd={addDrafts}
				initial={adding && adding !== "new" ? adding : null}
			/>
		</>
	);
}
