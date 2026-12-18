import { createFileRoute } from "@tanstack/react-router";
import { KitCard } from "#/components/studio/kit-card";
import { PageHeader } from "#/components/ui";
import { getStudioIndex } from "#/functions/studio";

export const Route = createFileRoute("/_app/studio/")({
	loader: () => getStudioIndex(),
	component: StudioIndex,
});

function StudioIndex() {
	const { kits, totals, other } = Route.useLoaderData();
	return (
		<>
			<PageHeader
				icon="studio"
				title="Studio"
				tip={`Read only. Kits from platforms/*/kit.json, selftest state from status.json, examples from result.json files under .cache/scratch and games/. ${other.proofs} proof runs (negative and edit checks) and ${other.others} other runs are listed on each kit page.`}
			>
				<span className="font-mono text-[0.72rem] text-muted-foreground">
					{totals.green}/{totals.kits} kits green · {totals.examples} examples ·{" "}
					{totals.playable} playable
				</span>
			</PageHeader>
			<div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
				{kits.map((card) => (
					<KitCard key={card.kit} card={card} />
				))}
			</div>
		</>
	);
}
