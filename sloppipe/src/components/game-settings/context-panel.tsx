import { useState } from "react";
import { CopyButton, Section, Tip } from "#/components/ui";
import type { getContextPack } from "#/functions/game-settings";
import { cn } from "#/lib/utils";

// "Agent view": exactly what `./gametime context <slug>` prints for an agent
// starting work on this game, plus the per-document permissions it states.

type Pack = Awaited<ReturnType<typeof getContextPack>>;

const ACTION_CLASS: Record<string, string> = {
	edit: "text-ok",
	propose: "text-amber",
	read: "text-muted-foreground",
};

export function ContextPanel({ pack }: { pack: Pack }) {
	const [expanded, setExpanded] = useState(false);
	if (!pack.ok)
		return (
			<Section title="Agent view">
				<p className="text-[0.78rem] text-bad">{pack.error}</p>
			</Section>
		);
	const docs = Object.entries(pack.mayChange?.docs ?? {});
	return (
		<Section
			title="Agent view"
			tip="What an agent is told for this game: the output of ./gametime context"
			aside={<CopyButton value={pack.text} label="Copy the context text" />}
		>
			<div className="mb-2 flex min-w-0 items-center gap-1 rounded-sm bg-muted px-2 py-1">
				<code className="min-w-0 flex-1 truncate font-mono text-[0.75rem]">
					{pack.command}
				</code>
				<CopyButton value={pack.command} label="Copy the command" />
			</div>
			{pack.mayChange ? (
				<div className="mb-2 flex flex-wrap gap-1">
					{docs.map(([doc, action]) => (
						<Tip key={doc} tip={`${doc}: agents ${action}`}>
							<span className="inline-flex h-5 items-center gap-1 rounded-sm border px-1.5 font-mono text-[0.66rem]">
								{doc}
								<span className={cn("uppercase", ACTION_CLASS[action])}>
									{action}
								</span>
							</span>
						</Tip>
					))}
					<Tip tip="New pages">
						<span className="inline-flex h-5 items-center gap-1 rounded-sm border border-dashed px-1.5 font-mono text-[0.66rem]">
							+page
							<span
								className={cn(
									"uppercase",
									ACTION_CLASS[pack.mayChange.new_pages],
								)}
							>
								{pack.mayChange.new_pages}
							</span>
						</span>
					</Tip>
				</div>
			) : null}
			<pre
				className={cn(
					"overflow-auto whitespace-pre-wrap break-words rounded-sm border bg-background p-2 font-mono text-[0.7rem] leading-snug",
					expanded ? "max-h-[70vh]" : "max-h-48",
				)}
				data-testid="context-text"
			>
				{pack.text}
			</pre>
			<button
				type="button"
				className="mt-1 font-mono text-[0.68rem] text-primary hover:underline"
				onClick={() => setExpanded((value) => !value)}
			>
				{expanded ? "Less" : "More"}
			</button>
		</Section>
	);
}
