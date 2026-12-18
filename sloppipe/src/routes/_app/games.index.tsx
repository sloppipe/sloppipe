import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Field, TextInput } from "#/components/form";
import { MODE_TIP } from "#/components/game-nav";
import { PixelIcon } from "#/components/pixel-icons";
import { Segmented } from "#/components/segmented";
import { StartQuickAction } from "#/components/studio/start-card";
import { toastError, toastOutcome } from "#/components/toast";
import {
	Button,
	Empty,
	Id,
	KitBadge,
	kitStyle,
	PageHeader,
	Tip,
} from "#/components/ui";
import { createConcept, getGames } from "#/functions/games";
import { slugify } from "#/server/content/layout";

export const Route = createFileRoute("/_app/games/")({
	loader: () => getGames(),
	component: Games,
});

function Games() {
	const { entries, kitTitles, proposals } = Route.useLoaderData();
	return (
		<>
			<PageHeader
				icon="cart"
				title="Games"
				tip="SlopPipe entries (content/games/<slug>) joined with kit games (games/<slug>). A concept becomes a game when its kit folder exists."
			>
				<NewConcept taken={entries.map((entry) => entry.slug)} />
			</PageHeader>
			{entries.length === 0 ? (
				<Empty
					icon="cart"
					title="No games or concepts yet"
					detail="Start one with New concept."
				/>
			) : (
				<div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
					{entries.map((entry) => {
						const kit = entry.kitGame?.kit ?? null;
						const title =
							entry.settings?.title ??
							entry.kitGame?.title ??
							entry.slug.replace(/-/g, " ");
						return (
							<article
								key={entry.slug}
								className="cart min-w-0"
								style={kitStyle(kit)}
							>
								<div className="cart-label">
									<h2 className="line-clamp-2 min-h-[2.2em] font-mono text-[0.8rem] font-bold uppercase leading-tight tracking-tight">
										<Link
											to="/games/$slug"
											params={{ slug: entry.slug }}
											className="hover:text-primary after:absolute after:inset-0"
										>
											{title}
										</Link>
									</h2>
									<div className="mt-1 flex flex-wrap items-center gap-1">
										{kit ? (
											<KitBadge kit={kit} tip={kitTitles[kit]} />
										) : (
											<span className="kit-badge" style={kitStyle(null)}>
												concept
											</span>
										)}
										{entry.settings?.mode ? (
											<Tip
												tip={
													MODE_TIP[entry.settings.mode] ?? entry.settings.mode
												}
											>
												<span className="font-mono text-[0.62rem] uppercase text-muted-foreground">
													{entry.settings.mode}
												</span>
											</Tip>
										) : null}
										{proposals[entry.slug] ? (
											<ProposalBadge
												slug={entry.slug}
												{...(proposals[entry.slug] as {
													pending: number;
													stale: number;
												})}
											/>
										) : null}
										{entry.entry && !entry.kitGame && entry.reviewed ? (
											<StartQuickAction
												slug={entry.slug}
												title={title}
												start={entry.start}
											/>
										) : null}
										{entry.reviewed ? null : (
											<Tip tip="Not reviewed yet: made outside SlopPipe. Review it in the game's Settings before editing.">
												<span className="inline-flex items-center gap-0.5 rounded-sm border border-amber/70 px-0.5 font-mono text-[0.6rem] uppercase leading-[1.4] text-amber">
													<PixelIcon name="eye" size={10} />
													review
												</span>
											</Tip>
										)}
										{entry.settings?.protected || entry.kitGame?.legacy ? (
											<Tip tip="Protected: the kit game folder never changes">
												<PixelIcon
													name="lock"
													size={12}
													className="text-muted-foreground"
												/>
											</Tip>
										) : null}
									</div>
								</div>
								{entry.settings?.summary ? (
									<p className="mt-1.5 line-clamp-2 text-[0.72rem] text-muted-foreground">
										{entry.settings.summary}
									</p>
								) : null}
								{entry.error ? (
									<p className="mt-1 text-[0.7rem] text-bad">{entry.error}</p>
								) : null}
								<div className="relative z-10 mt-1 flex min-w-0">
									<Id
										value={entry.entry ?? entry.kitGame?.path ?? entry.slug}
									/>
								</div>
							</article>
						);
					})}
				</div>
			)}
		</>
	);
}

