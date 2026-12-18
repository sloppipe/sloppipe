import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { PixelIcon } from "#/components/pixel-icons";
import { toastOutcome } from "#/components/toast";
import { Button, Id, relativeTime, Section, Tip } from "#/components/ui";
import {
	acceptCurrentVersion,
	type getPlanCheck,
	revertToOwnerVersion,
} from "#/functions/game-settings";
import { DiffLink, InlineOwnerDiff } from "./owner-diff";

// `./gametime plancheck <slug>` for this game: pass, or each violating
// document with what differs, and the owner's two ways out: accept the
// current content as theirs, or revert it to their version from git.

type PlanCheck = Awaited<ReturnType<typeof getPlanCheck>>;

const RULE_TIP: Record<string, string> = {
	settings: "settings.json changed outside the owner's tools",
	locked: "The document is locked",
	strict: "Strict mode: agents read only",
	guided: "Guided mode: changes need an accepted proposal",
	invalid: "The content does not validate",
	baseline:
		"No reviewed save to check against: save the plan as reviewed (the baseline file is missing or was deleted)",
};

export function PlanCheckPanel({
	slug,
	check,
}: {
	slug: string;
	check: PlanCheck;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [busy, setBusy] = useState<string | null>(null);
	const [open, setOpen] = useState<string | null>(null);

	const accept = async (v: PlanCheck["violations"][number]) => {
		if (!v.doc) return;
		const ok = await confirm({
			title: `Accept ${v.doc} as your version?`,
			detail: (
				<>
					The current content ({v.change}) becomes your saved version; the plan
					check stops flagging it.
				</>
			),
			action: "Accept current",
		});
		if (!ok) return;
		setBusy(v.path);
		try {
			const outcome = await acceptCurrentVersion({
				data: { slug, docId: v.doc, expectedSha256: v.current },
			});
			// Refused because it changed since this list loaded: show the fresh state.
			if (
				toastOutcome(outcome, `${v.doc} recorded as your version`) ||
				(!outcome.ok && outcome.code === "needs-review")
			)
				await router.invalidate();
		} finally {
			setBusy(null);
		}
	};

	const revert = async (v: PlanCheck["violations"][number]) => {
		if (!v.doc || !v.revert?.rev) return;
		const deleting = v.revert.action === "delete";
		const ok = await confirm({
			title: deleting ? `Delete ${v.doc}?` : `Revert ${v.doc}?`,
			danger: true,
			detail: (
				<>
					{deleting
						? "This page is not in your saved version; reverting deletes it."
						: `Restores your version from ${v.revert.rev.slice(0, 10)}${v.revert.subject ? ` (${v.revert.subject})` : ""}.`}{" "}
					The current text stays in git history.
					{v.revert.alsoRecords.length ? (
						<span className="mt-1 block text-amber">
							Reverting settings out of open mode also records these as your
							version: {v.revert.alsoRecords.join(", ")}. Revert or accept them
							first if you have not reviewed them.
						</span>
					) : null}
				</>
			),
			action: deleting ? "Delete" : "Revert",
		});
		if (!ok) return;
		setBusy(v.path);
		try {
			const outcome = await revertToOwnerVersion({
				data: { slug, docId: v.doc, expectedSha256: v.current },
			});
			if (
				toastOutcome(
					outcome,
					deleting ? `${v.doc} deleted` : `${v.doc} reverted`,
				)
			)
				await router.invalidate();
		} finally {
			setBusy(null);
		}
	};

	const status = !check.ran ? (
		<span className="font-mono text-[0.7rem] text-bad">error</span>
	) : check.ok ? (
		<Tip
			tip={
				check.baseline
					? "Nothing guarded differs from your version"
					: "No owner baseline yet: nothing is guarded until your first save"
			}
		>
			<span className="inline-flex items-center gap-1 font-mono text-[0.7rem] text-ok">
				<PixelIcon name="check" size={12} />
				{check.baseline ? "pass" : "pass · no baseline"}
			</span>
		</Tip>
	) : (
		<span className="inline-flex items-center gap-1 font-mono text-[0.7rem] text-bad">
			<PixelIcon name="cross" size={12} />
			fail · {check.violations.length}
		</span>
	);

	return (
		<Section
			title="Plan check"
			tip="./gametime plancheck: guarded documents that differ from your last saved version"
			aside={
				<>
					{status}
					<Button
						variant="ghost"
						onClick={() => router.invalidate()}
						tip="Run again"
					>
						<PixelIcon name="refresh" size={12} />
					</Button>
				</>
			}
		>
			{dialog}
			{check.error ? (
				<p className="text-[0.78rem] text-bad">{check.error}</p>
			) : check.violations.length === 0 ? (
				<p className="font-mono text-[0.75rem] text-muted-foreground">
					./gametime plancheck {slug}: ok
				</p>
			) : (
				<ul className="-my-1 divide-y" data-testid="violations">
					{check.violations.map((v) => (
						<li key={`${v.rule}:${v.path}`} className="py-2">
							<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
								<Tip tip={RULE_TIP[v.rule] ?? v.rule}>
									<span className="rounded-sm bg-bad/15 px-1 font-mono text-[0.62rem] uppercase text-bad">
										{v.rule}
									</span>
								</Tip>
								<span className="font-medium">{v.doc ?? "content"}</span>
								{v.change ? (
									<span className="font-mono text-[0.64rem] uppercase text-amber">
										{v.change}
									</span>
								) : null}
								{v.doc ? (
									<button
										type="button"
										className="font-mono text-[0.68rem] text-primary hover:underline"
										onClick={() => setOpen(open === v.path ? null : v.path)}
									>
										{open === v.path ? "hide" : "show"}
									</button>
								) : null}
								{v.doc ? <DiffLink slug={slug} docId={v.doc} /> : null}
							</div>
							<div className="mt-0.5 flex min-w-0">
								<Id value={v.path} />
							</div>
							<p className="text-[0.75rem] text-muted-foreground">{v.detail}</p>
							{open === v.path && v.doc ? (
								<div className="mt-1.5">
									<InlineOwnerDiff slug={slug} docId={v.doc} />
								</div>
							) : null}
							{v.doc ? (
								<div className="mt-1.5 flex flex-wrap items-center gap-2">
									<Button
										disabled={busy !== null}
										onClick={() => accept(v)}
										tip="Record the current content as your version (owner save)"
									>
										<PixelIcon name="check" size={12} />
										Accept current
									</Button>
									{v.revert?.rev ? (
										<Button
											disabled={busy !== null}
											onClick={() => revert(v)}
											tip={
												v.revert.action === "delete"
													? "Delete the page: it is not in your version"
													: `Restore your version from ${v.revert.rev.slice(0, 10)}${v.revert.committedAt ? ` (${relativeTime(v.revert.committedAt)})` : ""}`
											}
										>
											<PixelIcon name="history" size={12} />
											{v.revert.action === "delete" ? "Delete page" : "Revert"}
										</Button>
									) : (
										<span className="text-[0.72rem] text-amber">
											Cannot revert: {v.revert?.unavailable ?? "no revision"}
										</span>
									)}
								</div>
							) : null}
						</li>
					))}
				</ul>
			)}
		</Section>
	);
}
