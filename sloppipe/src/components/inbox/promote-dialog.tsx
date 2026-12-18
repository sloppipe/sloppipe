import { useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { Field, TextInput } from "#/components/form";
import { Segmented } from "#/components/segmented";
import {
	KitPicker,
	type StartPick,
	useKitChoices,
} from "#/components/studio/kit-picker";
import { toastError, toastOutcome } from "#/components/toast";
import { Button } from "#/components/ui";
import { promoteIdea } from "#/functions/inbox";
import { Modal } from "../moodboard/modal";

// Promote an idea to a game concept: pick the slug and title (and how open
// agents are), then the concept exists with the idea's text in its pitch.
// "Make it a game" (`make`) is the same promotion plus a kit and recipe: one
// owner action records the concept and the start request (one commit), then
// the concept's overview opens, where the Start building card shows what an
// agent runs next.

const SLUG = /^[a-z0-9][a-z0-9-]{1,40}$/;
type Mode = "open" | "guided" | "strict";

export function PromoteDialog({
	open,
	onClose,
	ideaId,
	title: ideaTitle,
	suggestedSlug,
	make = false,
}: {
	open: boolean;
	onClose: () => void;
	ideaId: string;
	title: string;
	suggestedSlug: string;
	make?: boolean;
}) {
	const router = useRouter();
	const navigate = useNavigate();
	const [slug, setSlug] = useState(suggestedSlug);
	const [title, setTitle] = useState(ideaTitle);
	const [mode, setMode] = useState<Mode>("open");
	const [pick, setPick] = useState<StartPick | null>(null);
	const [busy, setBusy] = useState(false);
	const valid = SLUG.test(slug) && title.trim().length > 0;

	const submit = async () => {
		if (!valid || busy) return;
		setBusy(true);
		try {
			const outcome = await promoteIdea({
				data: {
					ideaId,
					slug,
					title: title.trim(),
					mode,
					...(make && pick ? { start: pick } : {}),
				},
			});
			if (
				toastOutcome(
					outcome,
					make && pick
						? `${slug}: start requested with ${pick.kit}`
						: `Promoted to ${slug}`,
				)
			) {
				onClose();
				if (make) await navigate({ to: "/games/$slug", params: { slug } });
				else await router.invalidate();
			}
		} catch (error) {
			toastError(error);
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open={open}
			onClose={onClose}
			title={make ? "Make it a game" : "Promote to concept"}
			size="narrow"
		>
			<form
				className="flex flex-col gap-3 p-3"
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}
			>
				<Field
					label="Slug"
					tip="Folder name: a-z, 0-9 and -, 2 to 41 characters"
				>
					<TextInput
						aria-label="Slug"
						value={slug}
						maxLength={41}
						onChange={(event) => setSlug(event.target.value.toLowerCase())}
						className="font-mono"
						aria-invalid={!SLUG.test(slug)}
					/>
				</Field>
				<Field label="Title">
					<TextInput
						aria-label="Concept title"
						value={title}
						maxLength={120}
						onChange={(event) => setTitle(event.target.value)}
					/>
				</Field>
				<Field label="Agents" tip="How freely agents may change this concept">
					<Segmented<Mode>
						label="Agent mode"
						value={mode}
						onChange={setMode}
						options={[
							{
								value: "open",
								label: "Open",
								tip: "Agents edit any unlocked page",
							},
							{
								value: "guided",
								label: "Guided",
								tip: "Agents propose, you decide",
							},
							{ value: "strict", label: "Strict", tip: "Agents read only" },
						]}
					/>
				</Field>
				{make ? <StartField pick={pick} onPick={setPick} /> : null}
				<div className="flex justify-end gap-2">
					<Button onClick={onClose}>Cancel</Button>
					<Button type="submit" variant="primary" disabled={!valid || busy}>
						{busy
							? "Saving"
							: !make
								? "Promote"
								: pick
									? "Make it a game"
									: "Make concept"}
					</Button>
				</div>
			</form>
		</Modal>
	);
}

function StartField({
	pick,
	onPick,
}: {
	pick: StartPick | null;
	onPick: (pick: StartPick | null) => void;
}) {
	const choices = useKitChoices();
	return (
		<div className="flex flex-col gap-1 border-t pt-2.5">
			<span
				className="text-[0.75rem] text-muted-foreground"
				data-tip="An agent session creates games/<slug> with this kit and recipe"
			>
				Kit
			</span>
			<KitPicker choices={choices} value={pick} onChange={onPick} />
		</div>
	);
}
