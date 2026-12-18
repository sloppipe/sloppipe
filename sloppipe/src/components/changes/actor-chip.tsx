import { Tip } from "#/components/ui";
import { cn } from "#/lib/utils";
import type { Actor } from "#/server/changes/classify";

// Who made a commit: "owner" for a UI save the committer committed, "agent"
// for a commit made directly in the checkout (see server/changes/classify.ts).

export function ActorChip({
	actor,
	author,
}: {
	actor: Actor;
	author?: string;
}) {
	const owner = actor.kind === "owner";
	return (
		<Tip
			tip={
				owner
					? "Saved in SlopPipe and committed by the committer"
					: `Committed directly in the checkout${author ? ` as ${author}` : ""}: an agent or a terminal edit`
			}
		>
			<span
				className={cn(
					"inline-flex h-4 items-center rounded-sm px-1 font-mono text-[0.62rem] font-bold uppercase leading-none",
					owner
						? "border text-muted-foreground"
						: "bg-accent text-accent-foreground ring-1 ring-primary/50",
				)}
			>
				{owner ? "owner" : (actor.name ?? "agent")}
			</span>
		</Tip>
	);
}
