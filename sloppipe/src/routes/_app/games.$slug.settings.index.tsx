import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useConfirm } from "#/components/confirm-dialog";
import { Field, TextInput } from "#/components/form";
import { MODE_TIP } from "#/components/game-nav";
import { ContextPanel } from "#/components/game-settings/context-panel";
import { LockList } from "#/components/game-settings/lock-list";
import { PlanCheckPanel } from "#/components/game-settings/plan-check";
import { ReviewPanel } from "#/components/game-settings/review-panel";
import { Segmented } from "#/components/segmented";
import { toastError, toastOutcome } from "#/components/toast";
import { Button, Empty, Id, relativeTime, Section, Tip } from "#/components/ui";
import {
	getContextPack,
	getGameSettings,
	getPlanCheck,
	previewFirstSave,
	previewGameSettings,
	recordFirstSave,
	saveGameSettings,
} from "#/functions/game-settings";

// Area D: per-game settings. Agent mode, locks, the plan check with
// accept/revert, and the agent's context pack. Tightening a game never
// blesses unseen agent edits: a save that would record documents differing
// from the owner's last version shows them first (ReviewPanel) and only goes
// through with that exact list's token.

export const Route = createFileRoute("/_app/games/$slug/settings/")({
	/** `?review=1` (the game banner's link) opens the first-save review. */
	validateSearch: (search: Record<string, unknown>): { review?: boolean } =>
		search.review === true || search.review === "1" || search.review === 1
			? { review: true }
			: {},
	loader: async ({ params }) => {
		const data = { slug: params.slug };
		const [settings, check, pack] = await Promise.all([
			getGameSettings({ data }),
			getPlanCheck({ data }),
			getContextPack({ data }),
		]);
		return { settings, check, pack };
	},
	component: GameSettings,
});

type Mode = "open" | "guided" | "strict";
const MODE_OPTIONS = [
	{
		value: "open",
		label: "Open",
		tip: "Open: agents edit any unlocked page directly and may author the whole concept",
	},
	{
		value: "guided",
		label: "Guided",
		tip: "Guided: agents write proposals; you accept or reject each diff",
	},
	{
		value: "strict",
		label: "Strict",
		tip: "Strict: agents read only; they write only agent notes",
	},
] as const;

type Preview = Extract<
	Awaited<ReturnType<typeof previewGameSettings>>,
	{ ok: true }
>;

function GameSettings() {
	const { slug } = Route.useParams();
	const { settings: data, check, pack } = Route.useLoaderData();
	if (!data.found)
		return (
			<Empty icon="settings" title="settings.json is missing or invalid" />
		);
	return <SettingsForm slug={slug} data={data} check={check} pack={pack} />;
}

