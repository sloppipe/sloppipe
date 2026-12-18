import { createFileRoute, Link } from "@tanstack/react-router";
import { PlaytestLinks } from "#/components/feedback/playtest-links";
import { QuickFeedback } from "#/components/feedback/quick-feedback";
import { ArtifactList } from "#/components/studio/artifacts";
import { protectedTip } from "#/components/studio/build-row";
import { fileUrl, formatTimeNY, passLabel } from "#/components/studio/format";
import { CaptureGallery } from "#/components/studio/gallery";
import { PlayFrame } from "#/components/studio/play-frame";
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
import { getBuildGame, getPlaytestLinks } from "#/functions/playtest";
import { getBuildDetail } from "#/functions/studio";

export const Route = createFileRoute("/_app/studio/build/$id")({
	loader: async ({ params }) => {
		const [detail, game] = await Promise.all([
			getBuildDetail({ data: { id: params.id } }),
			getBuildGame({ data: { id: params.id } }),
		]);
		// The game this build belongs to (games/<slug> with a SlopPipe entry):
		// feedback and playtest links attach to it.
		const links = game
			? await getPlaytestLinks({
					data: { slug: game.slug, buildId: params.id },
				})
			: null;
		return { detail, game, links };
	},
	component: BuildPage,
});

function BuildPage() {
	const { detail, game, links } = Route.useLoaderData();
	if (!detail)
		return (
			<>
				<Link
					to="/studio"
					className="mb-2 inline-block font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
				>
					← Studio
				</Link>
				<Empty
					icon="studio"
					title="No such build"
					detail="It may have been removed from disk since the list was made."
				/>
			</>
		);
	const { summary } = detail;
	const failed = detail.scenarios.filter((s) => s.ok === false).length;
	const captureTotal = detail.captureGroups.reduce(
		(n, g) => n + g.items.length,
		0,
	);
	const nothing =
		!summary.hasResult && detail.artifacts.length === 0 && captureTotal === 0;
	return (
		<div style={kitStyle(summary.kit)}>
			{summary.kit ? (
				<Link
					to="/studio/kit/$kit"
					params={{ kit: summary.kit }}
					className="mb-2 inline-block font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
				>
					← {summary.kit}
				</Link>
			) : null}
			<PageHeader icon="cart" title={summary.title}>
				<KitBadge kit={summary.kit} />
				{summary.target ? (
					<span className="font-mono text-[0.72rem] text-muted-foreground">
						{summary.target}
						{summary.recipe ? ` · ${summary.recipe}` : ""}
					</span>
				) : null}
			</PageHeader>

			<div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.78rem]">
				{!summary.hasResult && summary.protected ? (
					<span className="inline-flex items-center gap-1 font-mono">
						<StatusDot ok={null} tip={protectedTip(summary)} />
						protected · verified by the kit's protected check
					</span>
				) : null}
				{summary.hasResult ? (
					<span className="inline-flex items-center gap-1 font-mono">
						<StatusDot
							ok={summary.ok}
							tip={
								summary.ok
									? "Every scenario passed"
									: `${failed} scenario${failed === 1 ? "" : "s"} failed or blockers present`
							}
						/>
						{passLabel(
							summary.scenarios.passed,
							summary.scenarios.total,
							summary.scenarios.skipped,
						)}
					</span>
				) : null}
				{summary.timestamp ? (
					<Tip tip={formatTimeNY(summary.timestamp)}>
						<time className="text-muted-foreground" suppressHydrationWarning>
							{relativeTime(summary.timestamp)}
						</time>
					</Tip>
				) : null}
				{summary.rev ? <Id value={summary.rev} short={10} /> : null}
				<Id value={summary.gameDir} />
			</div>

			{nothing && summary.protected ? (
				<Empty icon="studio" title="Protected" detail={protectedTip(summary)} />
			) : nothing ? (
				<Empty
					icon="studio"
					title="Not on disk"
					detail={
						detail.rebuildHint ? (
							<span className="inline-flex flex-wrap items-center justify-center gap-1">
								Run <code className="font-mono">{detail.rebuildHint}</code> to
								build it.
								<CopyButton value={detail.rebuildHint} />
							</span>
						) : (
							"No result, artifact or capture was found."
						)
					}
				/>
			) : null}

			{detail.blockers.length > 0 ? (
				<div className="mb-3 space-y-1">
					{detail.blockers.map((blocker) => (
						<p
							key={blocker}
							className="rounded-sm bg-amber/15 px-2 py-1 text-[0.76rem]"
						>
							Not proven: {blocker}
						</p>
					))}
				</div>
			) : null}

			{detail.play ? (
				<Section
					title="Play"
					tip="Runs the built bundle in a sandboxed frame: scripts and pointer lock only, no access to this app, network limited to the bundle's own files."
				>
					<PlayFrame
						url={detail.play.url}
						title={`${summary.title} (${summary.kit})`}
					/>
				</Section>
			) : null}

			{game ? (
				<Section
					title="Feedback"
					tip={`Goes to ${game.title}'s Feedback list, tagged with this build`}
					aside={
						<Link
							to="/games/$slug/feedback"
							params={{ slug: game.slug }}
							className="text-[0.72rem] text-primary hover:underline"
						>
							Open
						</Link>
					}
				>
					<QuickFeedback
						slug={game.slug}
						build={summary.id}
						target={summary.target}
					/>
				</Section>
			) : null}

			{game && links ? (
				<Section
					title="Playtest links"
					tip="Share this build: a page with the game, how to play and a feedback form. Works without signing in while the app setting allows it."
				>
					<PlaytestLinks
						slug={game.slug}
						buildId={summary.id}
						links={links.links}
						publicOrigin={links.publicOrigin}
					/>
				</Section>
			) : null}

			{summary.hasResult ? (
				<Section
					title={`Scenarios (${detail.scenarios.length})`}
					tip="From result.json. Failures first."
					aside={
						detail.resultPath ? (
							<a
								href={fileUrl(detail.resultPath)}
								target="_blank"
								rel="noreferrer"
								className="font-mono text-[0.68rem] text-primary underline"
								data-tip="Raw result.json"
							>
								json
							</a>
						) : null
					}
				>
					<ScenarioList scenarios={detail.scenarios} />
					{detail.scope ? (
						<details className="mt-2 text-[0.74rem] text-muted-foreground">
							<summary className="cursor-pointer">What this proves</summary>
							<p className="mt-1">{detail.scope}</p>
						</details>
					) : null}
				</Section>
			) : null}

			{detail.captureGroups.length > 0 ? (
				<Section
					title={`Captures (${captureTotal})`}
					tip="Frames from the run's replays, grouped by scenario or folder. 3x frames replace their 1x twins. Tap to enlarge; swipe to move."
					aside={
						detail.missingCaptures > 0 ? (
							<Tip
								tip={`${detail.missingCaptures} listed captures are not on disk`}
							>
								<span className="font-mono text-[0.66rem] text-amber">
									{detail.missingCaptures} missing
								</span>
							</Tip>
						) : null
					}
				>
					<CaptureGallery groups={detail.captureGroups} />
				</Section>
			) : null}

			{detail.artifacts.length > 0 ? (
				<Section
					title={`Artifacts (${detail.artifacts.length})`}
					tip="Built files. Size from disk; sha256 as recorded by the test run (or computed now for small files)."
				>
					<ArtifactList
						artifacts={detail.artifacts}
						playUrl={detail.play?.url ?? null}
					/>
				</Section>
			) : null}

			{summary.hasResult &&
			(detail.launch ||
				detail.audio ||
				Object.keys(detail.tools).length > 0) ? (
				<Section title="Run details">
					<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.76rem]">
						{detail.launch ? (
							<>
								<dt className="text-muted-foreground">Play it</dt>
								<dd className="min-w-0 break-words">{detail.launch}</dd>
							</>
						) : null}
						{detail.audio ? (
							<>
								<dt className="text-muted-foreground">Audio</dt>
								<dd className="min-w-0 break-words">{detail.audio}</dd>
							</>
						) : null}
						{Object.keys(detail.tools).length > 0 ? (
							<>
								<dt className="text-muted-foreground">Tools</dt>
								<dd className="min-w-0 break-words font-mono text-[0.7rem]">
									{Object.entries(detail.tools)
										.map(([name, version]) => `${name} ${version}`)
										.join(" · ")}
								</dd>
							</>
						) : null}
					</dl>
				</Section>
			) : null}

			{detail.runs.length > 1 ? (
				<Section
					title={`Runs (${detail.runs.length})`}
					tip="Every result.json for this game and target: the selftest, plus negative and edit checks. Expected failures are normal for negative runs."
				>
					<ul className="divide-y text-[0.74rem]">
						{detail.runs.map((run) => (
							<li key={run.path} className="flex items-center gap-2 py-1">
								<StatusDot
									ok={run.ok}
									tip={
										run.kind === "negative"
											? "Negative check: failing is the point"
											: "Verdict"
									}
								/>
								<span className="w-16 shrink-0 font-mono text-[0.66rem] text-muted-foreground">
									{run.kind}
								</span>
								<a
									href={fileUrl(run.path)}
									target="_blank"
									rel="noreferrer"
									className="min-w-0 flex-1 truncate font-mono text-[0.68rem] hover:text-primary"
									title={run.path}
								>
									{run.path
										.replace(/^\.cache\/scratch\//, "")
										.replace(/\/result\.json$/, "")}
								</a>
								<span className="font-mono text-[0.68rem]">
									{passLabel(
										run.scenarios.passed,
										run.scenarios.total,
										run.scenarios.skipped,
									)}
								</span>
							</li>
						))}
					</ul>
				</Section>
			) : null}
		</div>
	);
}
