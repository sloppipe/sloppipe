import { Link } from "@tanstack/react-router";
import { PixelIcon } from "#/components/pixel-icons";
import type { CommitIssue } from "#/server/commit-status/status";

/**
 * Quiet shell banner for the host commit service: a failed run or push, the
 * checkout off its branch, no run for 30 minutes, plan-check violations (one
 * line per game, linked). Details live on Settings. Hidden when all is well.
 */
export function CommitBanner({ issues }: { issues: readonly CommitIssue[] }) {
	if (issues.length === 0) return null;
	return (
		<div
			className="mb-3 flex items-start gap-2 rounded-md border border-amber/60 bg-amber/10 px-2.5 py-1.5 text-[0.78rem]"
			role="status"
			data-testid="commit-banner"
		>
			<PixelIcon name="pipe" size={14} className="mt-0.5 shrink-0 text-amber" />
			<ul className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5">
				{issues.map((issue) => (
					<li
						key={`${issue.kind}:${issue.slug ?? issue.text}`}
						className="min-w-0"
						data-tip={issue.tip}
						title={issue.tip}
					>
						{issue.slug ? (
							<Link
								to="/games/$slug"
								params={{ slug: issue.slug }}
								className="underline decoration-dotted underline-offset-2 hover:text-foreground"
							>
								{issue.text}
							</Link>
						) : (
							issue.text
						)}
					</li>
				))}
			</ul>
			<Link
				to="/settings"
				hash="commit-service"
				className="shrink-0 text-muted-foreground hover:text-foreground"
				data-tip="Commit service details"
				aria-label="Commit service details"
			>
				<PixelIcon name="settings" size={14} />
			</Link>
		</div>
	);
}
