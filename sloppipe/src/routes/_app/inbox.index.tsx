import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Capture } from "#/components/inbox/capture";
import { IdeaList } from "#/components/inbox/idea-list";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented } from "#/components/segmented";
import { Empty, PageHeader } from "#/components/ui";
import { getInbox } from "#/functions/inbox";
import { cn } from "#/lib/utils";

// Area A: the idea inbox (content/inbox/*.md, newest first): quick capture,
// search, tag and status filters, bulk archive and tag.
type Show = "active" | "archived" | "all";

export const Route = createFileRoute("/_app/inbox/")({
	validateSearch: (
		search: Record<string, unknown>,
	): { q?: string; tag?: string; show?: Show } => ({
		...(typeof search.q === "string" && search.q ? { q: search.q } : {}),
		...(typeof search.tag === "string" && search.tag
			? { tag: search.tag }
			: {}),
		...(search.show === "archived" || search.show === "all"
			? { show: search.show }
			: {}),
	}),
	loaderDeps: ({ search }) => search,
	loader: ({ deps }) => getInbox({ data: deps }),
	component: Inbox,
});

function Inbox() {
	const { ideas, tags, totals } = Route.useLoaderData();
	const search = Route.useSearch();
	const navigate = useNavigate({ from: Route.fullPath });
	const [q, setQ] = useState(search.q ?? "");
	const show = search.show ?? "active";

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

	return (
		<>
			<PageHeader
				icon="inbox"
				title="Inbox"
				tip="Ideas not tied to any game: one markdown file each in content/inbox/."
			/>
			<Capture />
			<div className="mb-2 flex flex-wrap items-center gap-2">
				<div className="relative min-w-40 flex-1">
					<PixelIcon
						name="eye"
						size={14}
						className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-muted-foreground"
					/>
					<input
						type="search"
						aria-label="Search ideas"
						placeholder="Search"
						value={q}
						onChange={(event) => setQ(event.target.value)}
						className="h-8 w-full rounded-sm border bg-background pl-7 pr-2 text-[0.85rem] outline-none focus:border-ring"
					/>
				</div>
				<Segmented<Show>
					label="Which ideas"
					value={show}
					onChange={(next) =>
						void navigate({
							search: (prev) => ({
								...prev,
								show: next === "active" ? undefined : next,
							}),
						})
					}
					options={[
						{
							value: "active",
							label: `Active ${totals.active}`,
							tip: "New, kept and promoted ideas",
						},
						{
							value: "archived",
							label: `Archived ${totals.archived}`,
							tip: "Only archived ideas",
						},
						{
							value: "all",
							label: "All",
							tip: "Everything, archived included",
						},
					]}
				/>
			</div>
			{tags.length ? (
				<div className="mb-2 flex flex-wrap items-center gap-1">
					{tags.map(({ tag, count }) => (
						<button
							key={tag}
							type="button"
							aria-pressed={search.tag === tag}
							onClick={() =>
								void navigate({
									search: (prev) => ({
										...prev,
										tag: search.tag === tag ? undefined : tag,
									}),
								})
							}
							className={cn(
								"inline-flex h-6 items-center gap-1 rounded-sm border px-1.5 font-mono text-[0.68rem]",
								search.tag === tag
									? "border-primary bg-primary text-primary-foreground"
									: "text-muted-foreground hover:bg-muted hover:text-foreground",
							)}
						>
							{tag}
							<span className="opacity-60">{count}</span>
						</button>
					))}
				</div>
			) : null}
			{ideas.length === 0 ? (
				<Empty
					icon="inbox"
					title={
						search.q || search.tag
							? "No ideas match"
							: show === "archived"
								? "Nothing archived"
								: "No ideas yet"
					}
				/>
			) : (
				<IdeaList ideas={ideas} />
			)}
		</>
	);
}
