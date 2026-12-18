import { cn } from "#/lib/utils";
import { PixelIcon } from "../pixel-icons";

// The gate track (CONTENT.md section 5): five gates in order, each passed,
// open or empty. Quiet: one row of chips, details in tooltips.

export interface GateRow {
	gate: string;
	state: "empty" | "open" | "passed";
	milestones: string[];
	blocking: { id: string; why: string }[];
}

const LABEL: Record<string, string> = {
	prototype: "Prototype",
	"vertical-slice": "Vertical slice",
	"content-complete": "Content complete",
	"release-candidate": "Release candidate",
	release: "Release",
};

const SHORT: Record<string, string> = {
	prototype: "Proto",
	"vertical-slice": "Slice",
	"content-complete": "Content",
	"release-candidate": "RC",
	release: "Release",
};

export const gateLabel = (gate: string) => LABEL[gate] ?? gate;

function tipOf(row: GateRow): string {
	if (row.state === "empty")
		return `${gateLabel(row.gate)}: no milestone carries this gate`;
	if (row.state === "passed")
		return `${gateLabel(row.gate)}: passed (${row.milestones.join(", ")} done, proven and accepted)`;
	return `${gateLabel(row.gate)}: open. ${row.blocking.map((b) => `${b.id}: ${b.why}`).join("; ")}`;
}

export function GateTrack({
	track,
	className,
}: {
	track: readonly GateRow[];
	className?: string;
}) {
	return (
		<ol
			className={cn(
				"flex items-center gap-1 overflow-x-auto [scrollbar-width:none]",
				className,
			)}
			aria-label="Gates"
			data-testid="gate-track"
		>
			{track.map((row, index) => (
				<li key={row.gate} className="flex shrink-0 items-center gap-1">
					{index ? (
						<span
							className="hidden h-px w-2 bg-border sm:block"
							aria-hidden="true"
						/>
					) : null}
					<span
						data-tip={tipOf(row)}
						title={tipOf(row)}
						data-state={row.state}
						// biome-ignore lint/a11y/noNoninteractiveTabindex: tooltip must be reachable by keyboard
						tabIndex={0}
						className={cn(
							"inline-flex h-6 items-center gap-1 rounded-sm border px-1.5 font-mono text-[0.64rem]",
							row.state === "passed" && "border-ok bg-ok/10 text-ok",
							row.state === "open" && "border-amber text-foreground",
							row.state === "empty" && "border-dashed text-muted-foreground",
						)}
					>
						<PixelIcon
							name={row.state === "passed" ? "check" : "flag"}
							size={10}
						/>
						<span className="sm:hidden">{SHORT[row.gate] ?? row.gate}</span>
						<span className="hidden sm:inline">{gateLabel(row.gate)}</span>
						{row.state === "open" ? (
							<span className="text-amber">{row.blocking.length}</span>
						) : null}
					</span>
				</li>
			))}
		</ol>
	);
}
