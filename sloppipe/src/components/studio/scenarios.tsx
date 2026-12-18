import type { ScenarioView } from "#/server/studio/types";
import { StatusDot } from "../ui";

/** Pass/fail list; failures come first (the server orders them). */
export function ScenarioList({ scenarios }: { scenarios: ScenarioView[] }) {
	return (
		<ul className="divide-y">
			{scenarios.map((scenario, index) => (
				// biome-ignore lint/suspicious/noArrayIndexKey: static list; names can repeat
				<li key={`${scenario.name}-${index}`}>
					<details className="group">
						<summary className="flex cursor-pointer list-none items-center gap-1.5 py-1 [&::-webkit-details-marker]:hidden">
							<StatusDot
								ok={scenario.ok}
								tip={
									scenario.skipped
										? "Skipped: cannot run on this host"
										: scenario.ok === null
											? "No verdict"
											: scenario.ok
												? "Passed"
												: "Failed"
								}
							/>
							<span
								className={`min-w-0 flex-1 truncate text-[0.78rem] ${scenario.ok === false ? "font-semibold text-bad" : ""}`}
								title={scenario.name}
							>
								{scenario.name}
							</span>
							{scenario.captures > 0 ? (
								<span className="font-mono text-[0.64rem] text-muted-foreground">
									{scenario.captures} shots
								</span>
							) : null}
						</summary>
						{scenario.detail || scenario.lastGoodFrame ? (
							<div className="pb-1.5 pl-5 text-[0.72rem] text-muted-foreground">
								{scenario.detail ? (
									<p className="whitespace-pre-wrap break-words">
										{scenario.detail}
									</p>
								) : null}
								{scenario.lastGoodFrame ? (
									<p className="font-mono">
										last good frame: {scenario.lastGoodFrame}
									</p>
								) : null}
							</div>
						) : null}
					</details>
				</li>
			))}
		</ul>
	);
}
