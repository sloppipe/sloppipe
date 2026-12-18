import { useBlocker, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { ContentPage } from "#/components/content-page";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { Segmented } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, PageHeader, Tip } from "#/components/ui";
import { getPageDoc, savePage } from "#/functions/pages";
import { useGame } from "#/lib/game-route";
import {
	ConflictPanel,
	type Draft,
	PageEditor,
	type TheirPage,
} from "./page-editor";
import { type HistoryData, PageHistory } from "./page-history";

// One page: read, edit (explicit save, conflict panel, unsaved-changes guard)
// and history. The draft lives here so switching tabs never loses it.

export type PageView = "read" | "edit" | "history";

export interface PageData {
	pageId: string;
	path: string;
	error: string | null;
	sha256: string | null;
	title: string;
	template: string;
	order: number;
	tags: string[];
	body: string;
}

interface Base extends Draft {
	sha: string | null;
}

const fromPage = (page: {
	sha256: string | null;
	title: string;
	body: string;
	tags: string[];
	order: number;
}): Base => ({
	sha: page.sha256,
	title: page.title,
	body: page.body,
	tags: page.tags,
	order: String(page.order),
});

const same = (a: Draft, b: Draft) =>
	a.title === b.title &&
	a.body === b.body &&
	a.order === b.order &&
	a.tags.join("\n") === b.tags.join("\n");

