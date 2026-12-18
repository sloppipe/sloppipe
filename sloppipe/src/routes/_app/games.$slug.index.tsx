import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { ActorChip } from "#/components/changes/actor-chip";
import { firstLine } from "#/components/feedback/model";
import { QuickFeedback } from "#/components/feedback/quick-feedback";
import { Stars } from "#/components/feedback/stars";
import { MODE_TIP } from "#/components/game-nav";
import { GateTrack } from "#/components/gates/gate-track";
import { PixelIcon } from "#/components/pixel-icons";
import { BuildRow } from "#/components/studio/build-row";
import { StartCard } from "#/components/studio/start-card";
import { toastError, toastOutcome } from "#/components/toast";
import {
	Button,
	Empty,
	Id,
	KitBadge,
	relativeTime,
	Section,
	Tip,
} from "#/components/ui";
import { createConcept, getGameOverview } from "#/functions/games";
import { useGame } from "#/lib/game-route";

// Overview of one game or concept (shared, not an area): the landing page.
// Facts (stage, kit, mode, review state), design completeness against the
// standard sections, goal roll-up, proposals waiting, latest build and
// recent changes.

export const Route = createFileRoute("/_app/games/$slug/")({
	loader: ({ params }) => getGameOverview({ data: { slug: params.slug } }),
	component: Overview,
});

type OverviewData = NonNullable<Awaited<ReturnType<typeof getGameOverview>>>;

const SECTION_STYLE = {
	written: "border-ok/60 text-foreground",
	stub: "border-amber/70 text-amber",
	missing: "border-dashed text-muted-foreground",
} as const;

const SECTION_TIP = {
	written: "Written",
	stub: "Only the template prompts so far",
	missing: "No page yet: add it from Pages",
} as const;

function Overview() {
	const game = useGame();
	const overview = Route.useLoaderData();
	if (!game.entry) return <NoEntry />;
	if (!overview) return null;
	return (
		<div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
			<div className="md:col-span-2">
				{game.summary ? (
					<p className="mb-2 text-[0.85rem]">{game.summary}</p>
				) : null}
				<Facts overview={overview} />
			</div>
			{game.stage === "concept" ? (
				<StartCard
					slug={game.slug}
					start={game.start}
					choices={overview.kitChoices}
					disabled={
						game.needsReview
							? "Review this concept first (Settings): it was made outside SlopPipe"
							: null
					}
				/>
			) : null}
			<Design overview={overview} />
			<GoalsRollup overview={overview} />
			<Feedback overview={overview} />
			{overview.proposals.length ? (
				<Section
					title="Waiting for you"
					tip="Agent proposals to accept or reject"
					aside={
						<span className="rounded-sm bg-amber px-1 font-mono text-[0.62rem] font-bold text-black">
							{overview.proposals.length}
						</span>
					}
				>
					<ul className="-my-1 divide-y">
						{overview.proposals.map((p) => (
							<li key={p.id} className="flex min-w-0 items-center gap-2 py-1">
								<Link
									to="/games/$slug/proposals/$proposalId"
									params={{ slug: game.slug, proposalId: p.id }}
									className="min-w-0 flex-1 truncate text-[0.82rem] hover:text-primary"
								>
									{p.summary}
								</Link>
								<span className="shrink-0 font-mono text-[0.64rem] text-muted-foreground">
									{p.target}
								</span>
								{p.stale ? (
									<Tip tip="The target changed since this was proposed">
										<span className="font-mono text-[0.64rem] uppercase text-amber">
											stale
										</span>
									</Tip>
								) : null}
							</li>
						))}
					</ul>
				</Section>
			) : null}
			<LatestBuild overview={overview} />
			<Section
				title="Recent changes"
				tip="Commits that touched this entry"
				aside={
					<Link
						to="/changes"
						search={{ game: game.slug, kind: undefined, agent: undefined }}
						className="text-[0.72rem] text-primary hover:underline"
					>
						All
					</Link>
				}
			>
				{overview.changes.length ? (
					<ul className="-my-1 divide-y">
						{overview.changes.map((c) => (
							<li key={c.sha} className="flex min-w-0 items-center gap-2 py-1">
								<ActorChip actor={{ kind: c.actor, name: null }} />
								<span
									className="min-w-0 flex-1 truncate text-[0.8rem]"
									title={c.subject}
								>
									{c.subject}
								</span>
								<time
									className="shrink-0 text-[0.68rem] text-muted-foreground"
									title={c.committedAt}
									suppressHydrationWarning
								>
									{relativeTime(c.committedAt)}
								</time>
							</li>
						))}
					</ul>
				) : (
					<p className="text-[0.8rem] text-muted-foreground">No commits yet.</p>
				)}
			</Section>
			<div className="flex min-w-0 flex-wrap items-center gap-x-3 md:col-span-2">
				<Id value={game.entry} />
				{game.kitGamePath ? <Id value={game.kitGamePath} /> : null}
			</div>
		</div>
	);
}

