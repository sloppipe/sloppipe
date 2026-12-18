import { useEffect, useState } from "react";
import { DiffView } from "#/components/diff-view";
import { PixelIcon } from "#/components/pixel-icons";
import { getChangeDiff } from "#/functions/changes";

// One file's diff, fetched when it is opened: a commit's parent versus the
// commit, or HEAD versus the working tree for rev "pending". Reference files
// (binary) are never diffed: an image gets a thumbnail, anything else a name.

type Loaded = Awaited<ReturnType<typeof getChangeDiff>>;

export function fileUrl(path: string) {
	return `/api/file/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function Thumb({ path, image }: { path: string; image: boolean }) {
	const [broken, setBroken] = useState(false);
	if (image && !broken)
		return (
			<img
				src={fileUrl(path)}
				alt=""
				loading="lazy"
				onError={() => setBroken(true)}
				className="size-10 shrink-0 rounded-sm border bg-muted object-cover"
			/>
		);
	return (
		<span className="inline-flex size-10 shrink-0 items-center justify-center rounded-sm border bg-muted text-muted-foreground">
			<PixelIcon name="file" size={18} />
		</span>
	);
}

export function FileDiff({
	rev,
	path,
	beforeLabel = "before",
	afterLabel = "after",
}: {
	rev: string;
	path: string;
	beforeLabel?: string;
	afterLabel?: string;
}) {
	const [state, setState] = useState<
		{ loading: true } | { error: string } | { data: Loaded }
	>({ loading: true });
	useEffect(() => {
		let live = true;
		setState({ loading: true });
		getChangeDiff({ data: { rev, path } })
			.then((data) => live && setState({ data }))
			.catch(
				(error: unknown) =>
					live &&
					setState({
						error: error instanceof Error ? error.message : "Could not load",
					}),
			);
		return () => {
			live = false;
		};
	}, [rev, path]);
	if ("loading" in state)
		return (
			<p className="px-1 py-2 text-[0.75rem] text-muted-foreground">Loading…</p>
		);
	if ("error" in state)
		return <p className="px-1 py-2 text-[0.75rem] text-bad">{state.error}</p>;
	const { data } = state;
	if (data.binary)
		return (
			<p className="px-1 py-2 text-[0.75rem] text-muted-foreground">
				Reference file: not diffed.
			</p>
		);
	if (data.tooLarge)
		return (
			<p className="px-1 py-2 text-[0.75rem] text-muted-foreground">
				File too large to diff here.
			</p>
		);
	return (
		<DiffView
			before={data.before ?? ""}
			after={data.after ?? ""}
			beforeLabel={data.before === null ? "(did not exist)" : beforeLabel}
			afterLabel={data.after === null ? "(removed)" : afterLabel}
		/>
	);
}
