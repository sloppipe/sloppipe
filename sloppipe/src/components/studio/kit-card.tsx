import { Link } from "@tanstack/react-router";
import type { KitCard as Card } from "#/server/studio/types";
import { Id, KitBadge, kitStyle, relativeTime, StatusDot, Tip } from "../ui";
import { EvidenceChip } from "./evidence-chip";
import { fileUrl, formatTimeNY } from "./format";
import { StudioIcon } from "./icons";

function verdictTip(card: Card): string {
	if (!card.present)
		return `No selftest recorded: run ./gametime selftest --kit ${card.kit}`;
	if (card.ok) return `Selftest passed ${relativeTime(card.timestamp)}`;
	return `Selftest not green${card.blockers.length ? `: ${card.blockers.join("; ")}` : ""}`;
}

export function KitCard({ card }: { card: Card }) {
	return (
		<article
			className="flex gap-2 rounded-md border bg-card p-2"
			style={kitStyle(card.kit)}
		>
			<Link
				to="/studio/kit/$kit"
				params={{ kit: card.kit }}
				className="size-16 shrink-0 overflow-hidden rounded-sm border bg-muted"
				aria-label={`${card.title} details`}
			>
				{card.thumb ? (
					<img
						src={fileUrl(card.thumb)}
						alt=""
						loading="lazy"
						decoding="async"
						className="size-full object-cover [image-rendering:pixelated]"
					/>
				) : null}
			</Link>
			<div className="min-w-0 flex-1">
				<div className="flex items-center gap-1.5">
					<Link to="/studio/kit/$kit" params={{ kit: card.kit }}>
						<KitBadge kit={card.kit} />
					</Link>
					<StatusDot
						ok={card.present ? card.ok : null}
						tip={verdictTip(card)}
					/>
					<Tip
						tip={`Last selftest ${formatTimeNY(card.timestamp)}`}
						className="ml-auto"
					>
						<time
							className="text-[0.68rem] text-muted-foreground"
							suppressHydrationWarning
						>
							{relativeTime(card.timestamp)}
						</time>
					</Tip>
				</div>
				<p className="mt-0.5 truncate text-[0.78rem]" title={card.title}>
					{card.title}
				</p>
				<div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[0.66rem] text-muted-foreground">
					{card.targets.map((target) => (
						<Tip
							key={target.id}
							tip={`${target.title ?? target.id}: ${target.ok === null ? "no result" : target.ok ? "selftest passed" : "selftest failed"}`}
						>
							<span
								className={
									target.ok === false ? "text-bad" : target.ok ? "text-ok" : ""
								}
							>
								{target.id} {target.scenarios ?? "–"}
							</span>
						</Tip>
					))}
					<span>· {card.recipes.join(", ") || "no recipes"}</span>
				</div>
				<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
					{card.rev ? (
						<span className="inline-flex items-center gap-1">
							<Id value={card.rev} short={10} />
							<EvidenceChip evidence={card.evidence} />
						</span>
					) : null}
					{card.blockers.map((blocker) => (
						<Tip key={blocker} tip={blocker}>
							<span className="max-w-40 truncate rounded-sm bg-bad/15 px-1 font-mono text-[0.62rem] text-bad">
								blocker
							</span>
						</Tip>
					))}
					{card.limits.map((limit) => (
						<Tip key={limit} tip={limit}>
							<span className="rounded-sm bg-muted px-1 font-mono text-[0.62rem] text-muted-foreground">
								limit
							</span>
						</Tip>
					))}
				</div>
				{card.examples.length > 0 ? (
					<div className="mt-1 flex flex-wrap gap-1">
						{card.examples.map((example) => (
							<Link
								key={example.id}
								to="/studio/build/$id"
								params={{ id: example.id }}
								className="inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 font-mono text-[0.64rem] hover:bg-muted"
								data-tip={`${example.title} (${example.target ?? "?"})${example.playable ? ", playable" : ""}`}
							>
								{example.playable ? (
									<StudioIcon name="play" size={9} className="text-primary" />
								) : null}
								<span className="truncate">
									{example.title}
									{card.examples.filter((e) => e.title === example.title)
										.length > 1
										? ` · ${example.target}`
										: ""}
								</span>
							</Link>
						))}
					</div>
				) : (
					<p className="mt-1 font-mono text-[0.64rem] text-muted-foreground">
						no example on disk
					</p>
				)}
			</div>
		</article>
	);
}
