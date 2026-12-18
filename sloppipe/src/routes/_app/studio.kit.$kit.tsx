import { createFileRoute, Link } from "@tanstack/react-router";
import { ContentPage } from "#/components/content-page";
import { BuildRow } from "#/components/studio/build-row";
import { EvidenceChip } from "#/components/studio/evidence-chip";
import { formatTimeNY } from "#/components/studio/format";
import { ScenarioList } from "#/components/studio/scenarios";
import {
	CopyButton,
	Empty,
	Id,
	KitBadge,
	kitStyle,
	PageHeader,
	relativeTime,
	Section,
	StatusDot,
	Tip,
} from "#/components/ui";
import { getKitDetail } from "#/functions/studio";

export const Route = createFileRoute("/_app/studio/kit/$kit")({
	loader: ({ params }) => getKitDetail({ data: { kit: params.kit } }),
	component: KitPage,
});

function Back() {
	return (
		<Link
			to="/studio"
			className="mb-2 inline-block font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
		>
			← Studio
		</Link>
	);
}

function KitPage() {
	const detail = Route.useLoaderData();
	if (!detail)
		return (
			<>
				<Back />
				<Empty
					icon="studio"
					title="No such kit"
					detail="Kits live in platforms/<kit>/kit.json."
				/>
			</>
		);
	const { card } = detail;
	const failing = detail.selftest.filter((s) => s.ok === false);
	const ordered = [
		...failing,
		...detail.selftest.filter((s) => s.ok === null),
		...detail.selftest.filter((s) => s.ok === true),
	].map((s) => ({
		...s,
		skipped: false,
		lastGoodFrame: null,
		captures: 0,
	}));
	return (
		<div style={kitStyle(card.kit)}>
			<Back />
			<PageHeader icon="studio" title={detail.title}>
				<KitBadge kit={card.kit} />
			</PageHeader>

			<Section
				title="Selftest"
				tip="Evidence from the last ./gametime selftest --kit run, recorded in platforms/<kit>/status.json."
				aside={
					<span className="inline-flex items-center gap-1 font-mono text-[0.7rem]">
						<StatusDot
							ok={card.present ? card.ok : null}
							tip={
								card.present ? (card.ok ? "Passed" : "Not green") : "Never run"
							}
						/>
						<Tip tip={formatTimeNY(card.timestamp)}>
							<time suppressHydrationWarning>
								{relativeTime(card.timestamp)}
							</time>
						</Tip>
					</span>
				}
			>
				{!card.present ? (
					<Empty
						icon="studio"
						title="No selftest recorded"
						detail={
							<span className="inline-flex items-center gap-1">
								Run{" "}
								<code className="font-mono">
									./gametime selftest --kit {card.kit}
								</code>
								<CopyButton value={`./gametime selftest --kit ${card.kit}`} />
							</span>
						}
					/>
				) : (
					<div className="space-y-2">
						<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.78rem]">
							{card.rev ? (
								<span className="inline-flex items-center gap-1">
									<span className="text-muted-foreground">rev</span>
									<Id value={card.rev} short={12} />
									<EvidenceChip evidence={card.evidence} size="md" />
								</span>
							) : null}
							<span className="font-mono text-[0.72rem] text-muted-foreground">
								{detail.selftest.filter((s) => s.ok).length}/
								{detail.selftest.length} steps passed
							</span>
						</div>
						{card.blockers.map((blocker) => (
							<p
								key={blocker}
								className="rounded-sm bg-bad/10 px-2 py-1 text-[0.76rem] text-bad"
							>
								Blocker: {blocker}
							</p>
						))}
						{card.limits.length > 0 ? (
							<ul className="list-disc pl-4 text-[0.76rem] text-muted-foreground">
								{card.limits.map((limit) => (
									<li key={limit}>{limit}</li>
								))}
							</ul>
						) : null}
						{detail.scope ? (
							<details className="text-[0.74rem] text-muted-foreground">
								<summary className="cursor-pointer">What this proves</summary>
								<p className="mt-1">{detail.scope}</p>
							</details>
						) : null}
						<details open={failing.length > 0}>
							<summary className="cursor-pointer text-[0.76rem] font-medium">
								Steps ({detail.selftest.length})
							</summary>
							<ScenarioList scenarios={ordered} />
						</details>
					</div>
				)}
			</Section>

			<Section
				title="Targets and recipes"
				tip="From kit.json. Each target is tested separately; nothing implies automatic porting."
			>
				<table className="w-full text-[0.78rem]">
					<thead className="text-left text-[0.66rem] uppercase tracking-wider text-muted-foreground">
						<tr>
							<th className="py-1 pr-2 font-medium">Target</th>
							<th className="py-1 pr-2 font-medium">Artifact</th>
							<th className="py-1 text-right font-medium">Selftest</th>
						</tr>
					</thead>
					<tbody className="divide-y">
						{detail.targets.map((target) => (
							<tr key={target.id}>
								<td className="py-1 pr-2">
									<Tip tip={target.scope ?? target.title ?? target.id}>
										<span>
											<span className="font-mono">{target.id}</span>{" "}
											<span className="text-muted-foreground">
												{target.title}
											</span>
										</span>
									</Tip>
								</td>
								<td className="py-1 pr-2 font-mono text-[0.72rem] text-muted-foreground">
									{target.artifact ?? "–"}
								</td>
								<td className="py-1 text-right">
									<span className="inline-flex items-center gap-1 font-mono text-[0.72rem]">
										<StatusDot
											ok={target.ok}
											tip={
												target.ok === null
													? "No result"
													: target.ok
														? "Passed"
														: "Failed"
											}
										/>
										{target.scenarios ?? "–"}
									</span>
								</td>
							</tr>
						))}
					</tbody>
				</table>
				<div className="mt-2 flex flex-wrap gap-1">
					{detail.card.recipes.map((recipe) => (
						<Tip
							key={recipe}
							tip={
								recipe === detail.defaultRecipe
									? "Default recipe"
									: "Recipe (recipes/<name>.md)"
							}
						>
							<span className="rounded-sm border px-1.5 font-mono text-[0.68rem]">
								{recipe}
								{recipe === detail.defaultRecipe ? " *" : ""}
							</span>
						</Tip>
					))}
					{detail.starters.length > 0 ? (
						<span className="font-mono text-[0.68rem] text-muted-foreground">
							starters: {detail.starters.join(", ")}
						</span>
					) : null}
				</div>
				{detail.playNote ? (
					<p className="mt-2 text-[0.74rem] text-muted-foreground">
						{detail.playNote}
					</p>
				) : null}
			</Section>

			<Section
				title={`Examples (${detail.examples.length})`}
				tip="Games and starter examples found on disk: games/<slug> and the kit's selftest output under .cache/scratch."
			>
				{detail.examples.length === 0 ? (
					<Empty
						icon="studio"
						title="No example on disk"
						detail={
							<span className="inline-flex items-center gap-1">
								Run{" "}
								<code className="font-mono">
									./gametime selftest --kit {card.kit}
								</code>{" "}
								to build it.
								<CopyButton value={`./gametime selftest --kit ${card.kit}`} />
							</span>
						}
					/>
				) : (
					<div className="-mx-3 divide-y px-3">
						{detail.examples.map((build) => (
							<BuildRow key={build.id} build={build} />
						))}
					</div>
				)}
			</Section>

			{detail.proofRuns.length > 0 ? (
				<Section
					title={`Other runs (${detail.proofRuns.length})`}
					tip="Negative checks (a deliberately failing replay must fail), edit proofs and CLI trials. Expected failures are normal here."
				>
					<details>
						<summary className="cursor-pointer text-[0.76rem] text-muted-foreground">
							Show
						</summary>
						<div className="-mx-3 divide-y px-3">
							{detail.proofRuns.map((build) => (
								<BuildRow key={build.id} build={build} />
							))}
						</div>
					</details>
				</Section>
			) : null}

			{detail.readme ? (
				<details className="mb-4">
					<summary className="mb-2 cursor-pointer text-[0.78rem] font-semibold uppercase tracking-wider text-muted-foreground">
						README
					</summary>
					<ContentPage
						path={detail.readme.path}
						markdown
						body={detail.readme.body}
						frontMatter={{}}
					/>
				</details>
			) : null}
		</div>
	);
}
