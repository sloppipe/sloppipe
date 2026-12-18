import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import {
	FEEDBACK_STATUS,
	firstLine,
	STATUS_CLASS,
	STATUS_TIP,
} from "#/components/feedback/model";
import { PlaytestLinks } from "#/components/feedback/playtest-links";
import { QuickFeedback } from "#/components/feedback/quick-feedback";
import { Stars } from "#/components/feedback/stars";
import { Select, TextInput } from "#/components/form";
import { clickSelect } from "#/components/inbox/select";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { Segmented } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Empty, relativeTime, Tip } from "#/components/ui";
import { bulkEditFeedback, getFeedback } from "#/functions/feedback";
import { getPlaytestLinks } from "#/functions/playtest";
import { cn } from "#/lib/utils";

// Area F: playtest feedback for one game (content/games/<slug>/feedback/).
// Entries: filters, bulk triage (status, milestone, tag) with shift-click
// range select. Links: shareable playtest links and their response counts.

type Show = "active" | "all" | (typeof FEEDBACK_STATUS)[number];

export const Route = createFileRoute("/_app/games/$slug/feedback/")({
	validateSearch: (search: Record<string, unknown>): { tab?: "links" } =>
		search.tab === "links" ? { tab: "links" } : {},
	loader: async ({ params }) => {
		const [feedback, links] = await Promise.all([
			getFeedback({ data: { slug: params.slug } }),
			getPlaytestLinks({ data: { slug: params.slug } }),
		]);
		return { feedback, links };
	},
	component: FeedbackScreen,
});

function FeedbackScreen() {
	const { slug } = Route.useParams();
	const { tab } = Route.useSearch();
	const navigate = Route.useNavigate();
	const { feedback, links } = Route.useLoaderData();
	const [adding, setAdding] = useState(false);
	const gate = useReviewGate();
	const view = tab ?? "entries";
	return (
		<>
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<Segmented
					label="View"
					value={view}
					onChange={(value) =>
						navigate({
							search: { tab: value === "links" ? "links" : undefined },
						})
					}
					options={[
						{
							value: "entries",
							label: `Entries${feedback.counts.open ? ` · ${feedback.counts.open}` : ""}`,
							tip: "Open and triaged count",
						},
						{
							value: "links",
							label: `Links${links.links.length ? ` · ${links.links.filter((l) => l.state === "active").length}` : ""}`,
							tip: "Shareable playtest links (active count)",
						},
					]}
				/>
				<span className="flex-1" />
				{view === "entries" ? (
					<Button
						variant={adding ? "ghost" : "default"}
						disabled={gate.blocked}
						onClick={() => setAdding(!adding)}
					>
						<PixelIcon name={adding ? "cross" : "plus"} size={10} />
						Feedback
					</Button>
				) : null}
			</div>
			{view === "links" ? (
				<PlaytestLinks
					slug={slug}
					links={links.links}
					publicOrigin={links.publicOrigin}
					builds={feedback.builds}
				/>
			) : (
				<>
					{adding ? (
						<div className="mb-3 rounded-md border bg-card p-2">
							<QuickFeedback slug={slug} autoFocus />
						</div>
					) : null}
					<Entries slug={slug} data={feedback} blocked={gate.blocked} />
				</>
			)}
		</>
	);
}

type FeedbackData = Awaited<ReturnType<typeof getFeedback>>;

