import { createFileRoute, Link } from "@tanstack/react-router";
import { PixelIcon } from "#/components/pixel-icons";
import { Empty, Id, relativeTime, Section, Tip } from "#/components/ui";
import { getProposals } from "#/functions/proposals";
import { cn } from "#/lib/utils";

// Area D: pending agent proposals (newest first) and the decided history
// from proposals/decisions.jsonl.
export const Route = createFileRoute("/_app/games/$slug/proposals/")({
	loader: ({ params }) => getProposals({ data: { slug: params.slug } }),
	component: Proposals,
});

function Proposals() {
	const { slug } = Route.useParams();
	const { proposals, decisions, mode } = Route.useLoaderData();
	return (
		<>
			{proposals.length === 0 ? (
				<Empty
					icon="proposal"
					title="No pending proposals"
					detail={
						mode === "guided"
							? "Agents propose with ./gametime propose."
							: `Mode ${mode ?? "unknown"}: agents ${mode === "strict" ? "cannot propose" : "edit directly"}.`
					}
				/>
			) : (
				<Section title="Pending" aside={<Count n={proposals.length} />}>
					<ul className="-mx-3 -my-2 divide-y" data-testid="pending">
						{proposals.map((p) => (
							<li key={p.id} className="px-3 py-2">
								<div className="flex items-center gap-2">
									<Link
										to="/games/$slug/proposals/$proposalId"
										params={{ slug, proposalId: p.id }}
										className="min-w-0 flex-1 truncate font-medium hover:text-primary"
									>
										{p.summary || p.id}
									</Link>
									<time
										className="shrink-0 text-[0.7rem] text-muted-foreground"
										suppressHydrationWarning
										title={p.created}
									>
										{relativeTime(p.created)}
									</time>
								</div>
								<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[0.66rem] text-muted-foreground">
									<Tip tip="Target document">
										<span className="inline-flex items-center gap-1 text-foreground">
											→ {p.target}
											{p.locked ? (
												<PixelIcon name="lock" size={10} label="locked" />
											) : null}
										</span>
									</Tip>
									<span>{p.author}</span>
									{p.error ? (
										<span className="text-bad">{p.error}</span>
									) : p.stale ? (
										<Tip tip="The target changed since this was proposed: review base, current and proposed">
											<span className="rounded-sm bg-amber/20 px-1 uppercase text-amber">
												stale
											</span>
										</Tip>
									) : (
										<Tip
											tip={
												p.base
													? "Written against the current version"
													: "Proposes a new document"
											}
										>
											<span className="uppercase text-ok">
												{p.base ? "base ok" : "new"}
											</span>
										</Tip>
									)}
									<Id value={p.id} short={15} />
								</div>
							</li>
						))}
					</ul>
				</Section>
			)}
			{decisions.length ? (
				<Section
					title="Decided"
					tip="From proposals/decisions.jsonl; git keeps each proposal's full text"
				>
					<ul className="-my-1 divide-y">
						{decisions.map((d) => (
							<li
								key={`${d.id}:${d.at}`}
								className="flex flex-wrap items-center gap-x-2 py-1 text-[0.8rem]"
							>
								<span
									className={cn(
										"w-16 shrink-0 font-mono text-[0.62rem] uppercase",
										d.decision === "accepted"
											? "text-ok"
											: d.decision === "withdrawn"
												? "text-muted-foreground"
												: "text-bad",
									)}
								>
									{d.decision}
								</span>
								<span className="min-w-0 flex-1 truncate">
									{d.decision === "withdrawn" ? (
										<Link
											to="/games/$slug/proposals/$proposalId"
											params={{ slug, proposalId: d.id }}
											className="hover:text-primary"
										>
											{d.summary || d.id}
										</Link>
									) : (
										d.summary || d.id
									)}
								</span>
								{d.supersededBy ? (
									<Tip tip={`Replaced by ${d.supersededBy}`}>
										<Link
											to="/games/$slug/proposals/$proposalId"
											params={{ slug, proposalId: d.supersededBy }}
											className="font-mono text-[0.64rem] text-primary"
										>
											→ new
										</Link>
									</Tip>
								) : null}
								<span className="font-mono text-[0.64rem] text-muted-foreground">
									{d.target}
									{d.stale ? " · stale" : ""}
								</span>
								<span className="font-mono text-[0.64rem] text-muted-foreground">
									{d.author}
								</span>
								<time
									className="text-[0.68rem] text-muted-foreground"
									suppressHydrationWarning
									title={d.at}
								>
									{relativeTime(d.at)}
								</time>
							</li>
						))}
					</ul>
				</Section>
			) : null}
		</>
	);
}

function Count({ n }: { n: number }) {
	return (
		<span className="rounded-sm bg-amber px-1 font-mono text-[0.62rem] font-bold text-black">
			{n}
		</span>
	);
}
