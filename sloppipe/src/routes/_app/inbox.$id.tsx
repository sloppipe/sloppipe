import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { IdeaEditor } from "#/components/inbox/idea-editor";
import { Empty } from "#/components/ui";
import { getIdea } from "#/functions/inbox";

// Area A: one idea: edit, files, status, promotion to a concept.
export const Route = createFileRoute("/_app/inbox/$id")({
	loader: async ({ params }) => {
		if (!/^\d{8}-[a-z0-9][a-z0-9-]{0,40}$/.test(params.id)) throw notFound();
		const idea = await getIdea({ data: { id: params.id } });
		if (!idea.found) throw notFound();
		return idea;
	},
	component: Idea,
	notFoundComponent: () => (
		<Empty icon="inbox" title="No such idea">
			<Link to="/inbox" className="text-[0.8rem] text-primary underline">
				Inbox
			</Link>
		</Empty>
	),
});

function Idea() {
	const idea = Route.useLoaderData();
	return <IdeaEditor key={idea.id} data={idea} />;
}
