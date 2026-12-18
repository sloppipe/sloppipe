import { Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { Select } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented } from "#/components/segmented";
import { toastOutcome } from "#/components/toast";
import { Button, Empty, Id, relativeTime, Tip } from "#/components/ui";
import { markChangesSeen } from "#/functions/changes";
import { revertDocument } from "#/functions/pages";
import { cn } from "#/lib/utils";
import type { FeedKind } from "#/server/changes/classify";
import type { FeedFile, FeedGroup } from "#/server/changes/group";
import { ActorChip } from "./actor-chip";
import { FileDiff, Thumb } from "./file-diff";

// The change feed body: filters, pending (uncommitted) content, then one card
// per game with its commits, newest first, and a "new since your last visit"
// boundary. Data comes from getChanges (server/changes/changes.server.ts).

export interface FeedData {
	head: string | null;
	seenRev: string | null;
	seenAt: string | null;
	newCount: number;
	total: number;
	groups: FeedGroup[];
	pending: {
		slug: string | null;
		files: {
			path: string;
			label: string;
			status: "added" | "modified" | "deleted";
			binary: boolean;
			image: boolean;
			minor: boolean;
			requested: boolean;
		}[];
	}[];
	titles: Record<string, string>;
	games: { value: string; label: string }[];
	query: {
		game?: string | undefined;
		kind?: FeedKind | undefined;
		agentOnly?: boolean | undefined;
	};
	error: string | null;
}

const KIND_OPTIONS = [
	{ value: "", label: "All kinds" },
	{ value: "page", label: "Pages" },
	{ value: "goals", label: "Goals" },
	{ value: "moodboard", label: "Mood board" },
	{ value: "idea", label: "Ideas" },
	{ value: "settings", label: "Settings" },
	{ value: "proposal", label: "Proposals" },
	{ value: "note", label: "Notes" },
];

const STATUS = {
	added: { mark: "+", cls: "text-ok", tip: "Added" },
	modified: { mark: "~", cls: "text-amber", tip: "Modified" },
	deleted: { mark: "−", cls: "text-bad", tip: "Deleted" },
} as const;

export function Filters({
	data,
	onChange,
}: {
	data: FeedData;
	onChange: (next: {
		game?: string | undefined;
		kind?: FeedKind | undefined;
		agent?: true | undefined;
	}) => void;
}) {
	const { game, kind, agentOnly } = data.query;
	const emit = (
		patch: Partial<{ game: string; kind: string; agent: boolean }>,
	) => {
		const next = {
			game: patch.game !== undefined ? patch.game : (game ?? ""),
			kind: patch.kind !== undefined ? patch.kind : (kind ?? ""),
			agent: patch.agent !== undefined ? patch.agent : Boolean(agentOnly),
		};
		onChange({
			game: next.game || undefined,
			kind: (next.kind || undefined) as FeedKind | undefined,
			agent: next.agent ? true : undefined,
		});
	};
	return (
		<div className="mb-3 flex flex-wrap items-center gap-2">
			<Select
				aria-label="Game"
				className="w-auto max-w-44"
				value={game ?? ""}
				onChange={(event) => emit({ game: event.target.value })}
				options={[{ value: "", label: "All games" }, ...data.games]}
			/>
			<Select
				aria-label="Kind"
				className="w-auto max-w-36"
				value={kind ?? ""}
				onChange={(event) => emit({ kind: event.target.value })}
				options={KIND_OPTIONS}
			/>
			<Segmented<"all" | "agent">
				label="Who"
				value={agentOnly ? "agent" : "all"}
				onChange={(value) => emit({ agent: value === "agent" })}
				options={[
					{ value: "all", label: "All" },
					{
						value: "agent",
						label: "Agents",
						tip: "Only commits made directly in the checkout",
					},
				]}
			/>
		</div>
	);
}

export function MarkSeenButton({ data }: { data: FeedData }) {
	const router = useRouter();
	return (
		<Button
			tip="Move your last-seen marker to the newest commit"
			disabled={
				!data.head || (data.seenRev === data.head && data.newCount === 0)
			}
			onClick={async () => {
				await markChangesSeen();
				await router.invalidate();
			}}
		>
			<PixelIcon name="check" size={12} />
			Mark all seen
		</Button>
	);
}

function StatusMark({ status }: { status: keyof typeof STATUS }) {
	const s = STATUS[status];
	return (
		<Tip tip={s.tip}>
			<span
				className={cn(
					"w-3 text-center font-mono text-[0.8rem] font-bold",
					s.cls,
				)}
			>
				{s.mark}
			</span>
		</Tip>
	);
}

