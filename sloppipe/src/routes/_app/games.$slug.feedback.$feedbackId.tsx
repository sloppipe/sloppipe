import {
	createFileRoute,
	Link,
	notFound,
	useRouter,
} from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
	FEEDBACK_STATUS,
	fileHref,
	STATUS_TIP,
} from "#/components/feedback/model";
import { Stars } from "#/components/feedback/stars";
import { Field, inputClass, Select, TextInput } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { Segmented, TagInput } from "#/components/segmented";
import { formatTimeNY } from "#/components/studio/format";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Id, relativeTime, Tip } from "#/components/ui";
import { editFeedback, getFeedbackEntry } from "#/functions/feedback";
import { cn } from "#/lib/utils";

// Area F: one feedback entry. The text is shown as plain text (never HTML).
// Triage writes at once: status, milestone, tags, tracker item, resolution.

interface FeedbackPatch {
	status?: (typeof FEEDBACK_STATUS)[number];
	milestone?: string | null;
	tags?: string[];
	item?: string | null;
	resolution?: string | null;
}

export const Route = createFileRoute("/_app/games/$slug/feedback/$feedbackId")({
	loader: async ({ params }) => {
		const found = await getFeedbackEntry({
			data: { slug: params.slug, id: params.feedbackId },
		});
		if (!found) throw notFound();
		return found;
	},
	component: FeedbackEntry,
});

function FeedbackEntry() {
	const { slug } = Route.useParams();
	const { entry, milestones, build } = Route.useLoaderData();
	const router = useRouter();
	const gate = useReviewGate();
	const [busy, setBusy] = useState(false);
	const [resolution, setResolution] = useState(entry.resolution ?? "");
	const [item, setItem] = useState(entry.item ?? "");
	useEffect(() => {
		setResolution(entry.resolution ?? "");
		setItem(entry.item ?? "");
	}, [entry]);
	const disabled = busy || gate.blocked;

	const patch = async (change: FeedbackPatch, done = "Saved") => {
		setBusy(true);
		try {
			const outcome = await editFeedback({
				data: {
					slug,
					id: entry.id,
					patch: change,
					expectedSha256: entry.sha256,
				},
			});
			if (toastOutcome(outcome, done)) await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="flex flex-col gap-3" data-testid="feedback-entry">
			<Link
				to="/games/$slug/feedback"
				params={{ slug }}
				className="font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
			>
				← Feedback
			</Link>
			<div className="rounded-md border bg-card p-3">
				<div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.74rem] text-muted-foreground">
					<span className="font-medium text-foreground">{entry.who}</span>
					<Tip
						tip={
							entry.source === "link"
								? "From a playtest link"
								: entry.source === "agent"
									? "Recorded by an agent"
									: "Added by you"
						}
					>
						<span className="rounded-sm border px-1 font-mono text-[0.6rem] uppercase">
							{entry.source === "link" && entry.link
								? entry.link
								: entry.source}
						</span>
					</Tip>
					<Stars value={entry.rating} />
					<Tip tip={formatTimeNY(entry.created)} className="ml-auto">
						<time suppressHydrationWarning>{relativeTime(entry.created)}</time>
					</Tip>
				</div>
				<p
					className="whitespace-pre-wrap break-words text-[0.9rem]"
					data-testid="feedback-text"
				>
					{entry.text}
				</p>
				{entry.attachments.length ? (
					<div className="mt-2 flex flex-wrap gap-1.5">
						{entry.attachments.map((a) => (
							<a
								key={a.file}
								href={fileHref(a.file)}
								target="_blank"
								rel="noreferrer"
								data-tip={a.file.split("/").pop()}
							>
								{a.media_type.startsWith("image/") ? (
									<img
										src={fileHref(a.file)}
										alt=""
										loading="lazy"
										className="h-24 rounded-sm border object-cover"
									/>
								) : (
									<span className="inline-flex h-8 items-center gap-1 rounded-sm border px-2 font-mono text-[0.7rem]">
										<PixelIcon name="file" size={12} />
										{a.file.split("/").pop()}
									</span>
								)}
							</a>
						))}
					</div>
				) : null}
				{entry.build ? (
					<div className="mt-2 flex flex-wrap items-center gap-2 text-[0.74rem]">
						<PixelIcon
							name="studio"
							size={12}
							className="text-muted-foreground"
						/>
						{build ? (
							<a href={build.href} className="text-primary hover:underline">
								{build.title}
								{entry.target ? ` · ${entry.target}` : ""}
							</a>
						) : (
							<Tip tip="That build is not on disk now">
								<span className="text-muted-foreground">
									build{entry.target ? ` · ${entry.target}` : ""}
								</span>
							</Tip>
						)}
						<Id value={entry.build} />
					</div>
				) : null}
			</div>

			<div className="flex flex-col gap-2 rounded-md border bg-card p-3">
				<Field label="Status">
					<span className="block max-w-full overflow-x-auto [scrollbar-width:none]">
						<Segmented
							label="Status"
							value={entry.status as (typeof FEEDBACK_STATUS)[number]}
							disabled={disabled}
							onChange={(status) => patch({ status }, `Marked ${status}`)}
							options={FEEDBACK_STATUS.map((s) => ({
								value: s,
								label: s,
								tip: STATUS_TIP[s],
							}))}
						/>
					</span>
				</Field>
				<Field label="Milestone">
					<Select
						value={entry.milestone ?? ""}
						aria-label="Milestone"
						disabled={disabled}
						onChange={(event) =>
							patch({ milestone: event.target.value || null })
						}
						options={[
							{ value: "", label: "none" },
							...milestones.map((m) => ({
								value: m.id,
								label: `${m.id} · ${m.title}`,
							})),
						]}
					/>
				</Field>
				<Field label="Tags">
					<TagInput
						label="Tags"
						value={entry.tags}
						onChange={(tags) => patch({ tags })}
					/>
				</Field>
				<Field label="Item" tip="Tracker item id, e.g. game-7k2.6">
					<TextInput
						value={item}
						disabled={disabled}
						placeholder="game-7k2.6"
						aria-label="Tracker item"
						onChange={(event) => setItem(event.target.value)}
						onBlur={() => {
							const next = item.trim() || null;
							if (next !== (entry.item ?? null)) patch({ item: next });
						}}
					/>
				</Field>
				<Field label="Resolution" tip="What changed because of it">
					<span className="flex w-full flex-col gap-1">
						<textarea
							className={cn(inputClass, "h-16 py-1")}
							value={resolution}
							maxLength={4000}
							disabled={disabled}
							aria-label="Resolution"
							onChange={(event) => setResolution(event.target.value)}
						/>
						{entry.resolvedBy ? (
							<span className="text-[0.68rem] text-muted-foreground">
								{entry.resolvedBy}
								{entry.resolved ? ` · ${formatTimeNY(entry.resolved)}` : ""}
							</span>
						) : null}
					</span>
				</Field>
				<div className="flex items-center gap-2">
					<span className="flex min-w-0 flex-1">
						<Id value={entry.path} />
					</span>
					<span className="shrink-0 whitespace-nowrap">
						<Button
							disabled={
								disabled || resolution.trim() === (entry.resolution ?? "")
							}
							onClick={() => patch({ resolution: resolution.trim() || null })}
						>
							Save resolution
						</Button>
					</span>
				</div>
			</div>
		</div>
	);
}