function SettingsForm({
	slug,
	data,
	check,
	pack,
}: {
	slug: string;
	data: Extract<Awaited<ReturnType<typeof getGameSettings>>, { found: true }>;
	check: Awaited<ReturnType<typeof getPlanCheck>>;
	pack: Awaited<ReturnType<typeof getContextPack>>;
}) {
	const router = useRouter();
	const [confirm, dialog] = useConfirm();
	const saved = data.settings;
	const [mode, setMode] = useState<Mode>(saved.mode);
	const [locks, setLocks] = useState<string[]>(saved.locks);
	const [title, setTitle] = useState(saved.title);
	const [summary, setSummary] = useState(saved.summary ?? "");
	const [gates, setGates] = useState(data.releaseNeedsGates);
	const [review, setReview] = useState<Preview | null>(null);
	const [busy, setBusy] = useState(false);
	const reviewRef = useRef<HTMLDivElement>(null);
	const { review: reviewAsked } = Route.useSearch();
	const navigate = Route.useNavigate();

	// A reload (after save or invalidate) resets the draft to what is on disk.
	useEffect(() => {
		setMode(saved.mode);
		setLocks(saved.locks);
		setTitle(saved.title);
		setSummary(saved.summary ?? "");
		setGates(data.releaseNeedsGates);
		setReview(null);
	}, [saved, data.releaseNeedsGates]);

	const rows = useMemo(
		() => data.documents.filter((doc) => doc.id !== "settings"),
		[data.documents],
	);
	const settingsDoc = data.documents.find((doc) => doc.id === "settings");
	const patch = {
		...(mode !== saved.mode ? { mode } : {}),
		...(JSON.stringify(locks) !== JSON.stringify(saved.locks) ? { locks } : {}),
		...(title.trim() !== saved.title ? { title } : {}),
		...(summary.trim() !== (saved.summary ?? "")
			? { summary: summary.trim() ? summary : null }
			: {}),
		...(gates !== data.releaseNeedsGates ? { releaseNeedsGates: gates } : {}),
	};
	const dirty = Object.keys(patch).length > 0;

	const save = async (token?: string) => {
		setBusy(true);
		try {
			const outcome = await saveGameSettings({
				data: {
					slug,
					patch,
					expectedSha256: data.sha256,
					...(token ? { confirm: token } : {}),
				},
			});
			if (!outcome.ok && outcome.code === "needs-review") {
				// Something changed after the review: show the fresh list.
				toast.error(outcome.error);
				await startSave();
				return;
			}
			if (toastOutcome(outcome, "Settings saved")) {
				setReview(null);
				await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	// No baseline yet: review every document, then record it (`owner save`).
	const startFirstSave = async () => {
		setBusy(true);
		try {
			const preview = await previewFirstSave({ data: { slug } });
			if (!preview.ok) toast.error(preview.error);
			else {
				setReview(preview);
				requestAnimationFrame(() =>
					reviewRef.current?.scrollIntoView({ block: "start" }),
				);
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	const recordFirst = async (token: string) => {
		setBusy(true);
		try {
			const outcome = await recordFirstSave({
				data: { slug, confirm: token },
			});
			if (!outcome.ok && outcome.code === "needs-review") {
				toast.error(outcome.error);
				setBusy(false);
				await startFirstSave();
				return;
			}
			if (toastOutcome(outcome, "Recorded as your version")) {
				setReview(null);
				await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	// Arrived from the "not reviewed yet" banner: open the review right away.
	const autoReview = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: once per arrival
	useEffect(() => {
		if (!reviewAsked || autoReview.current) return;
		autoReview.current = true;
		void navigate({ search: {}, replace: true });
		if (!data.baseline) void startFirstSave();
	}, [reviewAsked]);

	const startSave = async () => {
		setBusy(true);
		let preview: Awaited<ReturnType<typeof previewGameSettings>>;
		try {
			preview = await previewGameSettings({ data: { slug, patch } });
		} catch (error) {
			toastError(error);
			setBusy(false);
			return;
		}
		setBusy(false);
		if (!preview.ok) {
			toast.error(preview.error);
			return;
		}
		if (!preview.changes) {
			toast("No changes to save");
			return;
		}
		if (preview.unseen.length > 0) {
			setReview(preview);
			requestAnimationFrame(() =>
				reviewRef.current?.scrollIntoView({ block: "start" }),
			);
			return;
		}
		if (preview.mode !== preview.nextMode) {
			const ok = await confirm({
				title: `Switch to ${preview.nextMode}?`,
				detail: MODE_TIP[preview.nextMode],
				action: "Switch",
			});
			if (!ok) return;
		}
		await save();
	};

	return (
		<>
			{dialog}
			<div ref={reviewRef}>
				{review ? (
					<ReviewPanel
						slug={slug}
						preview={review}
						busy={busy}
						onCancel={() => setReview(null)}
						onConfirm={() =>
							review.recordOnly ? recordFirst(review.token) : save(review.token)
						}
					/>
				) : null}
			</div>
			{check.ok ? null : <PlanCheckPanel slug={slug} check={check} />}
			<Section
				title="Agent mode"
				tip="How much agents may change in this game. Locks apply in every mode."
				aside={
					data.baseline ? (
						<Tip tip="Your last saved version (the plan check compares against it)">
							<time
								className="font-mono text-[0.66rem] text-muted-foreground"
								suppressHydrationWarning
							>
								saved {relativeTime(data.baseline.saved)}
							</time>
						</Tip>
					) : (
						<Tip tip="No owner baseline yet: nothing is guarded, and edits are refused until you review and record the current documents">
							<button
								type="button"
								className="font-mono text-[0.66rem] text-amber hover:underline disabled:opacity-50"
								disabled={busy}
								onClick={startFirstSave}
								data-testid="first-save"
							>
								no baseline · review
							</button>
						</Tip>
					)
				}
			>
				<div className="flex flex-wrap items-center gap-2">
					<Segmented
						label="Agent mode"
						value={mode}
						options={MODE_OPTIONS}
						disabled={busy}
						onChange={(value) => setMode(value)}
					/>
					{settingsDoc && settingsDoc.change !== "same" ? (
						<Tip tip="settings.json differs from your last saved version">
							<span className="font-mono text-[0.62rem] uppercase text-bad">
								settings changed outside SlopPipe
							</span>
						</Tip>
					) : null}
				</div>
				<div className="mt-2 flex flex-col gap-2">
					<Field label="Title">
						<TextInput
							value={title}
							maxLength={120}
							disabled={busy}
							onChange={(event) => setTitle(event.target.value)}
						/>
					</Field>
					<Field label="Summary" tip="One line for cards and lists">
						<TextInput
							value={summary}
							maxLength={300}
							disabled={busy}
							onChange={(event) => setSummary(event.target.value)}
						/>
					</Field>
					<Field
						label="Release gates"
						tip="On: ./gametime release refuses while a gate before release is open (only when a milestone carries the release gate). Protected games are never blocked."
					>
						<input
							type="checkbox"
							className="size-4 accent-[var(--primary)]"
							checked={gates}
							disabled={busy}
							aria-label="Release needs gates"
							onChange={(event) => setGates(event.target.checked)}
						/>
						<span className="text-[0.78rem]">
							{gates ? "Release needs gates" : "Release ignores gates"}
						</span>
					</Field>
				</div>
			</Section>
			<Section
				title="Locks"
				tip="Locked documents are read-only for agents in every mode (proposals too). Shift-click selects a range."
				aside={
					<span className="font-mono text-[0.66rem] text-muted-foreground">
						{locks.length}/{rows.length}
					</span>
				}
			>
				<LockList
					slug={slug}
					rows={rows}
					locks={locks}
					savedLocks={saved.locks}
					disabled={busy}
					onChange={setLocks}
				/>
			</Section>
			{dirty ? (
				<div className="sticky bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-10 md:bottom-2 mb-4 flex items-center gap-2 rounded-md border-[1.5px] border-border-strong bg-card px-3 py-2 shadow-[3px_3px_0_var(--shadow-hard)]">
					<span className="min-w-0 flex-1 truncate text-[0.78rem] text-muted-foreground">
						{[
							patch.mode ? `mode → ${patch.mode}` : null,
							patch.locks ? "locks" : null,
							patch.title !== undefined ? "title" : null,
							patch.summary !== undefined ? "summary" : null,
							patch.releaseNeedsGates !== undefined ? "release gates" : null,
						]
							.filter(Boolean)
							.join(" · ")}
					</span>
					<Button
						disabled={busy}
						onClick={() => {
							setMode(saved.mode);
							setLocks(saved.locks);
							setTitle(saved.title);
							setSummary(saved.summary ?? "");
							setGates(data.releaseNeedsGates);
							setReview(null);
						}}
					>
						Discard
					</Button>
					<Button variant="primary" disabled={busy} onClick={startSave}>
						Save
					</Button>
				</div>
			) : null}
			{check.ok ? <PlanCheckPanel slug={slug} check={check} /> : null}
			<ContextPanel pack={pack} />
			<div className="flex min-w-0">
				<Id value={`content/games/${slug}/settings.json`} />
			</div>
		</>
	);
}
