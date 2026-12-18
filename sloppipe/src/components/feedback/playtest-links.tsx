import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { Field, Select, TextInput } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented } from "#/components/segmented";
import { toastError, toastOk } from "#/components/toast";
import { Button, CopyButton, relativeTime, Tip } from "#/components/ui";
import { createPlaytestLink, revokePlaytestLink } from "#/functions/playtest";
import { cn } from "#/lib/utils";

// Shareable playtest links for one game (and optionally one build): create
// with a label, expiry and an optional response cap; copy; turn off.

export interface LinkRow {
	id: string;
	buildId: string;
	label: string;
	createdAt: string;
	expiresAt: string;
	revokedAt: string | null;
	maxResponses: number | null;
	responses: number;
	lastResponseAt: string | null;
	state: "active" | "expired" | "revoked" | "full";
	path: string;
}

const STATE_CLASS: Record<LinkRow["state"], string> = {
	active: "text-ok",
	full: "text-amber",
	expired: "text-muted-foreground",
	revoked: "text-muted-foreground line-through",
};

const ny = (iso: string | null) =>
	iso
		? new Date(iso).toLocaleString("en-US", {
				timeZone: "America/New_York",
				dateStyle: "medium",
				timeStyle: "short",
			})
		: "";

export function PlaytestLinks({
	slug,
	links,
	publicOrigin,
	buildId,
	builds,
}: {
	slug: string;
	links: readonly LinkRow[];
	publicOrigin: string | null;
	/** Fixed build (Studio build page); otherwise pick from `builds`. */
	buildId?: string;
	builds?: readonly { id: string; title: string; target: string | null }[];
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [label, setLabel] = useState("");
	const [days, setDays] = useState<"1" | "7" | "30">("7");
	const [cap, setCap] = useState("");
	const [build, setBuild] = useState(buildId ?? builds?.[0]?.id ?? "");
	const [busy, setBusy] = useState(false);
	const origin =
		publicOrigin ??
		(typeof window === "undefined" ? "" : window.location.origin);
	const buildTitle = (id: string) => {
		const b = builds?.find((x) => x.id === id);
		return b ? `${b.title}${b.target ? ` · ${b.target}` : ""}` : id;
	};

	const create = async () => {
		if (!label.trim() || !build || busy) return;
		const max = cap.trim() ? Number(cap) : null;
		if (max !== null && !(Number.isInteger(max) && max >= 1 && max <= 1000)) {
			toastError("Response cap is 1 to 1000");
			return;
		}
		setBusy(true);
		try {
			const out = await createPlaytestLink({
				data: {
					slug,
					buildId: build,
					label,
					days: Number(days) as 1 | 7 | 30,
					maxResponses: max,
				},
			});
			if (!out.ok) {
				toastError(out.error);
				return;
			}
			setLabel("");
			setCap("");
			await navigator.clipboard
				?.writeText(`${origin}${out.link.path}`)
				.catch(() => {});
			toastOk("Link created and copied");
			await router.invalidate();
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const revoke = async (link: LinkRow) => {
		if (
			!(await confirm({
				title: `Turn off "${link.label}"?`,
				detail: "Anyone with the link gets a closed page from now on.",
				action: "Turn off",
				danger: true,
			}))
		)
			return;
		try {
			const out = await revokePlaytestLink({ data: { id: link.id } });
			if (!out.ok) toastError(out.error);
			else toastOk("Link turned off");
			await router.invalidate();
		} catch (error) {
			toastError(error);
		}
	};

	const canCreate = Boolean(buildId) || Boolean(builds?.length);
	return (
		<div className="flex flex-col gap-2" data-testid="playtest-links">
			{dialog}
			{canCreate ? (
				<div className="flex flex-col gap-1.5 rounded-sm border bg-muted/30 p-2">
					<Field label="Label">
						<TextInput
							value={label}
							maxLength={80}
							placeholder="friends, round 1"
							aria-label="Link label"
							onChange={(event) => setLabel(event.target.value)}
						/>
					</Field>
					{buildId ? null : (
						<Field label="Build">
							<Select
								value={build}
								aria-label="Build"
								options={(builds ?? []).map((b) => ({
									value: b.id,
									label: buildTitle(b.id),
								}))}
								onChange={(event) => setBuild(event.target.value)}
							/>
						</Field>
					)}
					<Field label="Open for">
						<Segmented
							label="Expiry"
							value={days}
							onChange={setDays}
							options={[
								{ value: "1", label: "1 day" },
								{ value: "7", label: "7 days" },
								{ value: "30", label: "30 days" },
							]}
						/>
					</Field>
					<Field label="Max responses" tip="Optional cap; empty means no cap">
						<TextInput
							inputMode="numeric"
							value={cap}
							placeholder="no cap"
							aria-label="Max responses"
							className="w-24"
							onChange={(event) =>
								setCap(event.target.value.replace(/[^0-9]/g, ""))
							}
						/>
						<span className="flex-1" />
						<Button
							variant="primary"
							disabled={busy || !label.trim() || !build}
							onClick={create}
						>
							<PixelIcon name="link" size={10} />
							Create link
						</Button>
					</Field>
				</div>
			) : null}
			{links.length ? (
				<ul className="divide-y rounded-sm border">
					{links.map((link) => {
						const url = `${origin}${link.path}`;
						const live = link.state === "active" || link.state === "full";
						return (
							<li
								key={link.id}
								className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1.5 text-[0.8rem]"
								data-testid={`link-${link.id}`}
							>
								<span className="min-w-0 flex-1 truncate font-medium">
									{link.label}
								</span>
								<Tip tip={link.maxResponses ? "Responses / cap" : "Responses"}>
									<span className="font-mono text-[0.7rem]">
										{link.responses}
										{link.maxResponses ? `/${link.maxResponses}` : ""}
									</span>
								</Tip>
								<Tip
									tip={
										link.state === "revoked"
											? `Turned off ${ny(link.revokedAt)}`
											: `Until ${ny(link.expiresAt)}`
									}
								>
									<span
										className={cn(
											"font-mono text-[0.62rem] uppercase",
											STATE_CLASS[link.state],
										)}
									>
										{link.state === "revoked" ? "off" : link.state}
									</span>
								</Tip>
								{live ? (
									<>
										<CopyButton value={url} label="Copy link" />
										<a
											href={link.path}
											target="_blank"
											rel="noreferrer"
											className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted"
											data-tip="Open"
											aria-label={`Open ${link.label}`}
										>
											<PixelIcon name="eye" size={12} />
										</a>
										<button
											type="button"
											className="inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-bad"
											onClick={() => revoke(link)}
											aria-label={`Turn off ${link.label}`}
											data-tip="Turn off"
											data-tip-side="left"
										>
											<PixelIcon name="cross" size={12} />
										</button>
									</>
								) : null}
								{buildId ? null : (
									<span className="w-full truncate font-mono text-[0.64rem] text-muted-foreground">
										{buildTitle(link.buildId)}
										{link.lastResponseAt
											? ` · last ${relativeTime(link.lastResponseAt)}`
											: ""}
									</span>
								)}
							</li>
						);
					})}
				</ul>
			) : null}
		</div>
	);
}
