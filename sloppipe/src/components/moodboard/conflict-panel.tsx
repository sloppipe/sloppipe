import { DiffView } from "#/components/diff-view";
import { Button } from "#/components/ui";

// Shown when a save was refused because the file changed since it was opened:
// the diff between the version on disk (theirs) and the owner's (mine), and
// the two ways out.

export function ConflictPanel({
	what,
	theirs,
	mine,
	onTakeTheirs,
	onKeepMine,
	busy,
}: {
	what: string;
	theirs: string;
	mine: string;
	onTakeTheirs: () => void;
	onKeepMine: () => void;
	busy?: boolean;
}) {
	return (
		<div
			role="alert"
			className="mb-3 flex flex-col gap-2 rounded-md border border-amber bg-card p-2"
		>
			<div className="flex flex-wrap items-center gap-2">
				<p className="min-w-0 flex-1 text-[0.8rem] font-medium">
					{what} changed on disk while you were editing.
				</p>
				<Button onClick={onTakeTheirs} disabled={busy}>
					Use theirs
				</Button>
				<Button variant="primary" onClick={onKeepMine} disabled={busy}>
					Overwrite with mine
				</Button>
			</div>
			<DiffView
				before={theirs}
				after={mine}
				beforeLabel="on disk"
				afterLabel="yours"
			/>
		</div>
	);
}
