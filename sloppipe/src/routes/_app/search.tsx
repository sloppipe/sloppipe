import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { PixelIcon, type PixelIconName } from "#/components/pixel-icons";
import { Empty, PageHeader, relativeTime } from "#/components/ui";
import { searchContent } from "#/functions/search";
import { cn } from "#/lib/utils";
import {
	type HitTarget,
	KIND_LABEL,
	SEARCH_KINDS,
	type SearchKind,
} from "#/server/search/search";

// Global search: games by title, and every idea, design page, note, proposal,
// goal list and mood board, across all games. Reads the rebuildable index; the query lives in the
// URL so a result list can be reloaded and shared.
const KIND_ICON: Record<SearchKind, PixelIconName> = {
	game: "cart",
	idea: "inbox",
	page: "page",
	note: "note",
	proposal: "proposal",
	goals: "goal",
	moodboard: "board",
};

export const Route = createFileRoute("/_app/search")({
	validateSearch: (
		search: Record<string, unknown>,
	): { q?: string; kind?: SearchKind } => ({
		...(typeof search.q === "string" && search.q ? { q: search.q } : {}),
		...(SEARCH_KINDS.includes(search.kind as SearchKind)
			? { kind: search.kind as SearchKind }
			: {}),
	}),
	loaderDeps: ({ search }) => search,
	loader: ({ deps }) => searchContent({ data: deps }),
	component: Search,
});

function HitLink({
	target,
	className,
	children,
}: {
	target: HitTarget;
	className: string;
	children: ReactNode;
}) {
	switch (target.to) {
		case "idea":
			return (
				<Link to="/inbox/$id" params={{ id: target.id }} className={className}>
					{children}
				</Link>
			);
		case "page":
			return (
				<Link
					to="/games/$slug/pages/$pageId"
					params={{ slug: target.slug, pageId: target.pageId }}
					className={className}
				>
					{children}
				</Link>
			);
		case "proposal":
			return (
				<Link
					to="/games/$slug/proposals/$proposalId"
					params={{ slug: target.slug, proposalId: target.proposalId }}
					className={className}
				>
					{children}
				</Link>
			);
		case "game":
			return (
				<Link
					to="/games/$slug"
					params={{ slug: target.slug }}
					className={className}
				>
					{children}
				</Link>
			);
		case "notes":
			return (
				<Link
					to="/games/$slug/notes"
					params={{ slug: target.slug }}
					className={className}
				>
					{children}
				</Link>
			);
		case "goals":
			return (
				<Link
					to="/games/$slug/goals"
					params={{ slug: target.slug }}
					className={className}
				>
					{children}
				</Link>
			);
		case "moodboard":
			return (
				<Link
					to="/games/$slug/moodboard"
					params={{ slug: target.slug }}
					className={className}
				>
					{children}
				</Link>
			);
	}
}

function Search() {
	const { hits, more, available } = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const [q, setQ] = useState(search.q ?? "");
	const input = useRef<HTMLInputElement>(null);

	useEffect(() => input.current?.focus(), []);

	// Search as you type, without a request per key.
	useEffect(() => {
		if (q === (search.q ?? "")) return;
		const timer = setTimeout(
			() =>
				void navigate({
					search: (prev) => ({ ...prev, q: q || undefined }),
					replace: true,
				}),
			250,
		);
		return () => clearTimeout(timer);
	}, [q, search.q, navigate]);

	const asked = (search.q ?? "").trim() !== "";
	return (
		<>
			<PageHeader
				icon="search"
				title="Search"
				tip="Games by title, and every idea, design page, note, proposal, goal list and mood board. Every word must match; a word matches from its start."
			/>
			<div className="relative mb-2">
				<PixelIcon
					name="search"
					size={14}
					className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
				/>
				<input
					ref={input}
					type="search"
					aria-label="Search all plans"
					placeholder="Search all plans"
					value={q}
					onChange={(event) => setQ(event.target.value)}
					className="h-9 w-full rounded-sm border bg-background pl-7 pr-2 text-[0.9rem] outline-none focus:border-ring"
				/>
			</div>
			<div className="mb-2 flex flex-wrap items-center gap-1">
				{([undefined, ...SEARCH_KINDS] as const).map((kind) => (
					<button
						key={kind ?? "all"}
						type="button"
						aria-pressed={search.kind === kind}
						onClick={() =>
							void navigate({
								search: (prev) => ({ ...prev, kind }),
								replace: true,
							})
						}
						className={cn(
							"inline-flex h-6 items-center rounded-sm border px-1.5 font-mono text-[0.68rem] uppercase",
							search.kind === kind
								? "border-primary bg-primary text-primary-foreground"
								: "text-muted-foreground hover:bg-muted hover:text-foreground",
						)}
					>
						{kind ? KIND_LABEL[kind] : "All"}
					</button>
				))}
				{asked && available ? (
					<span
						className="ml-auto font-mono text-[0.68rem] text-muted-foreground"
						data-testid="search-count"
					>
						{hits.length}
						{more ? "+" : ""} {hits.length === 1 ? "result" : "results"}
					</span>
				) : null}
			</div>
			{!available ? (
				<Empty
					icon="search"
					title="The index cannot be read"
					detail="Search reads the content index in the database. Rebuild it in Settings."
				/>
			) : !asked ? (
				<Empty
					icon="search"
					title="Search all plans"
					detail="Type a word or two. Press / anywhere to come back here."
				/>
			) : hits.length === 0 ? (
				<Empty
					icon="search"
					title="Nothing found"
					detail="Every word has to match. Try fewer or shorter words."
				/>
			) : (
				<ul className="divide-y rounded-md border bg-card" data-testid="hits">
					{hits.map((hit) => (
						<li key={hit.path}>
							<HitLink
								target={hit.target}
								className="flex items-start gap-2 px-2 py-2 hover:bg-muted"
							>
								<PixelIcon
									name={KIND_ICON[hit.kind]}
									size={18}
									className="mt-0.5 shrink-0 text-muted-foreground"
								/>
								<span className="min-w-0 flex-1">
									<span className="flex items-baseline gap-2">
										<span className="truncate font-medium">{hit.title}</span>
										<span className="ml-auto shrink-0 text-[0.7rem] text-muted-foreground">
											{relativeTime(hit.modifiedAt)}
										</span>
									</span>
									{hit.snippet.length ? (
										<span className="line-clamp-2 text-[0.78rem] text-muted-foreground">
											{hit.snippet.map((part, index) =>
												part.hit ? (
													<mark
														// biome-ignore lint/suspicious/noArrayIndexKey: parts are static per hit
														key={index}
														className="rounded-[2px] bg-amber/25 px-0.5 text-foreground"
													>
														{part.text}
													</mark>
												) : (
													// biome-ignore lint/suspicious/noArrayIndexKey: parts are static per hit
													<span key={index}>{part.text}</span>
												),
											)}
										</span>
									) : null}
									<span className="mt-0.5 flex items-center gap-1.5 font-mono text-[0.62rem] uppercase text-muted-foreground">
										<span>{KIND_LABEL[hit.kind]}</span>
										<span className="normal-case text-primary">
											{hit.slug ?? "inbox"}
										</span>
									</span>
								</span>
							</HitLink>
						</li>
					))}
				</ul>
			)}
		</>
	);
}
