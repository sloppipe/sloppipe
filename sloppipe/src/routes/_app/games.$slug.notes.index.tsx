import { createFileRoute } from "@tanstack/react-router";
import { ContentPage } from "#/components/content-page";
import { PixelIcon } from "#/components/pixel-icons";
import { Empty, Id, relativeTime, Tip } from "#/components/ui";
import { getNotes } from "#/functions/notes";

// Area D: agent notes (content/games/<slug>/notes/**.md), newest first,
// rendered read-only, each with its recent git history. Agents write them
// in every mode; the owner reads them here.
export const Route = createFileRoute("/_app/games/$slug/notes/")({
	loader: ({ params }) => getNotes({ data: { slug: params.slug } }),
	component: Notes,
});

function Notes() {
	const { notes } = Route.useLoaderData();
	if (!notes.length)
		return (
			<Empty
				icon="note"
				title="No agent notes"
				detail={
					<>
						Agents write them with{" "}
						<code className="font-mono">./gametime note</code>.
					</>
				}
			/>
		);
	return (
		<div className="flex flex-col gap-2">
			{notes.map((note, index) => (
				<details
					key={note.path}
					open={index < 3}
					className="group rounded-md border bg-card"
				>
					<summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
						<PixelIcon
							name="note"
							size={14}
							className="shrink-0 text-muted-foreground"
						/>
						<span className="min-w-0 flex-1 truncate font-medium">
							{note.title}
						</span>
						{note.page ? (
							<Tip tip="About this document">
								<span className="font-mono text-[0.66rem] text-muted-foreground">
									{note.page}
								</span>
							</Tip>
						) : null}
						{note.author ? (
							<span className="hidden font-mono text-[0.66rem] text-muted-foreground sm:inline">
								{note.author}
							</span>
						) : null}
						<time
							className="shrink-0 text-[0.7rem] text-muted-foreground"
							suppressHydrationWarning
							title={note.when ?? undefined}
						>
							{relativeTime(note.when)}
						</time>
					</summary>
					<div className="border-t px-2 pb-2 pt-2">
						{note.error ? (
							<p className="mb-1 text-[0.75rem] text-bad">{note.error}</p>
						) : null}
						<ContentPage
							path={note.path}
							markdown
							body={note.body}
							frontMatter={note.author ? { author: note.author } : {}}
						/>
						{note.history.length ? (
							<div className="mt-2">
								<p className="mb-0.5 flex items-center gap-1 font-mono text-[0.62rem] uppercase text-muted-foreground">
									<PixelIcon name="history" size={10} />
									history
								</p>
								<ul className="divide-y rounded-sm border">
									{note.history.map((commit) => (
										<li
											key={commit.sha}
											className="flex flex-wrap items-center gap-x-2 px-2 py-0.5 text-[0.75rem]"
										>
											<Id value={commit.sha} short={8} />
											<span className="min-w-0 flex-1 truncate">
												{commit.subject}
											</span>
											<time
												className="text-[0.68rem] text-muted-foreground"
												suppressHydrationWarning
												title={commit.committedAt}
											>
												{relativeTime(commit.committedAt)}
											</time>
										</li>
									))}
								</ul>
							</div>
						) : (
							<p className="mt-1 font-mono text-[0.64rem] text-muted-foreground">
								not committed yet
							</p>
						)}
					</div>
				</details>
			))}
		</div>
	);
}