/** Pending agent proposals for one game; links to its Proposals tab above the card's own link. */
function ProposalBadge({
	slug,
	pending,
	stale,
}: {
	slug: string;
	pending: number;
	stale: number;
}) {
	return (
		<Tip
			tip={`${pending} pending agent ${pending === 1 ? "proposal" : "proposals"}${stale ? ` (${stale} stale)` : ""}`}
		>
			<Link
				to="/games/$slug/proposals"
				params={{ slug }}
				className="relative z-10 inline-flex items-center gap-0.5 rounded-sm bg-amber px-1 font-mono text-[0.62rem] font-bold leading-[1.4] text-black"
				data-testid="card-proposals"
			>
				<PixelIcon name="proposal" size={10} />
				{pending}
			</Link>
		</Tip>
	);
}

type Mode = "open" | "guided" | "strict";

function NewConcept({ taken }: { taken: string[] }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const navigate = useNavigate();
	const [open, setOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [slug, setSlug] = useState("");
	const [slugEdited, setSlugEdited] = useState(false);
	const [mode, setMode] = useState<Mode>("open");
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const el = dialog.current;
		if (!el) return;
		if (open && !el.open) el.showModal();
		if (!open && el.open) el.close();
	}, [open]);

	const effectiveSlug = slugEdited
		? slug
		: title.trim()
			? slugify(title, 40)
			: "";
	const slugOk = /^[a-z0-9][a-z0-9-]{1,40}$/.test(effectiveSlug);
	const clash = taken.includes(effectiveSlug);

	const submit = async () => {
		if (!slugOk || clash) return;
		setBusy(true);
		try {
			const outcome = await createConcept({
				data: { slug: effectiveSlug, title: title.trim() || undefined, mode },
			});
			if (toastOutcome(outcome, "Concept created")) {
				setOpen(false);
				await navigate({ to: "/games/$slug", params: { slug: effectiveSlug } });
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			<Button
				variant="primary"
				tip="A new game idea with a pitch page"
				onClick={() => setOpen(true)}
			>
				<PixelIcon name="plus" size={12} />
				New concept
			</Button>
			<dialog
				ref={dialog}
				onCancel={(event) => {
					event.preventDefault();
					setOpen(false);
				}}
				className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-md border-[1.5px] border-border-strong bg-card p-0 text-foreground shadow-[3px_3px_0_var(--shadow-hard)] backdrop:bg-black/40"
			>
				<form
					className="flex flex-col gap-2.5 p-4"
					onSubmit={(event) => {
						event.preventDefault();
						void submit();
					}}
				>
					<h2 className="font-semibold">New concept</h2>
					<Field label="Title">
						<TextInput
							value={title}
							onChange={(event) => setTitle(event.target.value)}
							placeholder="Crab Fix"
							maxLength={120}
							autoFocus
						/>
					</Field>
					<Field
						label="Slug"
						tip="Folder name under content/games/ and later games/. Never changes."
					>
						<TextInput
							value={effectiveSlug}
							onChange={(event) => {
								setSlugEdited(true);
								setSlug(event.target.value.toLowerCase());
							}}
							placeholder="crab-fix"
							className="font-mono"
							maxLength={41}
						/>
					</Field>
					{effectiveSlug && (!slugOk || clash) ? (
						<p className="text-[0.72rem] text-bad">
							{clash ? "That slug is taken" : "2-41 characters: a-z, 0-9 and -"}
						</p>
					) : null}
					<Field
						label="Agent mode"
						tip="What agents may change. You can switch it later in Settings."
					>
						<Segmented<Mode>
							label="Agent mode"
							value={mode}
							onChange={setMode}
							options={[
								{ value: "open", label: "Open", tip: MODE_TIP.open },
								{ value: "guided", label: "Guided", tip: MODE_TIP.guided },
								{ value: "strict", label: "Strict", tip: MODE_TIP.strict },
							]}
						/>
					</Field>
					<div className="mt-1 flex justify-end gap-2">
						<Button onClick={() => setOpen(false)}>Cancel</Button>
						<Button
							type="submit"
							variant="primary"
							disabled={busy || !slugOk || clash}
						>
							Create
						</Button>
					</div>
				</form>
			</dialog>
		</>
	);
}
