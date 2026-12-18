import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { PixelIcon } from "#/components/pixel-icons";
import { fileUrl, formatTimeNY } from "#/components/studio/format";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, CopyButton, relativeTime, Tip } from "#/components/ui";
import { setAcceptance } from "#/functions/goals";
import { getBuildDetail } from "#/functions/studio";
import { cn } from "#/lib/utils";
import { gateLabel } from "../gates/gate-track";
import type { EvidenceLink } from "./plan-view";

// Per-milestone proof and the owner's decision (CONTENT.md section 5): gate,
// evidence state (from the reference CLI), acceptance, and the Accept /
// Withdraw / Reopen actions with the evidence shown before accepting.

export interface MilestoneProof {
	id: string;
	status: string;
	gate: string | null;
	evidence: {
		state: "none" | "passing" | "stale" | "failing";
		detail: string;
		results: {
			path: string;
			ok: boolean;
			scenarios: string | null;
			target: string | null;
			recorded: string | null;
			by: string | null;
			sha256: string | null;
			on_disk: boolean;
			state: string;
			detail: string;
		}[];
	};
	accepted: boolean;
	acceptance: "none" | "accepted" | "void";
	accepted_at: string | null;
	passed: boolean;
}

const STATE_CLASS: Record<string, string> = {
	passing: "border-ok text-ok",
	stale: "border-amber text-amber",
	failing: "border-bad text-bad",
	none: "border-dashed text-muted-foreground",
};

export function ProofChips({ proof }: { proof: MilestoneProof }) {
	return (
		<span className="inline-flex flex-wrap items-center gap-1">
			{proof.gate ? (
				<Tip tip={`Gate: ${gateLabel(proof.gate)}`}>
					<span className="inline-flex h-5 items-center gap-0.5 rounded-sm border px-1 font-mono text-[0.6rem]">
						<PixelIcon name="flag" size={8} />
						{proof.gate}
					</span>
				</Tip>
			) : null}
			<Tip tip={`Evidence ${proof.evidence.state}: ${proof.evidence.detail}`}>
				<span
					className={cn(
						"inline-flex h-5 items-center rounded-sm border px-1 font-mono text-[0.6rem]",
						STATE_CLASS[proof.evidence.state],
					)}
					data-testid={`evidence-${proof.id}`}
				>
					{proof.evidence.state === "none" ? "no proof" : proof.evidence.state}
				</span>
			</Tip>
			{proof.acceptance !== "none" ? (
				<Tip
					tip={
						proof.acceptance === "accepted"
							? `Accepted by you ${formatTimeNY(proof.accepted_at ?? "")}`
							: "Accepted, but the milestone changed since: accept again"
					}
				>
					<span
						className={cn(
							"inline-flex h-5 items-center gap-0.5 rounded-sm px-1 font-mono text-[0.6rem]",
							proof.acceptance === "accepted"
								? "bg-ok text-black"
								: "border border-amber text-amber line-through",
						)}
						data-testid={`accepted-${proof.id}`}
					>
						<PixelIcon name="check" size={8} />
						accepted
					</span>
				</Tip>
			) : null}
		</span>
	);
}

function Captures({ buildId }: { buildId: string }) {
	const [items, setItems] = useState<{ path: string; name: string }[] | null>(
		null,
	);
	useEffect(() => {
		let live = true;
		getBuildDetail({ data: { id: buildId } })
			.then((detail) => {
				if (live)
					setItems(
						(detail?.captureGroups ?? []).flatMap((g) => g.items).slice(0, 6),
					);
			})
			.catch(() => live && setItems([]));
		return () => {
			live = false;
		};
	}, [buildId]);
	if (!items?.length) return null;
	return (
		<div className="mt-1 flex gap-1 overflow-x-auto">
			{items.map((item) => (
				<img
					key={item.path}
					src={fileUrl(item.path)}
					alt={item.name}
					title={item.name}
					loading="lazy"
					className="h-16 shrink-0 rounded-sm border object-contain [image-rendering:pixelated]"
				/>
			))}
		</div>
	);
}

