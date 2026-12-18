import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Feed, Filters, MarkSeenButton } from "#/components/changes/feed";
import { PageHeader } from "#/components/ui";
import { getChanges } from "#/functions/changes";

// Area B: what changed since you last looked, across all content, grouped by
// game then by commit (newest first). Filters live in the URL.

const KINDS = [
	"page",
	"goals",
	"moodboard",
	"settings",
	"idea",
	"proposal",
	"note",
	"other",
] as const;
type Kind = (typeof KINDS)[number];

export const Route = createFileRoute("/_app/changes/")({
	validateSearch: (search: Record<string, unknown>) => ({
		game:
			typeof search.game === "string" && search.game ? search.game : undefined,
		kind: KINDS.includes(search.kind as Kind)
			? (search.kind as Kind)
			: undefined,
		agent:
			search.agent === true || search.agent === "true" || search.agent === 1
				? (true as const)
				: undefined,
	}),
	loaderDeps: ({ search }) => search,
	loader: ({ deps }) =>
		getChanges({
			data: {
				...(deps.game ? { game: deps.game } : {}),
				...(deps.kind ? { kind: deps.kind } : {}),
				...(deps.agent ? { agentOnly: true } : {}),
			},
		}),
	component: Changes,
});

function Changes() {
	const data = Route.useLoaderData();
	const navigate = useNavigate({ from: "/changes/" });
	return (
		<>
			<PageHeader
				icon="changes"
				title="Changes"
				tip="Commits that touched content paths, from git log. New since your last-seen marker are highlighted."
			>
				{data.newCount > 0 ? (
					<span className="rounded-sm bg-amber px-1.5 font-mono text-[0.7rem] font-bold text-black">
						{data.newCount} new
					</span>
				) : null}
				<MarkSeenButton data={data} />
			</PageHeader>
			{data.error ? (
				<p className="mb-2 text-[0.78rem] text-bad">{data.error}</p>
			) : null}
			<Filters
				data={data}
				onChange={(next) =>
					navigate({
						search: { game: next.game, kind: next.kind, agent: next.agent },
						replace: true,
					})
				}
			/>
			<Feed data={data} />
		</>
	);
}
