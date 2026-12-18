import { useMemo, useState } from "react";
import { lineDiff } from "#/lib/line-diff";
import { cn } from "#/lib/utils";

// Line diff, old vs new, one column so it reads on a phone: removed lines
// red with "-", added green with "+", long lines wrap, unchanged runs fold.
//   <DiffView before={current} after={proposed} beforeLabel="pitch.md" afterLabel="proposal" />

export function DiffView({
	before,
	after,
	context = 3,
	beforeLabel = "current",
	afterLabel = "new",
}: {
	before: string;
	after: string;
	context?: number;
	beforeLabel?: string;
	afterLabel?: string;
}) {
	const [all, setAll] = useState(false);
	const diff = useMemo(
		() => lineDiff(before, after, all ? Number.MAX_SAFE_INTEGER : context),
		[before, after, context, all],
	);
	return (
		<div className="overflow-hidden rounded-md border bg-card">
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 font-mono text-[0.7rem]">
				<span className="text-bad">- {beforeLabel}</span>
				<span className="text-ok">+ {afterLabel}</span>
				<span className="ml-auto text-muted-foreground">
					{diff.same ? "no changes" : `+${diff.added} −${diff.removed}`}
				</span>
				{diff.rows.some((row) => row.kind === "fold") || all ? (
					<button
						type="button"
						className="text-primary hover:underline"
						onClick={() => setAll((value) => !value)}
					>
						{all ? "Changes only" : "Whole file"}
					</button>
				) : null}
			</div>
			{diff.same ? (
				<p className="px-3 py-3 text-[0.8rem] text-muted-foreground">
					Both versions are identical.
				</p>
			) : (
				<div className="font-mono text-[0.76rem] leading-5">
					{diff.rows.map((row, index) =>
						row.kind === "fold" ? (
							<button
								// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity beyond position
								key={index}
								type="button"
								onClick={() => setAll(true)}
								className="block w-full border-y border-dashed bg-muted/50 px-3 py-0.5 text-left text-[0.68rem] text-muted-foreground hover:text-foreground"
							>
								⋯ {row.count} unchanged {row.count === 1 ? "line" : "lines"}
							</button>
						) : (
							<div
								// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity beyond position
								key={index}
								className={cn(
									"grid grid-cols-[2.5rem_1rem_1fr] sm:grid-cols-[2.5rem_2.5rem_1rem_1fr]",
									row.kind === "add" && "bg-ok/12",
									row.kind === "del" && "bg-bad/12",
								)}
							>
								<span className="hidden select-none pr-1 text-right text-muted-foreground/70 sm:block">
									{row.oldLine ?? ""}
								</span>
								<span className="select-none pr-1 text-right text-muted-foreground/70">
									{row.newLine ?? row.oldLine ?? ""}
								</span>
								<span
									className={cn(
										"select-none text-center",
										row.kind === "add" && "text-ok",
										row.kind === "del" && "text-bad",
									)}
								>
									{row.kind === "add" ? "+" : row.kind === "del" ? "-" : ""}
								</span>
								<span className="min-w-0 whitespace-pre-wrap break-words pr-2">
									{row.text || " "}
								</span>
							</div>
						),
					)}
				</div>
			)}
		</div>
	);
}
