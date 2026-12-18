import { createFileRoute } from "@tanstack/react-router";
import { PagesList } from "#/components/pages/pages-list";
import { getPages } from "#/functions/pages";

// Area B: design pages of one game, in order (reorder, add, delete, missing sections).
export const Route = createFileRoute("/_app/games/$slug/pages/")({
	loader: ({ params }) => getPages({ data: { slug: params.slug } }),
	component: Pages,
});

function Pages() {
	const { slug } = Route.useParams();
	const { pages, templates, missing } = Route.useLoaderData();
	return (
		<PagesList
			slug={slug}
			pages={pages}
			templates={templates}
			missing={missing}
		/>
	);
}
