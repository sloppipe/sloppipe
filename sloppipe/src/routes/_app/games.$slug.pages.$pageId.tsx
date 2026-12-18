import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { PageScreen } from "#/components/pages/page-screen";
import { Empty } from "#/components/ui";
import { getPageDoc, getPageHistory } from "#/functions/pages";

// Area B: one design page: read, edit and history tabs (?view=edit|history).
export const Route = createFileRoute("/_app/games/$slug/pages/$pageId")({
	validateSearch: (
		search: Record<string, unknown>,
	): { view?: "edit" | "history" } =>
		search.view === "edit" || search.view === "history"
			? { view: search.view }
			: {},
	loader: async ({ params }) => {
		if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(params.pageId)) throw notFound();
		const data = { slug: params.slug, pageId: params.pageId };
		const [page, history] = await Promise.all([
			getPageDoc({ data }),
			getPageHistory({ data }),
		]);
		if (!page.found) throw notFound();
		return { page, history };
	},
	component: Page,
	notFoundComponent: () => {
		const { slug } = Route.useParams();
		return (
			<Empty icon="page" title="No such page">
				<Link
					to="/games/$slug/pages"
					params={{ slug }}
					className="text-[0.8rem] text-primary underline"
				>
					All pages
				</Link>
			</Empty>
		);
	},
});

function Page() {
	const { slug } = Route.useParams();
	const { view } = Route.useSearch();
	const { page, history } = Route.useLoaderData();
	return (
		<PageScreen
			key={page.pageId}
			slug={slug}
			page={page}
			history={history}
			view={view ?? "read"}
		/>
	);
}
