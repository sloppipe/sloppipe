import { Link } from "@tanstack/react-router";
import type { BuildSummary } from "#/server/studio/types";
import { KitBadge, relativeTime, StatusDot, Tip } from "../ui";
import { fileUrl, formatTimeNY, passLabel } from "./format";
import { StudioIcon } from "./icons";

/** Tooltip for a protected game that has no kit run: what verifies it instead. */
export function protectedTip(build: Pick<BuildSummary, "protected">): string {
	const check = build.protected?.check;
	return `Protected game: not rebuilt or re-run through the kit CLI. Verified by the kit's protected check${check ? ` (${check})` : ""}. No kit result is recorded.`;
}

/** One example or game as a dense row: thumbnail, name, target, verdict. */
export function BuildRow({
	build,
	showKit = false,
}: {
	build: BuildSummary;
	showKit?: boolean;
}) {
	return (
		<Link
			to="/studio/build/$id"
			params={{ id: build.id }}
			className="flex items-center gap-2 py-1.5 hover:bg-muted/60"
		>
			<span className="size-11 shrink-0 overflow-hidden rounded-sm border bg-muted">
				{build.thumb ? (
					<img
						src={fileUrl(build.thumb)}
						alt=""
						loading="lazy"
						decoding="async"
						className="size-full object-cover [image-rendering:pixelated]"
					/>
				) : null}
			</span>
			<span className="min-w-0 flex-1">
				<span className="flex items-center gap-1.5">
					{showKit ? <KitBadge kit={build.kit} /> : null}
					<span className="truncate text-[0.82rem] font-medium">
						{build.title}
					</span>
					{build.playable ? (
						<Tip tip="Playable in the browser">
							<StudioIcon name="play" size={11} className="text-primary" />
						</Tip>
					) : null}
				</span>
				<span className="block truncate font-mono text-[0.66rem] text-muted-foreground">
					{[build.target, build.recipe].filter(Boolean).join(" · ")}
					{build.captureCount ? ` · ${build.captureCount} shots` : ""}
				</span>
			</span>
			{!build.hasResult && build.protected ? (
				<Tip tip={protectedTip(build)}>
					<span className="flex shrink-0 flex-col items-end gap-0.5 font-mono">
						<span className="inline-flex items-center gap-1 text-[0.7rem]">
							<StatusDot ok={null} tip={protectedTip(build)} />
							protected
						</span>
						<span className="text-[0.64rem] text-muted-foreground">
							verified by the kit's protected check
						</span>
					</span>
				</Tip>
			) : (
				<span className="flex shrink-0 flex-col items-end gap-0.5">
					<span className="inline-flex items-center gap-1 font-mono text-[0.7rem]">
						<StatusDot
							ok={build.ok}
							tip={
								build.hasResult
									? build.ok
										? "Passed"
										: "Not green"
									: "No result.json on disk"
							}
						/>
						{build.hasResult
							? passLabel(
									build.scenarios.passed,
									build.scenarios.total,
									build.scenarios.skipped,
								)
							: "no run"}
					</span>
					<Tip tip={formatTimeNY(build.timestamp)}>
						<time
							className="text-[0.64rem] text-muted-foreground"
							suppressHydrationWarning
						>
							{relativeTime(build.timestamp)}
						</time>
					</Tip>
				</span>
			)}
		</Link>
	);
}