function RevertButton({
	slug,
	file,
	subject,
}: {
	slug: string;
	file: FeedFile;
	subject: string;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [busy, setBusy] = useState(false);
	const undoAdd = file.status === "added";
	return (
		<>
			<button
				type="button"
				disabled={busy}
				data-tip={
					undoAdd
						? "Delete this page again"
						: "Put the document back to how it was before this commit"
				}
				onClick={async () => {
					const ok = await confirm({
						title: undoAdd ? `Remove ${file.label}?` : `Revert ${file.label}?`,
						detail: (
							<>
								<p>
									{undoAdd
										? "The page is deleted again, as a normal owner save."
										: "Restores it to how it was before this commit, as a normal owner save. Git keeps both versions."}
								</p>
								<p className="mt-1 truncate font-mono text-[0.72rem]">
									{subject}
								</p>
								{!file.latest && !undoAdd ? (
									<p className="mt-1 text-bad">
										Newer changes to this document exist; they are undone too.
									</p>
								) : null}
							</>
						),
						action: undoAdd ? "Remove" : "Revert",
						danger: true,
					});
					if (!ok || !file.revertRev || !file.docId) return;
					setBusy(true);
					try {
						const outcome = await revertDocument({
							data: {
								slug,
								docId: file.docId,
								rev: file.revertRev,
								expectedSha256: file.currentSha256,
							},
						});
						if (toastOutcome(outcome, "Reverted")) await router.invalidate();
					} finally {
						setBusy(false);
					}
				}}
				className="inline-flex h-6 items-center rounded-sm border px-1.5 text-[0.7rem] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
			>
				{undoAdd ? "Undo add" : "Revert"}
			</button>
			{dialog}
		</>
	);
}

function FileRow({
	slug,
	rev,
	file,
	subject,
	pending,
}: {
	slug: string | null;
	rev: string;
	file: {
		path: string;
		label: string;
		status: keyof typeof STATUS;
		binary: boolean;
		image: boolean;
	} & Partial<
		Pick<
			FeedFile,
			| "revertible"
			| "docId"
			| "latest"
			| "revertRev"
			| "currentSha256"
			| "kind"
			| "feedKind"
			| "minor"
			| "slug"
		>
	>;
	subject: string;
	pending?: boolean;
}) {
	const [open, setOpen] = useState(false);
	const full = file as FeedFile;
	return (
		<li className="py-1">
			<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<StatusMark status={file.status} />
				{file.binary ? (
					<Thumb
						path={file.path}
						image={file.image && file.status !== "deleted"}
					/>
				) : null}
				<span
					className="min-w-0 flex-1 truncate text-[0.8rem]"
					title={file.path}
				>
					{file.label}
				</span>
				{!file.binary ? (
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen((value) => !value)}
						className="inline-flex h-6 items-center rounded-sm border px-1.5 text-[0.7rem] text-muted-foreground hover:bg-muted hover:text-foreground"
					>
						{open ? "Hide diff" : "Diff"}
					</button>
				) : null}
				{!pending && slug && full.revertible ? (
					<RevertButton slug={slug} file={full} subject={subject} />
				) : null}
				<span className="hidden sm:inline-flex">
					<Id value={file.path} />
				</span>
			</div>
			{open ? (
				<div className="mt-1.5">
					<FileDiff rev={rev} path={file.path} />
				</div>
			) : null}
		</li>
	);
}

function Boundary({ children, fresh }: { children: string; fresh?: boolean }) {
	return (
		<div
			className={cn(
				"flex items-center gap-2 px-3 py-0.5 font-mono text-[0.62rem] uppercase tracking-wider",
				fresh ? "bg-amber/15 text-foreground" : "text-muted-foreground",
			)}
		>
			<span
				className={cn("h-px flex-1", fresh ? "bg-amber/60" : "bg-border")}
			/>
			{children}
			<span
				className={cn("h-px flex-1", fresh ? "bg-amber/60" : "bg-border")}
			/>
		</div>
	);
}

