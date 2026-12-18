import { Link, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { PixelIcon } from "#/components/pixel-icons";
import { Tag } from "#/components/segmented";
import { toastError, toastOk } from "#/components/toast";
import { Button, relativeTime, Tip } from "#/components/ui";
import { bulkIdeas } from "#/functions/inbox";
import type { BulkOp } from "#/server/inbox/bulk";
import type { InboxIdea } from "#/server/inbox/shape";
import { fileUrl } from "../moodboard/media";
import { clickSelect } from "./select";

// The inbox list: newest first, thumbnails, multi-select (shift-click for a
// range) with bulk archive and bulk tag.

const STATUS_TIP: Record<string, string> = {
	new: "New: not looked at yet",
	kept: "Kept: worth coming back to",
	promoted: "Promoted to a game concept",
	archived: "Archived",
};

export function IdeaList({ ideas }: { ideas: InboxIdea[] }) {
	const router = useRouter();
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
	const anchor = useRef<number | null>(null);
	const [tagging, setTagging] = useState(false);
	const [tagDraft, setTagDraft] = useState("");
	const [busy, setBusy] = useState(false);
	const [confirm, dialog] = useConfirm();
	const ids = ideas.map((idea) => idea.id);
	const chosen = ideas.filter((idea) => selected.has(idea.id));
	const allArchived =
		chosen.length > 0 && chosen.every((i) => i.status === "archived");

	const run = async (op: BulkOp, done: string) => {
		if (!chosen.length || busy) return;
		setBusy(true);
		try {
			const result = await bulkIdeas({
				data: { ids: chosen.map((idea) => idea.id), op },
			});
			const problems = [
				...result.failed.map((item) => `${item.id}: ${item.error}`),
				...result.skipped.map((item) => `${item.id}: ${item.reason}`),
			];
			if (result.changed.length) toastOk(`${done} (${result.changed.length})`);
			else if (!problems.length) toastOk("Nothing to change");
			for (const problem of problems) toastError(problem);
			setSelected(new Set());
			anchor.current = null;
			setTagging(false);
			setTagDraft("");
			await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const archive = async () => {
		if (allArchived) return run({ kind: "unarchive" }, "Restored");
		const ok = await confirm({
			title: `Archive ${chosen.length} idea${chosen.length === 1 ? "" : "s"}?`,
			detail: "They move out of the active list; the files stay in the repo.",
			action: "Archive",
		});
		if (ok) await run({ kind: "archive" }, "Archived");
	};

	const remove = async () => {
		const many =
			chosen.length === 1 ? "this idea" : `these ${chosen.length} ideas`;
		const ok = await confirm({
			title: `Delete ${chosen.length} idea${chosen.length === 1 ? "" : "s"}?`,
			detail: `Deletes ${many} and ${chosen.length === 1 ? "its" : "their"} attached files from the repo. Git keeps the history. Ideas promoted to a concept are refused.`,
			action: "Delete",
			danger: true,
		});
		if (ok) await run({ kind: "delete" }, "Deleted");
	};

	const addTags = () => {
		const tags = tagDraft
			.split(/[,\s]+/)
			.map((tag) => tag.trim())
			.filter(Boolean);
		if (tags.length) void run({ kind: "tag", tags }, "Tagged");
	};

	return (
		<>
			{dialog}
			{chosen.length ? (
				<div className="sticky top-11 z-10 mb-2 flex flex-wrap items-center gap-1.5 rounded-md border bg-card px-2 py-1.5 shadow-[2px_2px_0_var(--shadow-hard)] md:top-2">
					<span className="font-mono text-[0.75rem]">
						{chosen.length} selected
					</span>
					<Button onClick={() => void archive()} disabled={busy}>
						{allArchived ? "Restore" : "Archive"}
					</Button>
					{tagging ? (
						<form
							className="flex items-center gap-1"
							onSubmit={(event) => {
								event.preventDefault();
								addTags();
							}}
						>
							<input
								aria-label="Tags to add"
								// biome-ignore lint/a11y/noAutofocus: opened by the Tag button
								autoFocus
								value={tagDraft}
								onChange={(event) => setTagDraft(event.target.value)}
								placeholder="tag, tag"
								className="h-7 w-32 rounded-sm border bg-background px-2 text-[0.8rem] outline-none focus:border-ring"
							/>
							<Button type="submit" variant="primary" disabled={busy}>
								Add
							</Button>
						</form>
					) : (
						<Button onClick={() => setTagging(true)} disabled={busy}>
							<PixelIcon name="plus" size={12} />
							Tag
						</Button>
					)}
					<Button
						variant="danger"
						onClick={() => void remove()}
						disabled={busy}
						tip="Delete the selected ideas and their files"
					>
						<PixelIcon name="trash" size={12} />
						Delete
					</Button>
					<div className="ml-auto">
						<Button
							variant="ghost"
							onClick={() => {
								setSelected(new Set());
								anchor.current = null;
							}}
						>
							Clear
						</Button>
					</div>
				</div>
			) : null}
			<ul className="divide-y rounded-md border bg-card" data-testid="ideas">
				{ideas.map((idea, index) => (
					<li
						key={idea.id}
						data-idea={idea.id}
						className={`flex items-stretch gap-1 ${idea.status === "archived" ? "opacity-70" : ""} ${selected.has(idea.id) ? "bg-accent" : ""}`}
					>
						<label className="flex w-10 shrink-0 cursor-pointer items-center justify-center md:w-8">
							<input
								type="checkbox"
								aria-label={`Select ${idea.title}`}
								checked={selected.has(idea.id)}
								onChange={() => {}}
								onClick={(event) => {
									setSelected(
										clickSelect(
											ids,
											selected,
											index,
											anchor.current,
											event.shiftKey,
										),
									);
									anchor.current = index;
								}}
								className="size-4 accent-[var(--primary)]"
							/>
						</label>
						<Link
							to="/inbox/$id"
							params={{ id: idea.id }}
							className="flex min-w-0 flex-1 items-center gap-2 py-2 pr-2"
						>
							{idea.thumbs.length ? (
								<span className="flex shrink-0 -space-x-2">
									{idea.thumbs.map((file) => (
										<img
											key={file}
											src={fileUrl(file)}
											alt=""
											loading="lazy"
											decoding="async"
											className="size-11 rounded-sm border bg-muted object-cover"
										/>
									))}
								</span>
							) : null}
							<span className="min-w-0 flex-1">
								<span className="block truncate font-medium">{idea.title}</span>
								{idea.excerpt && idea.excerpt !== idea.title ? (
									<span className="block truncate text-[0.75rem] text-muted-foreground">
										{idea.excerpt}
									</span>
								) : null}
								<span className="mt-0.5 flex flex-wrap items-center gap-1">
									<Tip tip={STATUS_TIP[idea.status] ?? idea.status}>
										<span className="font-mono text-[0.62rem] uppercase text-muted-foreground">
											{idea.status}
										</span>
									</Tip>
									{idea.concept ? (
										<span className="font-mono text-[0.66rem] text-primary">
											→ {idea.concept}
										</span>
									) : null}
									{idea.tags.map((tag) => (
										<Tag key={tag}>{tag}</Tag>
									))}
									{idea.attachments.length > idea.thumbs.length ||
									(!idea.thumbs.length && idea.attachments.length) ? (
										<span className="font-mono text-[0.62rem] text-muted-foreground">
											{idea.attachments.length} file
											{idea.attachments.length === 1 ? "" : "s"}
										</span>
									) : null}
									{idea.links.length ? (
										<span className="font-mono text-[0.62rem] text-muted-foreground">
											{idea.links.length} link
											{idea.links.length === 1 ? "" : "s"}
										</span>
									) : null}
									{idea.error ? (
										<span className="text-[0.7rem] text-bad">{idea.error}</span>
									) : null}
								</span>
							</span>
							<time
								className="shrink-0 self-start pt-0.5 text-[0.72rem] text-muted-foreground"
								suppressHydrationWarning
							>
								{relativeTime(idea.created)}
							</time>
						</Link>
					</li>
				))}
			</ul>
		</>
	);
}
