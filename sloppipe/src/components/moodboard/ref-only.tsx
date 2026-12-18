import { Tip } from "#/components/ui";

// The quiet "reference only" mark: every mood-board item is looked at, never
// copied into a game (CONTENT.md section 3).
export function RefOnly() {
	return (
		<Tip tip="Reference only, never shipped: kits and agents never copy it, or trace it, into a game">
			<span className="inline-flex h-4 items-center rounded-sm border px-1 font-mono text-[0.58rem] uppercase leading-none tracking-wide text-muted-foreground">
				ref only
			</span>
		</Tip>
	);
}