function CommitRow({
	group,
	commit,
}: {
	group: FeedGroup;
	commit: FeedGroup["commits"][number];
}) {
	const [showMinor, setShowMinor] = useState(false);
	const main = commit.files.filter((file) => !file.minor);
	const minor = commit.files.filter((file) => file.minor);
	return (
		<li
			className={cn("px-3 py-2", commit.isNew && "border-l-2 border-l-amber")}
		>
			<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
				<ActorChip actor={commit.actor} author={commit.authorName} />
				<span className="min-w-0 flex-1 basis-40 truncate font-medium">
					{commit.subject}
				</span>
				<time
					className="text-[0.7rem] text-muted-foreground"
					title={commit.committedAt}
					suppressHydrationWarning
				>
					{relativeTime(commit.committedAt)}
				</time>
				<Id value={commit.sha} short={8} />
			</div>
			<ul className="mt-1 divide-y">
				{main.map((file) => (
					<FileRow
						key={file.path}
						slug={group.slug}
						rev={commit.sha}
						file={file}
						subject={commit.subject}
					/>
				))}
			</ul>
			{minor.length ? (
				<>
					<button
						type="button"
						onClick={() => setShowMinor((value) => !value)}
						className="mt-0.5 text-[0.68rem] text-muted-foreground hover:text-foreground"
					>
						{showMinor ? "Hide" : "Show"} {minor.length} bookkeeping{" "}
						{minor.length === 1 ? "file" : "files"}
					</button>
					{showMinor ? (
						<ul className="mt-1 divide-y">
							{minor.map((file) => (
								<FileRow
									key={file.path}
									slug={group.slug}
									rev={commit.sha}
									file={file}
									subject={commit.subject}
								/>
							))}
						</ul>
					) : null}
				</>
			) : null}
		</li>
	);
}

function GroupCard({ group, title }: { group: FeedGroup; title: string }) {
	const firstOld = group.commits.findIndex((commit) => !commit.isNew);
	return (
		<section className="mb-3 overflow-hidden rounded-md border bg-card">
			<div className="flex items-center gap-2 border-b px-3 py-1.5">
				{group.slug ? (
					<Link
						to="/games/$slug"
						params={{ slug: group.slug }}
						className="min-w-0 truncate font-mono text-[0.8rem] font-bold uppercase tracking-tight hover:text-primary"
					>
						{title}
					</Link>
				) : (
					<span className="font-mono text-[0.8rem] font-bold uppercase tracking-tight">
						{title}
					</span>
				)}
				{group.newCount > 0 ? (
					<span className="rounded-sm bg-amber px-1.5 font-mono text-[0.66rem] font-bold text-black">
						{group.newCount} new
					</span>
				) : null}
				<span className="ml-auto font-mono text-[0.66rem] text-muted-foreground">
					{group.commits.length}{" "}
					{group.commits.length === 1 ? "commit" : "commits"}
				</span>
			</div>
			<ol className="divide-y">
				{group.commits.map((commit, index) => (
					<div key={commit.sha}>
						{index === 0 && commit.isNew ? (
							<Boundary fresh>New since your last visit</Boundary>
						) : null}
						{index === firstOld && index > 0 ? (
							<Boundary>Seen before</Boundary>
						) : null}
						<CommitRow group={group} commit={commit} />
					</div>
				))}
			</ol>
		</section>
	);
}

function PendingCard({ data }: { data: FeedData }) {
	if (data.pending.length === 0) return null;
	return (
		<section className="mb-3 overflow-hidden rounded-md border border-amber/70 bg-card">
			<div className="flex items-center gap-2 border-b bg-amber/15 px-3 py-1.5">
				<span className="rounded-sm bg-amber px-1.5 font-mono text-[0.66rem] font-bold uppercase text-black">
					pending commit
				</span>
				<Tip tip="Saved in the checkout; the committer has not committed them yet. Agents may still be editing.">
					<span className="font-mono text-[0.7rem] text-muted-foreground">
						?
					</span>
				</Tip>
			</div>
			<ul className="divide-y">
				{data.pending.map((entry) => (
					<li key={entry.slug ?? "_"} className="px-3 py-1.5">
						<p className="font-mono text-[0.7rem] uppercase text-muted-foreground">
							{data.titles[entry.slug ?? "_"] ?? entry.slug}
						</p>
						<ul className="divide-y">
							{entry.files.map((file) => (
								<div
									key={file.path}
									className="flex flex-wrap items-center gap-x-2"
								>
									<div className="min-w-0 flex-1">
										<FileRow
											slug={entry.slug}
											rev="pending"
											file={file}
											subject="pending"
											pending
										/>
									</div>
									<span className="font-mono text-[0.62rem] uppercase text-muted-foreground">
										{file.requested ? "owner save" : "checkout edit"}
									</span>
								</div>
							))}
						</ul>
					</li>
				))}
			</ul>
		</section>
	);
}

export function Feed({ data }: { data: FeedData }) {
	if (data.groups.length === 0 && data.pending.length === 0)
		return (
			<Empty
				icon="changes"
				title={
					data.total === 0
						? "No content changes yet"
						: "Nothing matches these filters"
				}
				detail={
					data.total === 0
						? "Commits that touch SlopPipe content paths show up here."
						: undefined
				}
			/>
		);
	return (
		<>
			<PendingCard data={data} />
			{data.groups.map((group) => (
				<GroupCard
					key={group.slug ?? "_"}
					group={group}
					title={data.titles[group.slug ?? "_"] ?? group.slug ?? "Inbox"}
				/>
			))}
		</>
	);
}
