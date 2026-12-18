import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { DiffView } from "#/components/diff-view";
import { getOwnerVersionDiff } from "#/functions/game-settings";

// A document's current content against the owner's last saved version,
// loaded on demand (inline in review and plan-check rows).

type DiffData = Awaited<ReturnType<typeof getOwnerVersionDiff>>;

export function OwnerDiffBody({ data }: { data: DiffData }) {
	if (!data.hasBaseline)
		return (
			<>
				<p className="mb-1 text-[0.75rem] text-muted-foreground">
					No owner version yet: everything shows as new.
				</p>
				<DiffView
					before=""
					after={data.current ?? ""}
					beforeLabel="(no owner version)"
					afterLabel="current"
				/>
			</>
		);
	if (data.baselineMissing)
		return (
			<div className="text-[0.75rem] text-amber">
				Your saved version ({data.baselineSha256?.slice(0, 10)}) is not in git
				history, so it cannot be shown. Current file:{" "}
				{data.current === null ? "deleted" : "below"}.
				{data.current !== null ? (
					<pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-sm bg-muted p-2 font-mono text-[0.72rem] text-foreground">
						{data.current}
					</pre>
				) : null}
			</div>
		);
	return (
		<DiffView
			before={data.baselineText ?? ""}
			after={data.current ?? ""}
			beforeLabel={
				data.baselineText === null ? "(not in your version)" : "your version"
			}
			afterLabel={data.current === null ? "(deleted)" : "current"}
		/>
	);
}

export function InlineOwnerDiff({
	slug,
	docId,
}: {
	slug: string;
	docId: string;
}) {
	const [data, setData] = useState<DiffData | null>(null);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		getOwnerVersionDiff({ data: { slug, docId } })
			.then((value) => live && setData(value))
			.catch((e: unknown) => live && setError(String(e)));
		return () => {
			live = false;
		};
	}, [slug, docId]);
	if (error) return <p className="text-[0.75rem] text-bad">{error}</p>;
	if (!data)
		return <p className="text-[0.75rem] text-muted-foreground">Loading…</p>;
	return <OwnerDiffBody data={data} />;
}

export function DiffLink({ slug, docId }: { slug: string; docId: string }) {
	return (
		<Link
			to="/games/$slug/settings/diff/$docId"
			params={{ slug, docId }}
			className="font-mono text-[0.68rem] text-primary hover:underline"
			data-tip="Open the diff against your version"
		>
			diff
		</Link>
	);
}
