import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { Field, Select, TextInput } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { toastOutcome } from "#/components/toast";
import { Button, Empty, Id, Tip } from "#/components/ui";
import { createPage, deletePage, reorderPages } from "#/functions/pages";
import { useGame } from "#/lib/game-route";
import { cn } from "#/lib/utils";
import { movePage, moveTo } from "#/server/pages/sections";
import { pageIdError, suggestPageId } from "./ids";

// The pages of one game in their defined order: reorder (drag on a pointer
// device, up/down buttons on a phone), delete, lock state (read from the game
// layout), quiet chips for standard sections that are still missing, and an
// add-page form for any template.

interface PageRow {
	id: string;
	title: string;
	template: string;
	order: number;
	sha256: string;
}
interface TemplateRow {
	id: string;
	title: string;
}

export function PagesList({
	slug,
	pages,
	templates,
	missing,
}: {
	slug: string;
	pages: PageRow[];
	templates: TemplateRow[];
	missing: TemplateRow[];
}) {
	const router = useRouter();
	const navigate = useNavigate();
	const { locks } = useGame();
	const gate = useReviewGate();
	const [confirm, dialog] = useConfirm();
	const [ids, setIds] = useState(() => pages.map((page) => page.id));
	const [busy, setBusy] = useState(false);
	const [adding, setAdding] = useState(false);
	const dragging = useRef<{ id: string; start: string[] } | null>(null);
	const byId = new Map(pages.map((page) => [page.id, page]));

	useEffect(() => setIds(pages.map((page) => page.id)), [pages]);

	const reorder = async (next: string[], previous: string[]) => {
		if (next.join() === previous.join()) return;
		setIds(next);
		setBusy(true);
		try {
			const outcome = await reorderPages({ data: { slug, pageIds: next } });
			if (!toastOutcome(outcome, "Order saved")) setIds(previous);
			await router.invalidate();
		} finally {
			setBusy(false);
		}
	};

	const open = (pageId: string) =>
		navigate({
			to: "/games/$slug/pages/$pageId",
			params: { slug, pageId },
			search: { view: "edit" },
		});

	const addFromTemplate = async (template: string) => {
		setBusy(true);
		try {
			const outcome = await createPage({ data: { slug, template } });
			if (toastOutcome(outcome, "Page added")) {
				await router.invalidate();
				await open(template);
			}
		} finally {
			setBusy(false);
		}
	};

	const remove = async (id: string) => {
		const page = byId.get(id);
		if (!page) return;
		const ok = await confirm({
			title: `Delete page "${page.title}"?`,
			detail: "Its history stays in git; you can bring it back from there.",
			action: "Delete",
			danger: true,
		});
		if (!ok) return;
		setBusy(true);
		try {
			const outcome = await deletePage({
				data: { slug, pageId: id, expectedSha256: page.sha256 },
			});
			if (toastOutcome(outcome, "Page deleted")) await router.invalidate();
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<div className="mb-2 flex flex-wrap items-center gap-2">
				<Button
					variant="primary"
					disabled={gate.blocked}
					{...(gate.blocked ? { tip: gate.tip } : {})}
					onClick={() => setAdding((value) => !value)}
				>
					<PixelIcon name="plus" size={12} />
					Add page
				</Button>
				{missing.length ? (
					<ul
						className="flex flex-wrap items-center gap-1"
						aria-label="Missing sections"
					>
						{missing.map((template) => (
							<li key={template.id}>
								<button
									type="button"
									disabled={busy || gate.blocked}
									data-tip={
										gate.blocked
											? gate.tip
											: `Add the ${template.title} page from its template`
									}
									onClick={() => addFromTemplate(template.id)}
									className="inline-flex h-6 items-center gap-1 rounded-sm border border-dashed px-1.5 text-[0.7rem] text-muted-foreground hover:border-primary hover:text-primary disabled:opacity-50"
								>
									<PixelIcon name="plus" size={10} />
									{template.title}
								</button>
							</li>
						))}
					</ul>
				) : null}
			</div>
			{adding ? (
				<AddPage
					slug={slug}
					templates={templates}
					taken={new Set(pages.map((page) => page.id))}
					onDone={async (pageId) => {
						setAdding(false);
						await router.invalidate();
						await open(pageId);
					}}
				/>
			) : null}
			{ids.length === 0 ? (
				<Empty
					icon="page"
					title="No design pages yet"
					detail="Add one from a template."
				/>
			) : (
				<ol className="divide-y rounded-md border bg-card">
					{ids.map((id, index) => {
						const page = byId.get(id);
						if (!page) return null;
						return (
							<li
								key={id}
								onDragEnter={() => {
									const drag = dragging.current;
									if (drag && drag.id !== id)
										setIds((prev) => moveTo(prev, drag.id, prev.indexOf(id)));
								}}
								onDragOver={(event) =>
									dragging.current && event.preventDefault()
								}
								className={cn(
									"flex items-center gap-1.5 px-2 py-1.5",
									dragging.current?.id === id && "opacity-50",
								)}
							>
								<span
									role="img"
									aria-label={`Drag ${page.title} to reorder`}
									data-tip="Drag to reorder"
									draggable={!gate.blocked}
									onDragStart={(event) => {
										dragging.current = { id, start: ids };
										event.dataTransfer.effectAllowed = "move";
										event.dataTransfer.setData("text/plain", id);
										const row = event.currentTarget.closest("li");
										if (row) event.dataTransfer.setDragImage(row, 16, 12);
									}}
									onDragEnd={() => {
										const drag = dragging.current;
										dragging.current = null;
										if (drag) void reorder(ids, drag.start);
									}}
									className="hidden size-6 shrink-0 cursor-grab items-center justify-center text-muted-foreground md:inline-flex"
								>
									<span className="font-mono text-[0.8rem] leading-none">
										⠿
									</span>
								</span>
								<span className="flex shrink-0 flex-col md:hidden">
									<MoveButton
										label={`Move ${page.title} up`}
										disabled={busy || gate.blocked || index === 0}
										onClick={() => reorder(movePage(ids, id, -1), ids)}
										up
									/>
									<MoveButton
										label={`Move ${page.title} down`}
										disabled={busy || gate.blocked || index === ids.length - 1}
										onClick={() => reorder(movePage(ids, id, 1), ids)}
									/>
								</span>
								<div className="min-w-0 flex-1">
									<Link
										to="/games/$slug/pages/$pageId"
										params={{ slug, pageId: id }}
										className="block truncate font-medium hover:text-primary"
									>
										{page.title}
									</Link>
									<div className="flex min-w-0 items-center gap-1.5">
										<Id value={id} />
										<span className="shrink-0 rounded-sm bg-muted px-1 font-mono text-[0.62rem] text-muted-foreground">
											{page.template}
										</span>
									</div>
								</div>
								{locks.includes(id) ? (
									<Tip tip="Locked: agents may only read it">
										<PixelIcon
											name="lock"
											size={12}
											className="text-muted-foreground"
										/>
									</Tip>
								) : null}
								<button
									type="button"
									aria-label={`Edit ${page.title}`}
									data-tip="Edit"
									onClick={() => open(id)}
									className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
								>
									<PixelIcon name="edit" size={14} />
								</button>
								<button
									type="button"
									aria-label={`Delete ${page.title}`}
									data-tip={gate.blocked ? gate.tip : "Delete"}
									disabled={busy || gate.blocked}
									onClick={() => remove(id)}
									className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-bad disabled:opacity-50"
								>
									<PixelIcon name="trash" size={14} />
								</button>
							</li>
						);
					})}
				</ol>
			)}
			{dialog}
		</>
	);
}

function MoveButton({
	label,
	disabled,
	onClick,
	up,
}: {
	label: string;
	disabled: boolean;
	onClick: () => void;
	up?: boolean;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			disabled={disabled}
			onClick={onClick}
			className="inline-flex h-4 w-7 items-center justify-center text-[0.7rem] leading-none text-muted-foreground hover:text-foreground disabled:opacity-30"
		>
			{up ? "▲" : "▼"}
		</button>
	);
}

function AddPage({
	slug,
	templates,
	taken,
	onDone,
}: {
	slug: string;
	templates: TemplateRow[];
	taken: ReadonlySet<string>;
	onDone: (pageId: string) => void | Promise<void>;
}) {
	const [template, setTemplate] = useState("free");
	const [title, setTitle] = useState("");
	const [id, setId] = useState("");
	const [busy, setBusy] = useState(false);
	const suggested = suggestPageId(template, title, taken);
	const finalId = id || suggested;
	const error = finalId
		? pageIdError(finalId, taken)
		: "A free page needs a title or an id";
	return (
		<form
			className="mb-3 flex flex-col gap-2 rounded-md border bg-card p-3"
			onSubmit={async (event) => {
				event.preventDefault();
				if (error) return;
				setBusy(true);
				try {
					const outcome = await createPage({
						data: {
							slug,
							template,
							pageId: finalId,
							...(title.trim() ? { title: title.trim() } : {}),
						},
					});
					if (toastOutcome(outcome, "Page added")) await onDone(finalId);
				} finally {
					setBusy(false);
				}
			}}
		>
			<Field label="Template">
				<Select
					value={template}
					onChange={(event) => setTemplate(event.target.value)}
					options={templates.map((t) => ({ value: t.id, label: t.title }))}
				/>
			</Field>
			<Field label="Title" tip="Defaults to the template's title">
				<TextInput
					value={title}
					onChange={(event) => setTitle(event.target.value)}
				/>
			</Field>
			<Field
				label="Id"
				tip="The stable file name; it never changes after creation"
			>
				<TextInput
					value={id}
					placeholder={suggested}
					onChange={(event) => setId(event.target.value.toLowerCase())}
					className="font-mono"
				/>
			</Field>
			<div className="flex items-center gap-2">
				<Button
					type="submit"
					variant="primary"
					disabled={busy || error !== null}
				>
					Add
				</Button>
				{error && finalId ? (
					<span className="text-[0.75rem] text-bad">{error}</span>
				) : null}
			</div>
		</form>
	);
}
