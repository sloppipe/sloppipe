import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { OwnerDiffBody } from "#/components/game-settings/owner-diff";
import { Id, PageHeader } from "#/components/ui";
import { getOwnerVersionDiff } from "#/functions/game-settings";

// Area D: one document against the owner's last saved version (the
// baseline hash, found in git history).
export const Route = createFileRoute("/_app/games/$slug/settings/diff/$docId")({
	loader: async ({ params }) => {
		if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(params.docId)) throw notFound();
		return await getOwnerVersionDiff({
			data: { slug: params.slug, docId: params.docId },
		});
	},
	component: OwnerDiff,
});

function OwnerDiff() {
	const { slug } = Route.useParams();
	const data = Route.useLoaderData();
	return (
		<>
			<Link
				to="/games/$slug/settings"
				params={{ slug }}
				className="mb-2 inline-block font-mono text-[0.72rem] text-muted-foreground hover:text-primary"
			>
				← Settings
			</Link>
			<PageHeader
				icon="history"
				title={data.docId}
				tip="Current file against your last saved version"
			/>
			<div className="mb-2 flex min-w-0 flex-wrap items-center gap-x-3">
				<Id value={data.path} />
				{data.baselineRev ? (
					<span className="inline-flex items-center gap-1 text-[0.7rem] text-muted-foreground">
						your version
						<Id value={data.baselineRev} short={10} />
					</span>
				) : null}
			</div>
			<OwnerDiffBody data={data} />
		</>
	);
}