export function PageScreen({
	slug,
	page,
	history,
	view,
}: {
	slug: string;
	page: PageData;
	history: HistoryData;
	view: PageView;
}) {
	const router = useRouter();
	const navigate = useNavigate();
	const game = useGame();
	const [confirm, dialog] = useConfirm();
	const [base, setBase] = useState<Base>(() => fromPage(page));
	const [draft, setDraft] = useState<Draft>(() => fromPage(page));
	const [saving, setSaving] = useState(false);
	const [conflict, setConflict] = useState<{
		theirs: TheirPage;
		merging: boolean;
	} | null>(null);
	const dirty = !same(draft, base);
	const dirtyRef = useRef(dirty);
	dirtyRef.current = dirty;
	const locked = game.locks.includes(page.pageId);
	const gate = useReviewGate();

	// The file changed on disk (an agent, another tab) and there is nothing of
	// mine to lose: show the new version. With edits, the conflict shows on save.
	// Only reacts to the loader's data changing, never to my own state moving.
	const loaderSha = useRef(page.sha256);
	useEffect(() => {
		if (page.sha256 === loaderSha.current) return;
		loaderSha.current = page.sha256;
		if (page.sha256 !== base.sha && !dirtyRef.current && !conflict) {
			const next = fromPage(page);
			setBase(next);
			setDraft(next);
		}
	}, [page, base.sha, conflict]);

	useBlocker({
		shouldBlockFn: async ({ current, next }) => {
			if (!dirtyRef.current || current.pathname === next.pathname) return false;
			const leave = await confirm({
				title: "Leave without saving?",
				detail: "Your edits to this page are not saved.",
				action: "Leave",
				cancel: "Keep editing",
				danger: true,
			});
			return !leave;
		},
		enableBeforeUnload: () => dirtyRef.current,
	});

	const setView = (next: PageView) =>
		navigate({
			to: "/games/$slug/pages/$pageId",
			params: { slug, pageId: page.pageId },
			search: next === "read" ? {} : { view: next },
			replace: true,
		});

	const save = async (expected: string | null = base.sha) => {
		if (saving) return;
		const order = Number.parseInt(draft.order, 10);
		if (!draft.title.trim()) {
			toastError("A page needs a title");
			return;
		}
		setSaving(true);
		try {
			const outcome = await savePage({
				data: {
					slug,
					pageId: page.pageId,
					title: draft.title,
					body: draft.body,
					tags: draft.tags,
					...(Number.isInteger(order) && String(order) !== base.order
						? { order }
						: {}),
					expectedSha256: expected,
				},
			});
			if (outcome.ok) {
				toastOutcome(outcome, "Saved");
				setBase({ ...draft, sha: outcome.sha256 ?? expected });
				setConflict(null);
				await router.invalidate();
			} else if (outcome.code === "conflict") {
				const theirs = await getPageDoc({
					data: { slug, pageId: page.pageId },
				});
				toastError("This page changed since you opened it");
				setConflict({
					theirs: theirs.found
						? { ...theirs, found: true }
						: {
								found: false,
								sha256: null,
								title: "",
								body: "",
								tags: [],
								order: 0,
							},
					merging: false,
				});
			} else toastOutcome(outcome, "Saved");
		} finally {
			setSaving(false);
		}
	};

	// Ctrl/Cmd+S saves from anywhere on the edit tab (the editor handles its own textarea).
	const saveRef = useRef(save);
	saveRef.current = save;
	const blockedRef = useRef(gate.blocked);
	blockedRef.current = gate.blocked;
	useEffect(() => {
		if (view !== "edit") return;
		const onKey = (event: KeyboardEvent) => {
			if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
				event.preventDefault();
				if (!blockedRef.current) void saveRef.current();
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [view]);

	const adopt = (theirs: TheirPage) => {
		const next = fromPage(theirs);
		setBase(next);
		return next;
	};

	return (
		<>
			<PageHeader icon="page" title={page.title}>
				{locked ? (
					<Tip tip="Locked: agents may only read it">
						<PixelIcon
							name="lock"
							size={14}
							className="text-muted-foreground"
						/>
					</Tip>
				) : null}
				{dirty ? (
					<Tip tip="Unsaved changes">
						<span
							className="size-2 rounded-full bg-amber"
							role="img"
							aria-label="Unsaved changes"
						/>
					</Tip>
				) : null}
				<Segmented<PageView>
					label="Page view"
					value={view}
					onChange={setView}
					options={[
						{ value: "read", label: "Read" },
						{ value: "edit", label: "Edit" },
						{
							value: "history",
							label: history.pending ? "History •" : "History",
							tip: history.pending
								? "Has changes not yet committed"
								: "Git history of this page",
						},
					]}
				/>
			</PageHeader>
			{page.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{page.error}</p>
			) : null}
			{view === "read" ? (
				<ContentPage
					path={page.path}
					markdown
					body={page.body}
					frontMatter={{ template: page.template, order: page.order }}
				/>
			) : null}
			{view === "edit" ? (
				<>
					{conflict ? (
						<ConflictPanel
							mine={draft}
							theirs={conflict.theirs}
							merging={conflict.merging}
							busy={saving}
							onKeepMine={() => save(conflict.theirs.sha256)}
							onTakeTheirs={() => {
								const next = adopt(conflict.theirs);
								setDraft(next);
								setConflict(null);
								void router.invalidate();
							}}
							onMerge={() => {
								adopt(conflict.theirs);
								setConflict({ ...conflict, merging: true });
							}}
							onDismiss={() => setConflict(null)}
						/>
					) : null}
					<PageEditor
						draft={draft}
						onChange={setDraft}
						path={page.path}
						template={page.template}
						onSave={() => {
							if (!gate.blocked) void save();
						}}
						disabled={saving || gate.blocked}
					/>
					<div className="sticky bottom-[calc(3.25rem+env(safe-area-inset-bottom))] z-10 -mx-3 mt-3 flex items-center gap-2 border-t bg-card/95 px-3 py-2 backdrop-blur md:bottom-0 md:mx-0 md:rounded-md md:border">
						<Button
							variant="primary"
							disabled={saving || !dirty || gate.blocked}
							onClick={() => void save()}
							tip={
								gate.blocked
									? gate.tip
									: "Save (Ctrl+S): each save becomes a commit"
							}
						>
							{saving ? "Saving…" : "Save"}
						</Button>
						<Button
							disabled={saving || !dirty}
							onClick={async () => {
								const ok = await confirm({
									title: "Discard your edits?",
									action: "Discard",
									danger: true,
								});
								if (ok) {
									setDraft(base);
									setConflict(null);
								}
							}}
						>
							Discard
						</Button>
						<span className="ml-auto font-mono text-[0.68rem] text-muted-foreground">
							{dirty ? "unsaved" : "saved"}
						</span>
					</div>
				</>
			) : null}
			{view === "history" ? (
				<PageHistory
					slug={slug}
					pageId={page.pageId}
					history={history}
					currentSha256={page.sha256}
				/>
			) : null}
			{dialog}
		</>
	);
}
