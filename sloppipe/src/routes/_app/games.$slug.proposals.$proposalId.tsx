import {
	createFileRoute,
	Link,
	notFound,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { DiffView } from "#/components/diff-view";
import { PixelIcon } from "#/components/pixel-icons";
import { useReviewGate } from "#/components/review-gate";
import { Segmented } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import {
	Button,
	Empty,
	Id,
	PageHeader,
	relativeTime,
	Tip,
} from "#/components/ui";
import { decideProposal, getProposal } from "#/functions/proposals";

// Area D: one proposal. Not stale: current → proposed. Stale (the target
// changed since the agent wrote it): the three-way picture (what accept
// does, what the agent changed, what changed since); the way out is "Reject
// as stale", and "Accept anyway" (an explicit force) only once the owner has
// looked. Withdrawn (an agent superseded it): read-only, links the new one.
export const Route = createFileRoute("/_app/games/$slug/proposals/$proposalId")(
	{
		loader: async ({ params }) => {
			if (!/^\d{8}-\d{6}-[a-z0-9][a-z0-9-]{0,60}$/.test(params.proposalId))
				throw notFound();
			const proposal = await getProposal({
				data: { slug: params.slug, id: params.proposalId },
			});
			if (!proposal.found) throw notFound();
			return proposal;
		},
		component: Proposal,
		notFoundComponent: () => {
			const { slug } = Route.useParams();
			return (
				<Empty icon="proposal" title="No such proposal (already decided?)">
					<Link
						to="/games/$slug/proposals"
						params={{ slug }}
						className="text-[0.8rem] text-primary underline"
					>
						Proposals
					</Link>
				</Empty>
			);
		},
	},
);

type View = "accept" | "agent" | "since";

function Proposal() {
	const { slug } = Route.useParams();
	const p = Route.useLoaderData();
	const router = useRouter();
	const navigate = useNavigate();
	const [confirm, dialog] = useConfirm();
	const [busy, setBusy] = useState(false);
	const gate = useReviewGate();
	const [view, setView] = useState<View>("accept");
	// A stale accept is offered once the owner has seen what the agent changed
	// and what changed since (when git still has the base version).
	const [seen, setSeen] = useState<ReadonlySet<View>>(new Set(["accept"]));
	const reviewed =
		!p.stale || !p.baseFound || (seen.has("agent") && seen.has("since"));
	const show = (next: View) => {
		setView(next);
		setSeen((current) => new Set([...current, next]));
	};
	const target = p.currentExists ? `current ${p.target}` : "(new document)";

	const decide = async (decision: "accept" | "reject") => {
		const ok = await confirm(
			decision === "reject"
				? {
						title: p.stale
							? "Reject this proposal as stale?"
							: "Reject this proposal?",
						detail: `${p.target} stays as it is${p.stale ? " (it changed after the agent wrote this; the log records the proposal as stale)" : ""}; the proposal file is removed (git keeps its text).`,
						action: p.stale ? "Reject as stale" : "Reject",
						danger: true,
					}
				: p.stale
					? {
							title: `Accept over newer changes to ${p.target}?`,
							detail:
								"The document changed after the agent wrote this. Accepting replaces the current version with the proposed one; the changes made since are lost unless the proposal already includes them.",
							action: "Accept anyway",
							danger: true,
						}
					: {
							title: `Accept into ${p.target}?`,
							detail: `${p.target} becomes the proposed text and is recorded as your version.`,
							action: "Accept",
						},
		);
		if (!ok) return;
		setBusy(true);
		try {
			const outcome = await decideProposal({
				data: {
					slug,
					proposalId: p.id,
					decision,
					...(decision === "accept"
						? {
								expectedCurrentSha256: p.currentSha256,
								// Explicit: the owner chose "Accept anyway" on a stale proposal.
								...(p.stale ? { force: true } : {}),
							}
						: {}),
				},
			});
			if (
				toastOutcome(
					outcome,
					decision === "accept"
						? `Accepted into ${p.target}`
						: p.stale
							? "Rejected as stale"
							: "Rejected",
				)
			) {
				await router.invalidate();
				await navigate({ to: "/games/$slug/proposals", params: { slug } });
			} else if (
				!outcome.ok &&
				(outcome.code === "stale" || outcome.code === "conflict")
			)
				// The target moved while this was open: reload into the stale view
				// (diff against the current page, "Reject as stale").
				await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const diff =
		!p.stale || view === "accept" ? (
			<DiffView
				before={p.current}
				after={p.proposed}
				beforeLabel={target}
				afterLabel="proposed"
			/>
		) : !p.baseFound ? (
			<p className="rounded-md border border-dashed px-3 py-3 text-[0.8rem] text-amber">
				The version the agent started from ({p.base?.slice(0, 10)}) is not in
				git history, so this part cannot be shown. Compare current and proposed
				instead.
			</p>
		) : view === "agent" ? (
			<DiffView
				before={p.baseText ?? ""}
				after={p.proposed}
				beforeLabel="base (agent started here)"
				afterLabel="proposed"
			/>
		) : (
			<DiffView
				before={p.baseText ?? ""}
				after={p.current}
				beforeLabel="base"
				afterLabel={target}
			/>
		);

	return (
		<>
			{dialog}
			<Link
				to="/games/$slug/proposals"
				params={{ slug }}
				className="mb-1 inline-block font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
			>
				← Proposals
			</Link>
			<PageHeader icon="proposal" title={p.summary || p.id} />
			<div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[0.7rem] text-muted-foreground">
				<span>{p.author}</span>
				<span className="inline-flex items-center gap-1 text-foreground">
					→ {p.target}
					{p.locked ? (
						<Tip tip="Locked: agents may not change it; accepting is still your call">
							<PixelIcon name="lock" size={10} />
						</Tip>
					) : null}
				</span>
				<time suppressHydrationWarning title={p.created}>
					{relativeTime(p.created)}
				</time>
				<Id value={p.id} />
			</div>
			{p.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{p.error}</p>
			) : null}
			{p.withdrawn ? (
				<div
					className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border-[1.5px] border-border-strong bg-card px-3 py-2 text-[0.8rem]"
					data-testid="withdrawn"
				>
					<span className="font-mono text-[0.66rem] font-bold uppercase text-muted-foreground">
						withdrawn
					</span>
					<span className="font-mono text-[0.7rem] text-muted-foreground">
						{p.withdrawn.by}
					</span>
					<time
						className="text-[0.7rem] text-muted-foreground"
						suppressHydrationWarning
						title={p.withdrawn.at}
					>
						{relativeTime(p.withdrawn.at)}
					</time>
					{p.withdrawn.supersededBy ? (
						<Tip tip="The proposal that replaced this one">
							<Link
								to="/games/$slug/proposals/$proposalId"
								params={{ slug, proposalId: p.withdrawn.supersededBy }}
								className="font-mono text-[0.7rem] text-primary underline"
							>
								→ {p.withdrawn.supersededBy}
							</Link>
						</Tip>
					) : null}
				</div>
			) : null}
			{p.stale && !p.withdrawn ? (
				<div
					className="mb-2 rounded-md border-[1.5px] border-amber bg-card px-3 py-2"
					data-testid="stale"
				>
					<p className="mb-1.5 text-[0.8rem]">
						<span className="font-mono text-[0.66rem] font-bold uppercase text-amber">
							stale
						</span>{" "}
						{p.target} changed after the agent wrote this.
					</p>
					<div className="mb-1.5 grid grid-cols-[auto_1fr] items-center gap-x-2 font-mono text-[0.66rem] text-muted-foreground">
						<span>base</span>
						<span className="flex min-w-0 items-center gap-1">
							{p.base ? <Id value={p.base} short={16} /> : "(new document)"}
							{p.baseRev ? <Id value={p.baseRev} short={10} /> : null}
						</span>
						<span>current</span>
						<span className="flex min-w-0 items-center">
							{p.currentSha256 ? (
								<Id value={p.currentSha256} short={16} />
							) : (
								"(missing)"
							)}
						</span>
						<span>proposed</span>
						<span className="flex min-w-0 items-center">
							{p.proposedSha256 ? (
								<Id value={p.proposedSha256} short={16} />
							) : null}
						</span>
					</div>
					<Segmented
						label="Compare"
						value={view}
						onChange={show}
						options={[
							{
								value: "accept",
								label: "Accept does",
								tip: "Current → proposed: what accepting writes",
							},
							{
								value: "agent",
								label: "Agent changed",
								tip: "Base → proposed: what the agent meant to change",
							},
							{
								value: "since",
								label: "Changed since",
								tip: "Base → current: what changed after the agent started",
							},
						]}
					/>
				</div>
			) : null}
			{diff}
			{p.withdrawn ? null : (
				<div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 md:bottom-2 mt-3 flex items-center justify-end gap-2 rounded-md border-[1.5px] border-border-strong bg-card px-3 py-2 shadow-[3px_3px_0_var(--shadow-hard)]">
					<div className="flex min-w-0 flex-1">
						<Id value={p.path} />
					</div>
					<Button
						variant={p.stale ? "primary" : "default"}
						disabled={busy}
						tip={
							p.stale
								? `${p.target} changed since: reject, the log records it as stale`
								: undefined
						}
						onClick={() => decide("reject")}
					>
						<PixelIcon name="cross" size={12} />
						{p.stale ? "Reject as stale" : "Reject"}
					</Button>
					<Button
						variant={p.stale ? "danger" : "primary"}
						disabled={busy || p.error !== null || !reviewed || gate.blocked}
						tip={
							gate.blocked
								? gate.tip
								: reviewed
									? undefined
									: 'Look at "Agent changed" and "Changed since" first'
						}
						onClick={() => decide("accept")}
					>
						<PixelIcon name="check" size={12} />
						{p.stale ? "Accept anyway" : "Accept"}
					</Button>
				</div>
			)}
		</>
	);
}