function Fact({
	label,
	tip,
	children,
}: {
	label: string;
	tip?: string;
	children: React.ReactNode;
}) {
	return (
		<div className="min-w-0 px-2.5 py-1.5" title={tip}>
			<dt className="text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
				{label}
			</dt>
			<dd className="mt-0.5 flex min-h-5 min-w-0 items-center gap-1 text-[0.8rem]">
				{children}
			</dd>
		</div>
	);
}

function Facts({ overview }: { overview: OverviewData }) {
	const game = useGame();
	const { review } = overview;
	return (
		<dl
			className="mb-4 grid grid-cols-2 divide-x divide-y rounded-md border bg-card sm:grid-cols-4 sm:divide-y-0 [&>*:nth-child(3)]:border-l-0 sm:[&>*:nth-child(3)]:border-l"
			data-testid="overview-facts"
		>
			<Fact
				label="Stage"
				tip="A concept becomes a game when its kit folder (games/<slug>) exists"
			>
				{game.stage}
			</Fact>
			<Fact label="Kit">
				{game.kit ? (
					<KitBadge kit={game.kit} tip={game.kitTitle ?? undefined} />
				) : (
					<span className="text-muted-foreground">none yet</span>
				)}
			</Fact>
			<Fact
				label="Agent mode"
				tip={game.mode ? MODE_TIP[game.mode] : undefined}
			>
				<span className="font-mono uppercase">{game.mode ?? "?"}</span>
				{game.locks.length ? (
					<Tip tip={`Locked: ${game.locks.join(", ")}`}>
						<span className="inline-flex items-center gap-0.5 font-mono text-[0.66rem] text-muted-foreground">
							<PixelIcon name="lock" size={10} />
							{game.locks.length}
						</span>
					</Tip>
				) : null}
			</Fact>
			<Fact label="Review">
				{game.needsReview ? (
					<Link
						to="/games/$slug/settings"
						params={{ slug: game.slug }}
						search={{ review: true }}
						className="text-amber hover:underline"
					>
						not reviewed
					</Link>
				) : review.check && !review.check.ok ? (
					<Tip
						tip={`Agent edits outside the rules: ${review.check.docs.join(", ") || "see Settings"}`}
					>
						<Link
							to="/games/$slug/settings"
							params={{ slug: game.slug }}
							className="inline-flex items-center gap-1 text-bad hover:underline"
						>
							<PixelIcon name="cross" size={11} />
							{review.check.violations} to check
						</Link>
					</Tip>
				) : (
					<Tip
						tip={
							review.baselineSaved
								? `Plan check passes. Your version saved ${review.baselineSaved}`
								: "Plan check passes"
						}
					>
						<span className="inline-flex items-center gap-1">
							<PixelIcon name="check" size={11} className="text-ok" />
							<span suppressHydrationWarning>
								{review.baselineSaved
									? relativeTime(review.baselineSaved)
									: "ok"}
							</span>
						</span>
					</Tip>
				)}
			</Fact>
		</dl>
	);
}

