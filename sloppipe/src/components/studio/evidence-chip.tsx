import type { KitEvidence } from "#/server/studio/types";
import { Tip } from "../ui";

// A quiet chip when a kit's selftest evidence no longer matches the kit:
// `stale` (the kit changed after the recorded revision) or `dirty` (recorded
// from a tree with uncommitted changes). Fresh and unknown show nothing; the
// tooltip says what changed and how to refresh it.

export function EvidenceChip({
	evidence,
	size = "sm",
}: {
	evidence: KitEvidence;
	size?: "sm" | "md";
}) {
	if (evidence.state !== "stale" && evidence.state !== "dirty") return null;
	return (
		<Tip tip={`${evidence.detail}. Refresh: ${evidence.refresh}`}>
			<span
				className={`rounded-sm border border-amber/70 px-0.5 font-mono uppercase leading-[1.4] text-amber ${size === "md" ? "text-[0.66rem]" : "text-[0.6rem]"}`}
				data-testid={`evidence-${evidence.state}`}
			>
				{evidence.state}
			</span>
		</Tip>
	);
}
