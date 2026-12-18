import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useConfirm } from "#/components/confirm-dialog";
import { PixelIcon } from "#/components/pixel-icons";
import { toastError, toastOutcome } from "#/components/toast";
import {
	Button,
	CopyButton,
	KitBadge,
	relativeTime,
	Section,
	Tip,
} from "#/components/ui";
import { saveGameSettings } from "#/functions/game-settings";
import type { KitChoice } from "#/server/studio/choices";
import { Modal } from "../moodboard/modal";
import {
	KitPicker,
	pickLabel,
	type StartPick,
	useKitChoices,
} from "./kit-picker";

// The owner's start request on a concept (settings.json `start`, CONTENT.md
// section 5). The app cannot create games/<slug> (the checkout is read-only
// outside content/), so it records the request; an agent session runs
// `./gametime new <slug>`, which reads it. Gone once the kit game exists.

export interface StartRequestView {
	kit: string;
	target: string | null;
	recipe: string | null;
	requested: string;
}

/** Record, change or withdraw (null) the request; true on success. */
async function save(slug: string, start: StartPick | null): Promise<boolean> {
	try {
		const outcome = await saveGameSettings({
			data: { slug, patch: { start } },
		});
		return toastOutcome(
			outcome,
			start
				? `Start requested: ${pickLabel(start)}`
				: "Start request withdrawn",
		);
	} catch (error) {
		toastError(error);
		return false;
	}
}

function CommandLine({
	label,
	value,
	tip,
}: {
	label: string;
	value: string;
	tip: string;
}) {
	return (
		<div className="flex min-w-0 items-center gap-2">
			<span
				className="w-14 shrink-0 text-[0.68rem] uppercase tracking-wider text-muted-foreground"
				data-tip={tip}
			>
				{label}
			</span>
			<code className="min-w-0 flex-1 truncate rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[0.76rem]">
				{value}
			</code>
			<CopyButton value={value} label={`Copy ${label.toLowerCase()}`} />
		</div>
	);
}