function Design({ overview }: { overview: OverviewData }) {
	const game = useGame();
	const written = overview.sections.filter((s) => s.state === "written").length;
	const extra = overview.pages.filter(
		(page) => !overview.sections.some((s) => s.pageId === page.id),
	);
	return (
		<Section
			title="Design"
			tip="The standard design sections: written, only template prompts (stub), or missing"
			aside={
				<span className="font-mono text-[0.68rem] text-muted-foreground">
					{written}/{overview.sections.length}
				</span>
			}
		>
			<ul className="flex flex-wrap gap-1" data-testid="overview-sections">
				{overview.sections.map((section) => (
					<li key={section.template}>
						<Tip tip={SECTION_TIP[section.state]}>
							{section.pageId ? (
								<Link
									to="/games/$slug/pages/$pageId"
									params={{ slug: game.slug, pageId: section.pageId }}
									className={`inline-flex h-6 items-center gap-1 rounded-sm border px-1.5 text-[0.72rem] hover:bg-muted ${SECTION_STYLE[section.state]}`}
								>
									{section.state === "written" ? (
										<PixelIcon name="check" size={10} className="text-ok" />
									) : null}
									{section.title}
									{game.locks.includes(section.pageId) ? (
										<PixelIcon
											name="lock"
											size={10}
											className="text-muted-foreground"
										/>
									) : null}
								</Link>
							) : (
								<Link
									to="/games/$slug/pages"
									params={{ slug: game.slug }}
									className={`inline-flex h-6 items-center rounded-sm border px-1.5 text-[0.72rem] hover:bg-muted ${SECTION_STYLE.missing}`}
								>
									{section.title}
								</Link>
							)}
						</Tip>
					</li>
				))}
			</ul>
			{extra.length ? (
				<ul className="mt-2 flex flex-col border-t pt-1">
					{extra.map((page) => (
						<li
							key={page.id}
							className="flex min-w-0 items-center gap-2 py-0.5"
						>
							<Link
								to="/games/$slug/pages/$pageId"
								params={{ slug: game.slug, pageId: page.id }}
								className="min-w-0 flex-1 truncate text-[0.8rem] hover:text-primary"
							>
								{page.title}
							</Link>
							{page.locked ? (
								<Tip tip="Locked: agents may only read it">
									<PixelIcon
										name="lock"
										size={11}
										className="text-muted-foreground"
									/>
								</Tip>
							) : null}
							<span className="shrink-0 font-mono text-[0.64rem] text-muted-foreground">
								{page.stub ? "stub" : page.template}
							</span>
						</li>
					))}
				</ul>
			) : null}
		</Section>
	);
}

function GoalsRollup({ overview }: { overview: OverviewData }) {
	const game = useGame();
	const { goals } = overview;
	const pct = goals.milestones
		? Math.round((goals.done / goals.milestones) * 100)
		: 0;
	return (
		<Section
			title="Goals"
			tip="Goals met and milestones done (dropped ones not counted)"
			aside={
				<Link
					to="/games/$slug/goals"
					params={{ slug: game.slug }}
					className="text-[0.72rem] text-primary hover:underline"
				>
					Open
				</Link>
			}
		>
			{overview.goalsError ? (
				<p className="text-[0.75rem] text-bad">{overview.goalsError}</p>
			) : goals.total === 0 && goals.milestones === 0 ? (
				<p className="text-[0.8rem] text-muted-foreground">No goals yet.</p>
			) : (
				<div className="flex flex-col gap-1.5">
					{overview.gates?.track.some((row) => row.state !== "empty") ? (
						<GateTrack track={overview.gates.track} />
					) : null}
					<div className="flex items-center gap-3 font-mono text-[0.72rem]">
						<span>
							{goals.met}/{goals.total}{" "}
							<span className="text-muted-foreground">goals met</span>
						</span>
						<span>
							{goals.done}/{goals.milestones}{" "}
							<span className="text-muted-foreground">milestones</span>
						</span>
					</div>
					<div
						className="h-1.5 overflow-hidden rounded-sm bg-muted"
						role="progressbar"
						aria-valuenow={pct}
						aria-valuemin={0}
						aria-valuemax={100}
						aria-label="Milestones done"
					>
						<div className="h-full bg-primary" style={{ width: `${pct}%` }} />
					</div>
					{goals.next ? (
						<p className="flex min-w-0 items-center gap-2 text-[0.8rem]">
							<span className="shrink-0 font-mono text-[0.62rem] uppercase text-muted-foreground">
								next
							</span>
							<span
								className="min-w-0 flex-1 truncate"
								title={goals.next.title}
							>
								{goals.next.title}
							</span>
							<span className="shrink-0 font-mono text-[0.62rem] uppercase text-muted-foreground">
								{goals.next.status}
								{goals.next.due ? ` · ${goals.next.due}` : ""}
							</span>
						</p>
					) : null}
				</div>
			)}
		</Section>
	);
}

