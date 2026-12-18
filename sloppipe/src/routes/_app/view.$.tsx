import { createFileRoute } from "@tanstack/react-router";
import { ContentPage } from "#/components/content-page";
import { Empty, PageHeader } from "#/components/ui";
import { getPage } from "#/functions/app";

// Generic read-only page view for any readable content file. Wave 2 builds
// the editors and section templates on top of this.
export const Route = createFileRoute("/_app/view/$")({
	loader: ({ params }) => getPage({ data: { path: params._splat ?? "" } }),
	component: View,
});

function View() {
	const page = Route.useLoaderData();
	if (!page.ok)
		return (
			<Empty icon="file" title="Cannot show this file" detail={page.error} />
		);
	const title =
		(typeof page.frontMatter.title === "string" && page.frontMatter.title) ||
		page.path.split("/").pop() ||
		page.path;
	return (
		<>
			<PageHeader icon="file" title={title} />
			<ContentPage {...page} />
		</>
	);
}