/** The "Start building" card on a concept's overview. */
export function StartCard({
	slug,
	start,
	choices,
	disabled,
}: {
	slug: string;
	start: StartRequestView | null;
	choices: KitChoice[];
	/** No owner baseline yet: settings writes are refused until the review. */
	disabled?: string | null;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const [editing, setEditing] = useState(false);
	const [pick, setPick] = useState<StartPick | null>(start);
	const [busy, setBusy] = useState(false);
	const offered = start
		? choices.some((choice) => choice.kit === start.kit)
		: true;

	const submit = async (value: StartPick | null) => {
		setBusy(true);
		try {
			if (await save(slug, value)) {
				setEditing(false);
				await router.invalidate();
			}
		} finally {
			setBusy(false);
		}
	};

	const picker = (
		<div className="flex flex-col gap-2">
			<KitPicker
				choices={choices}
				value={pick}
				onChange={setPick}
				allowLater={false}
			/>
			<div className="flex justify-end gap-2">
				{start ? (
					<Button
						onClick={() => {
							setPick(start);
							setEditing(false);
						}}
					>
						Cancel
					</Button>
				) : null}
				<Button
					variant="primary"
					disabled={busy || !pick || !!disabled}
					tip={disabled ?? undefined}
					onClick={() => pick && void submit(pick)}
				>
					{start ? "Save" : "Request start"}
				</Button>
			</div>
		</div>
	);

	return (
		<div className="md:col-span-2" data-testid="start-card">
			{dialog}
			<Section
				title="Start building"
				tip="An agent session creates games/<slug> from this kit and recipe: ./gametime new reads your request"
				aside={
					start ? (
						<span
							className="rounded-sm bg-primary px-1 font-mono text-[0.62rem] font-bold uppercase text-primary-foreground"
							data-testid="start-requested"
						>
							requested
						</span>
					) : null
				}
			>
				{!start || editing ? (
					picker
				) : (
					<div className="flex flex-col gap-1.5">
						<div className="flex min-w-0 flex-wrap items-center gap-2">
							<KitBadge
								kit={start.kit}
								tip={choices.find((c) => c.kit === start.kit)?.title}
							/>
							<span className="font-mono text-[0.76rem]">
								{[start.target, start.recipe ?? "default recipe"]
									.filter(Boolean)
									.join(" · ")}
							</span>
							<Tip tip={start.requested}>
								<time
									className="text-[0.7rem] text-muted-foreground"
									suppressHydrationWarning
								>
									{relativeTime(start.requested)}
								</time>
							</Tip>
							{offered ? null : (
								<Tip tip="No kit in platforms/ offers this any more: change it">
									<span className="font-mono text-[0.62rem] uppercase text-bad">
										kit missing
									</span>
								</Tip>
							)}
							<div className="ml-auto flex gap-1.5">
								<Button
									disabled={busy || !!disabled}
									onClick={() => {
										setPick(start);
										setEditing(true);
									}}
								>
									Change
								</Button>
								<Button
									variant="danger"
									disabled={busy || !!disabled}
									onClick={async () => {
										if (
											await confirm({
												title: "Withdraw the start request?",
												detail: `Agents will no longer be asked to start ${slug}.`,
												action: "Withdraw",
												danger: true,
											})
										)
											await submit(null);
									}}
								>
									Withdraw
								</Button>
							</div>
						</div>
						<CommandLine
							label="Run"
							value={`./gametime new ${slug}`}
							tip="What the agent runs in the repo; it reads your request"
						/>
						<CommandLine
							label="Say"
							value={`start building ${slug}`}
							tip="Tell an agent session this"
						/>
					</div>
				)}
			</Section>
		</div>
	);
}

/** "Start building" from the Games list: the same request in a small sheet. */
export function StartQuickAction({
	slug,
	title,
	start,
}: {
	slug: string;
	title: string;
	start: StartRequestView | null;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<Tip
				tip={
					start
						? `Start requested: ${pickLabel(start)}`
						: "Start building: pick a kit"
				}
			>
				<button
					type="button"
					aria-label={
						start ? `Start requested for ${slug}` : `Start building ${slug}`
					}
					data-testid="card-start"
					onClick={() => setOpen(true)}
					className={
						start
							? "relative z-10 inline-flex items-center gap-0.5 rounded-sm bg-primary px-1 font-mono text-[0.6rem] font-bold uppercase leading-[1.4] text-primary-foreground"
							: "relative z-10 inline-flex size-5 items-center justify-center rounded-sm border text-muted-foreground hover:bg-muted hover:text-primary"
					}
				>
					<PixelIcon name="studio" size={10} />
					{start ? start.kit : null}
				</button>
			</Tip>
			<Modal
				open={open}
				onClose={() => setOpen(false)}
				title={`Start building ${title}`}
				size="narrow"
			>
				<QuickStart slug={slug} start={start} onDone={() => setOpen(false)} />
			</Modal>
		</>
	);
}

function QuickStart({
	slug,
	start,
	onDone,
}: {
	slug: string;
	start: StartRequestView | null;
	onDone: () => void;
}) {
	const router = useRouter();
	const choices = useKitChoices();
	const [pick, setPick] = useState<StartPick | null>(start);
	const [busy, setBusy] = useState(false);
	return (
		<div className="flex flex-col gap-3 p-3">
			<KitPicker
				choices={choices}
				value={pick}
				onChange={setPick}
				allowLater={false}
			/>
			<div className="flex justify-end gap-2">
				<Button onClick={onDone}>Cancel</Button>
				<Button
					variant="primary"
					disabled={busy || !pick}
					onClick={async () => {
						if (!pick) return;
						setBusy(true);
						try {
							if (await save(slug, pick)) {
								onDone();
								await router.invalidate();
							}
						} finally {
							setBusy(false);
						}
					}}
				>
					{start ? "Save" : "Request start"}
				</Button>
			</div>
		</div>
	);
}