function Feedback({ overview }: { overview: OverviewData }) {
	const game = useGame();
	const [adding, setAdding] = useState(false);
	const { feedback } = overview;
	const by = feedback.byStatus as Record<string, number>;
	return (
		<Section
			title="Feedback"
			tip="Open and triaged playtest feedback"
			aside={
				<>
					<button
						type="button"
						className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-primary"
						aria-label="Add feedback"
						data-tip="Add feedback"
						onClick={() => setAdding(!adding)}
					>
						<PixelIcon name={adding ? "cross" : "plus"} size={10} />
					</button>
					<Link
						to="/games/$slug/feedback"
						params={{ slug: game.slug }}
						className="text-[0.72rem] text-primary hover:underline"
					>
						Open
					</Link>
				</>
			}
		>
			{adding ? (
				<div className="mb-2">
					<QuickFeedback slug={game.slug} autoFocus />
				</div>
			) : null}
			<div className="flex flex-wrap items-center gap-3 font-mono text-[0.72rem]">
				<span data-testid="feedback-open">
					{feedback.open} <span className="text-muted-foreground">to do</span>
				</span>
				{by.addressed ? (
					<span>
						{by.addressed}{" "}
						<span className="text-muted-foreground">addressed</span>
					</span>
				) : null}
				<span className="text-muted-foreground">{feedback.total} total</span>
			</div>
			{feedback.recent.length ? (
				<ul className="mt-1 divide-y">
					{feedback.recent.map((f) => (
						<li key={f.id}>
							<Link
								to="/games/$slug/feedback/$feedbackId"
								params={{ slug: game.slug, feedbackId: f.id }}
								className="flex min-w-0 items-center gap-2 py-1 text-[0.8rem] hover:text-primary"
							>
								<span className="min-w-0 flex-1 truncate">
									{firstLine(f.text, 100)}
								</span>
								<Stars value={f.rating} size={8} />
								<span className="max-w-20 shrink-0 truncate text-[0.68rem] text-muted-foreground">
									{f.who}
								</span>
							</Link>
						</li>
					))}
				</ul>
			) : null}
		</Section>
	);
}

function LatestBuild({ overview }: { overview: OverviewData }) {
	const game = useGame();
	return (
		<Section
			title="Latest build"
			tip="The kit's newest result.json for this game (Studio)"
			aside={
				<Link
					to="/studio"
					className="text-[0.72rem] text-primary hover:underline"
				>
					Studio
				</Link>
			}
		>
			{overview.build ? (
				<div className="-my-1.5">
					<BuildRow build={overview.build} />
				</div>
			) : (
				<p className="text-[0.8rem] text-muted-foreground">
					{game.kit ? "No kit run on disk yet." : "No kit chosen yet."}
				</p>
			)}
		</Section>
	);
}

/** A kit game without a SlopPipe entry: offer to create one (`./gametime concept <slug>`). */
function NoEntry() {
	const game = useGame();
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	return (
		<Empty
			icon="page"
			title="No planning entry yet"
			detail={`Pages, goals, mood board and agent mode live in content/games/${game.slug}/.`}
		>
			<Button
				variant="primary"
				disabled={busy}
				onClick={async () => {
					setBusy(true);
					try {
						const outcome = await createConcept({
							data: { slug: game.slug, title: game.title },
						});
						if (toastOutcome(outcome, "Entry created"))
							await router.invalidate();
					} catch (error) {
						toastError(error);
					} finally {
						setBusy(false);
					}
				}}
			>
				<PixelIcon name="plus" size={12} />
				Create entry
			</Button>
		</Empty>
	);
}