/** The Accept panel: evidence first, then the decision. */
export function AcceptPanel({
	slug,
	proof,
	links,
	disabled,
}: {
	slug: string;
	proof: MilestoneProof;
	links: Record<string, EvidenceLink>;
	/** Unsaved goal edits: save or discard them first. */
	disabled: boolean;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [busy, setBusy] = useState(false);
	const act = async (action: "accept" | "withdraw" | "reopen") => {
		if (
			action !== "accept" &&
			!(await confirm({
				title:
					action === "reopen"
						? "Reopen this milestone?"
						: "Withdraw your acceptance?",
				detail:
					action === "reopen"
						? "It goes back to active and its gate opens again."
						: "It stays done; its gate opens again until you accept it.",
				action: action === "reopen" ? "Reopen" : "Withdraw",
				danger: true,
			}))
		)
			return;
		setBusy(true);
		try {
			const outcome = await setAcceptance({
				data: { slug, id: proof.id, action },
			});
			if (
				toastOutcome(
					outcome,
					action === "accept"
						? "Accepted"
						: action === "reopen"
							? "Reopened"
							: "Acceptance withdrawn",
				)
			)
				await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};
	const buildOf = (path: string) => {
		const href = links[path]?.href ?? null;
		return href?.startsWith("/studio/build/")
			? href.slice("/studio/build/".length)
			: null;
	};
	return (
		<div
			className="mt-1.5 flex flex-col gap-1.5 rounded-sm border bg-muted/40 p-2 text-[0.78rem]"
			data-testid={`proof-${proof.id}`}
		>
			{dialog}
			{proof.evidence.results.length ? (
				<ul className="flex flex-col gap-1.5">
					{proof.evidence.results.map((r) => {
						const build = buildOf(r.path);
						return (
							<li key={r.path} className="min-w-0">
								<div className="flex flex-wrap items-center gap-x-2">
									<span
										className={cn(
											"font-mono text-[0.7rem]",
											r.state === "passing"
												? "text-ok"
												: r.state === "failing"
													? "text-bad"
													: "text-amber",
										)}
									>
										{r.scenarios ?? "?"} scenarios · {r.state}
									</span>
									{r.target ? (
										<span className="font-mono text-[0.66rem] text-muted-foreground">
											{r.target}
										</span>
									) : null}
									{r.recorded ? (
										<Tip
											tip={`Recorded ${formatTimeNY(r.recorded)} by ${r.by}`}
										>
											<time
												className="text-[0.68rem] text-muted-foreground"
												suppressHydrationWarning
											>
												{relativeTime(r.recorded)}
											</time>
										</Tip>
									) : null}
									{build ? (
										<a
											href={`/studio/build/${build}`}
											className="inline-flex items-center gap-1 font-mono text-[0.68rem] text-primary hover:underline"
										>
											<PixelIcon name="studio" size={10} />
											build
										</a>
									) : null}
									{r.sha256 ? (
										<CopyButton value={r.sha256} label="Copy result sha256" />
									) : null}
								</div>
								{r.state !== "passing" ? (
									<p className="text-[0.7rem] text-muted-foreground">
										{r.detail}
									</p>
								) : null}
								{build ? <Captures buildId={build} /> : null}
							</li>
						);
					})}
				</ul>
			) : (
				<p className="text-[0.74rem] text-muted-foreground">
					{proof.evidence.detail}
				</p>
			)}
			<div className="flex flex-wrap items-center gap-1.5">
				{proof.acceptance === "accepted" ? (
					<>
						<Button disabled={busy || disabled} onClick={() => act("withdraw")}>
							Withdraw acceptance
						</Button>
						<Button
							variant="danger"
							disabled={busy || disabled}
							onClick={() => act("reopen")}
						>
							Reopen
						</Button>
					</>
				) : proof.status === "done" ? (
					<>
						<Button
							variant="primary"
							disabled={busy || disabled}
							tip={
								proof.evidence.state === "passing"
									? "Accept: the gate counts it"
									: `Evidence is ${proof.evidence.state}: the gate stays open even when accepted`
							}
							onClick={() => act("accept")}
						>
							<PixelIcon name="check" size={10} />
							Accept
						</Button>
						{proof.acceptance === "void" ? (
							<Button
								disabled={busy || disabled}
								onClick={() => act("withdraw")}
							>
								Clear old acceptance
							</Button>
						) : null}
					</>
				) : null}
			</div>
		</div>
	);
}
