import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ActorChip } from "#/components/changes/actor-chip";
import { FileDiff } from "#/components/changes/file-diff";
import { useConfirm } from "#/components/confirm-dialog";
import { useReviewGate } from "#/components/review-gate";
import { toastOutcome } from "#/components/toast";
import { Empty, Id, relativeTime } from "#/components/ui";
import { revertDocument } from "#/functions/pages";
import type { Actor } from "#/server/changes/classify";

// A page's git history: pending (uncommitted) changes first, then each commit
// with who made it, a diff against the previous revision and revert.

export interface HistoryData {
	path: string | null;
	entries: {
		sha: string;
		parent: string | null;
		subject: string;
		authorName: string;
		committedAt: string;
		status: "added" | "modified" | "deleted";
		actor: Actor;
	}[];
	pending: {
		requested: boolean;
		status: "added" | "modified" | "deleted";
	} | null;
	error: string | null;
}

export function PageHistory({
	slug,
	pageId,
	history,
	currentSha256,
}: {
	slug: string;
	pageId: string;
	history: HistoryData;
	currentSha256: string | null;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [open, setOpen] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const gate = useReviewGate();
	const path = history.path;
	if (!path) return null;
	if (history.entries.length === 0 && !history.pending)
		return (
			<Empty
				icon="history"
				title="No history yet"
				detail={history.error ?? "Nothing has been committed for this page."}
			/>
		);
	const toggle = (key: string) =>
		setOpen((value) => (value === key ? null : key));
	return (
		<>
			{history.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{history.error}</p>
			) : null}
			<ol className="divide-y rounded-md border bg-card">
				{history.pending ? (
					<li className="border-l-2 border-l-amber px-3 py-2">
						<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
							<span className="rounded-sm bg-amber px-1.5 font-mono text-[0.62rem] font-bold uppercase leading-4 text-black">
								pending commit
							</span>
							<span className="min-w-0 flex-1 basis-40 truncate text-muted-foreground">
								{history.pending.requested
									? "Saved here; waiting for the committer"
									: "Changed in the checkout; not committed yet"}
							</span>
							<DiffToggle
								open={open === "pending"}
								onClick={() => toggle("pending")}
							/>
						</div>
						{open === "pending" ? (
							<div className="mt-1.5">
								<FileDiff
									rev="pending"
									path={path}
									beforeLabel="last commit"
									afterLabel="pending"
								/>
							</div>
						) : null}
					</li>
				) : null}
				{history.entries.map((entry, index) => {
					const isCurrent = index === 0 && !history.pending;
					return (
						<li key={entry.sha} className="px-3 py-2">
							<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
								<ActorChip actor={entry.actor} author={entry.authorName} />
								<span className="min-w-0 flex-1 basis-40 truncate font-medium">
									{entry.subject}
								</span>
								<time
									className="text-[0.7rem] text-muted-foreground"
									title={entry.committedAt}
									suppressHydrationWarning
								>
									{relativeTime(entry.committedAt)}
								</time>
								<Id value={entry.sha} short={8} />
							</div>
							<div className="mt-1 flex flex-wrap items-center gap-2">
								<DiffToggle
									open={open === entry.sha}
									onClick={() => toggle(entry.sha)}
								/>
								<button
									type="button"
									disabled={busy || isCurrent || gate.blocked}
									data-tip={
										gate.blocked
											? gate.tip
											: isCurrent
												? "This is the current version"
												: "Put the page back to this version, as a new save"
									}
									onClick={async () => {
										const ok = await confirm({
											title: "Revert to this version?",
											detail: (
												<>
													<p>
														The page goes back to how it was after this commit,
														as a normal owner save. Git keeps every version.
													</p>
													<p className="mt-1 truncate font-mono text-[0.72rem]">
														{entry.subject}
													</p>
												</>
											),
											action: "Revert",
											danger: true,
										});
										if (!ok) return;
										setBusy(true);
										try {
											const outcome = await revertDocument({
												data: {
													slug,
													docId: pageId,
													rev: entry.sha,
													expectedSha256: currentSha256,
												},
											});
											if (toastOutcome(outcome, "Reverted"))
												await router.invalidate();
										} finally {
											setBusy(false);
										}
									}}
									className="inline-flex h-6 items-center rounded-sm border px-1.5 text-[0.7rem] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
								>
									Revert to this version
								</button>
							</div>
							{open === entry.sha ? (
								<div className="mt-1.5">
									<FileDiff
										rev={entry.sha}
										path={path}
										beforeLabel="previous"
										afterLabel={entry.sha.slice(0, 8)}
									/>
								</div>
							) : null}
						</li>
					);
				})}
			</ol>
			{dialog}
		</>
	);
}

function DiffToggle({ open, onClick }: { open: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			aria-expanded={open}
			onClick={onClick}
			className="inline-flex h-6 items-center rounded-sm border px-1.5 text-[0.7rem] text-muted-foreground hover:bg-muted hover:text-foreground"
		>
			{open ? "Hide diff" : "Diff"}
		</button>
	);
}
