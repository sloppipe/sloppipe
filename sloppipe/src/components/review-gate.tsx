import { Link } from "@tanstack/react-router";
import { useGame } from "#/lib/game-route";
import { PixelIcon } from "./pixel-icons";

// A game with no owner baseline yet (made outside SlopPipe, for example by
// an agent with `./gametime concept`) refuses every owner write with
// `needs-review` until the owner reviews its documents and records them as
// theirs (Settings, first save). The game layout shows ReviewBanner on every
// tab; editing controls read useReviewGate() and stay disabled with its tip.
// Concepts made in SlopPipe (New concept, Promote idea) write their own
// baseline and never show this.

export const REVIEW_TIP =
	"Not reviewed yet: review this concept in Settings and record it as your version before editing";

/** `{ blocked, tip }` for editing controls on a per-game screen. */
export function useReviewGate() {
	const game = useGame();
	return { blocked: game.needsReview === true, tip: REVIEW_TIP };
}

export function ReviewBanner({ slug }: { slug: string }) {
	return (
		<div
			className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-amber/60 bg-amber/10 px-2.5 py-1.5 text-[0.78rem]"
			role="status"
			data-testid="review-banner"
		>
			<PixelIcon name="eye" size={14} className="shrink-0 text-amber" />
			<span
				className="min-w-0 flex-1"
				title="Made outside SlopPipe. Edits are refused until you record the current documents as your version."
			>
				This concept has not been reviewed yet
			</span>
			<Link
				to="/games/$slug/settings"
				params={{ slug }}
				search={{ review: true }}
				className="chunky inline-flex h-7 shrink-0 items-center rounded-sm bg-primary px-2.5 text-[0.78rem] font-medium text-primary-foreground"
			>
				Review
			</Link>
		</div>
	);
}