function Entries({
	slug,
	data,
	blocked,
}: {
	slug: string;
	data: FeedbackData;
	blocked: boolean;
}) {
	const router = useRouter();
	const [show, setShow] = useState<Show>("active");
	const [tag, setTag] = useState("");
	const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
	const anchor = useRef<number | null>(null);
	const [newTag, setNewTag] = useState("");
	const [busy, setBusy] = useState(false);
	const tags = useMemo(
		() => [...new Set(data.entries.flatMap((e) => e.tags))].sort(),
		[data.entries],
	);
	const list = data.entries.filter(
		(e) =>
			(show === "all" ||
				(show === "active"
					? e.status === "open" || e.status === "triaged"
					: e.status === show)) &&
			(!tag || e.tags.includes(tag)),
	);
	const ids = list.map((e) => e.id);
	const chosen = ids.filter((id) => selected.has(id));

	const apply = async (patch: {
		status?: (typeof FEEDBACK_STATUS)[number];
		milestone?: string | null;
		addTags?: string[];
	}) => {
		if (!chosen.length || busy) return;
		setBusy(true);
		try {
			const outcome = await bulkEditFeedback({
				data: { slug, ids: chosen, patch },
			});
			if (toastOutcome(outcome, `Updated ${chosen.length}`)) {
				setSelected(new Set());
				anchor.current = null;
				setNewTag("");
				await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const counts = data.counts.byStatus as Record<string, number>;
	return (
		<>
			<div className="mb-2 flex flex-wrap items-center gap-2">
				<Select
					aria-label="Show"
					value={show}
					className="w-auto"
					onChange={(event) => {
						setShow(event.target.value as Show);
						setSelected(new Set());
					}}
					options={[
						{ value: "active", label: `To do (${data.counts.open})` },
						{ value: "all", label: `All (${data.counts.total})` },
						...FEEDBACK_STATUS.map((s) => ({
							value: s,
							label: `${s} (${counts[s] ?? 0})`,
						})),
					]}
				/>
				{tags.length ? (
					<Select
						aria-label="Tag"
						value={tag}
						className="w-auto"
						onChange={(event) => setTag(event.target.value)}
						options={[
							{ value: "", label: "any tag" },
							...tags.map((t) => ({ value: t, label: t })),
						]}
					/>
				) : null}
				{list.length ? (
					<label className="ml-auto inline-flex items-center gap-1 text-[0.72rem] text-muted-foreground">
						<input
							type="checkbox"
							className="size-4 accent-[var(--primary)]"
							checked={chosen.length === list.length}
							onChange={(event) =>
								setSelected(new Set(event.target.checked ? ids : []))
							}
						/>
						all
					</label>
				) : null}
			</div>
			{chosen.length ? (
				<div
					className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-1.5 rounded-md border-[1.5px] border-border-strong bg-card px-2 py-1.5 shadow-[3px_3px_0_var(--shadow-hard)]"
					data-testid="bulk-bar"
				>
					<span className="font-mono text-[0.72rem]">{chosen.length}</span>
					<Select
						aria-label="Set status"
						value=""
						className="w-auto"
						disabled={busy || blocked}
						onChange={(event) => {
							const value = event.target.value;
							if (value)
								apply({ status: value as (typeof FEEDBACK_STATUS)[number] });
						}}
						options={[
							{ value: "", label: "status…" },
							...FEEDBACK_STATUS.map((s) => ({ value: s, label: s })),
						]}
					/>
					<Select
						aria-label="Link a milestone"
						value=""
						className="w-auto max-w-40"
						disabled={busy || blocked || !data.milestones.length}
						onChange={(event) => {
							const value = event.target.value;
							if (value) apply({ milestone: value === "-" ? null : value });
						}}
						options={[
							{ value: "", label: "milestone…" },
							{ value: "-", label: "none" },
							...data.milestones.map((m) => ({
								value: m.id,
								label: `${m.id} · ${m.title}`,
							})),
						]}
					/>
					<span className="inline-flex items-center gap-1">
						<TextInput
							value={newTag}
							aria-label="Add a tag"
							placeholder="tag"
							className="w-24"
							maxLength={80}
							onChange={(event) => setNewTag(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && newTag.trim())
									apply({ addTags: [newTag.trim()] });
							}}
						/>
						<Button
							disabled={busy || blocked || !newTag.trim()}
							onClick={() => apply({ addTags: [newTag.trim()] })}
						>
							Tag
						</Button>
					</span>
				</div>
			) : null}
			{list.length ? (
				<ul
					className="divide-y rounded-md border bg-card"
					data-testid="feedback-list"
				>
					{list.map((entry, index) => (
						<li
							key={entry.id}
							data-feedback={entry.id}
							className={cn(
								"flex items-stretch gap-1",
								selected.has(entry.id) && "bg-accent",
							)}
						>
							<label className="flex w-10 shrink-0 cursor-pointer items-center justify-center md:w-8">
								<input
									type="checkbox"
									aria-label={`Select ${firstLine(entry.text, 40)}`}
									checked={selected.has(entry.id)}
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
								to="/games/$slug/feedback/$feedbackId"
								params={{ slug, feedbackId: entry.id }}
								className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 pr-2"
							>
								<span className="line-clamp-2 text-[0.84rem]">
									{firstLine(entry.text)}
								</span>
								<span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[0.68rem] text-muted-foreground">
									<Tip tip={STATUS_TIP[entry.status as "open"] ?? entry.status}>
										<span
											className={cn(
												"rounded-sm border px-1 font-mono text-[0.6rem] uppercase",
												STATUS_CLASS[entry.status],
											)}
										>
											{entry.status}
										</span>
									</Tip>
									<Stars value={entry.rating} size={9} />
									<span className="max-w-32 truncate">
										{entry.who}
										{entry.source === "link" && entry.link
											? ` · ${entry.link}`
											: entry.source === "agent"
												? " · agent"
												: ""}
									</span>
									{entry.milestone ? (
										<span className="font-mono">{entry.milestone}</span>
									) : null}
									{entry.tags.map((t) => (
										<span key={t} className="rounded-sm bg-muted px-1">
											{t}
										</span>
									))}
									{entry.attachments.length ? (
										<PixelIcon name="camera" size={10} />
									) : null}
									<time suppressHydrationWarning className="ml-auto">
										{relativeTime(entry.created)}
									</time>
								</span>
							</Link>
						</li>
					))}
				</ul>
			) : (
				<Empty
					icon="chat"
					title={data.entries.length ? "Nothing here" : "No feedback yet"}
				/>
			)}
		</>
	);
}
