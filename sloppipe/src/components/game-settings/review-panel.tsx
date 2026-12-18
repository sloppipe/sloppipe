import { useState } from "react";
import { PixelIcon } from "#/components/pixel-icons";
import { Button, Tip } from "#/components/ui";
import type { previewGameSettings } from "#/functions/game-settings";
import { DiffLink, InlineOwnerDiff } from "./owner-diff";

// Shown before a settings save that would record documents as "the owner's
// version" while they differ from what the owner last saved (for example
// agent edits made in open mode). Nothing is blessed until the owner
// confirms this exact list; the save carries the list's token.

type Preview = Extract<
	Awaited<ReturnType<typeof previewGameSettings>>,
	{ ok: true }
>;

const REASON: Record<Preview["reason"], string> = {
	"first-save":
		"No owner version of this game yet: every document is recorded as your version.",
	"leaving-open":
		"Leaving open mode records every document as your version, including agent edits made while it was open.",
	locks: "Newly locked documents are recorded as your version as they are now.",
};

export function ReviewPanel({
	slug,
	preview,
	busy,
	onConfirm,
	onCancel,
}: {
	slug: string;
	preview: Preview;
	busy: boolean;
	onConfirm: () => void;
	onCancel: () => void;
}) {
	const [open, setOpen] = useState<string | null>(null);
	const others = preview.records.length - preview.unseen.length;
	return (
		<section
			className="mb-4 rounded-md border-[1.5px] border-amber bg-card"
			data-testid="review-panel"
			aria-label="Review before saving"
		>
			<div className="flex items-center gap-2 border-b px-3 py-1.5">
				<PixelIcon name="eye" size={14} className="text-amber" />
				<h2 className="text-[0.78rem] font-semibold uppercase tracking-wider">
					Becomes your version
				</h2>
				{preview.mode !== preview.nextMode ? (
					<span className="ml-auto font-mono text-[0.68rem] uppercase text-muted-foreground">
						{preview.mode} → {preview.nextMode}
					</span>
				) : null}
			</div>
			<div className="px-3 py-2">
				<p className="mb-2 text-[0.78rem] text-muted-foreground">
					{REASON[preview.reason]}
				</p>
				<ul className="divide-y rounded-sm border">
					{preview.unseen.map((doc) => (
						<li key={doc.id} className="px-2 py-1.5">
							<div className="flex flex-wrap items-center gap-2">
								<span className="min-w-0 flex-1 truncate text-[0.85rem]">
									{doc.title}
									<span className="ml-1.5 font-mono text-[0.64rem] text-muted-foreground">
										{doc.id}
									</span>
								</span>
								<Tip
									tip={
										doc.baseline === null && doc.current !== null
											? "You never saved this document"
											: doc.change === "deleted"
												? "Deleted since your last save: the deletion is recorded"
												: "Differs from your last saved version"
									}
								>
									<span className="font-mono text-[0.62rem] uppercase text-amber">
										{doc.change === "same" ? "unsaved" : doc.change}
									</span>
								</Tip>
								<button
									type="button"
									className="font-mono text-[0.68rem] text-primary hover:underline"
									onClick={() => setOpen(open === doc.id ? null : doc.id)}
								>
									{open === doc.id ? "hide" : "show"}
								</button>
								<DiffLink slug={slug} docId={doc.id} />
							</div>
							{open === doc.id ? (
								<div className="mt-1.5">
									<InlineOwnerDiff slug={slug} docId={doc.id} />
								</div>
							) : null}
						</li>
					))}
				</ul>
				{others > 0 ? (
					<p className="mt-1 text-[0.72rem] text-muted-foreground">
						+{others} unchanged {others === 1 ? "document" : "documents"} stay
						as you saved them.
					</p>
				) : null}
				<div className="mt-2 flex justify-end gap-2">
					<Button onClick={onCancel} disabled={busy}>
						Cancel
					</Button>
					<Button variant="primary" onClick={onConfirm} disabled={busy}>
						Record {preview.unseen.length}
						{preview.recordOnly ? "" : " and save"}
					</Button>
				</div>
			</div>
		</section>
	);
}
