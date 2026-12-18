// Quick capture, as a plain function so the order of events and every
// failure path can be tested without a browser:
//   1. createIdea (text, title, tags, links)  -> the idea id
//   2. upload each staged file to that idea   -> one failure never stops the rest
//   3. updateIdea with the stored paths       -> attaches what arrived
// The idea exists after step 1 whatever happens later, so a refused upload
// leaves a saved idea plus a per-file reason instead of losing the text.
// With files, step 1 defers its commit request and step 3 (always run, even
// when every upload failed) makes the one request for the idea and its
// attachments, so the owner's commit never holds the idea without its files.

export interface CaptureDraft {
	text: string;
	title: string;
	tags: string[];
	links: string[];
	files: File[];
}

export interface CaptureDeps {
	create(input: {
		text: string;
		title?: string | undefined;
		tags?: string[] | undefined;
		links?: string[] | undefined;
		/** The caller will follow with uploads and a closing `attach`. */
		deferCommit?: boolean | undefined;
	}): Promise<{ ok: true; id: string } | { ok: false; error: string }>;
	upload(id: string, file: File): Promise<{ file: string }>;
	/** Closes the capture: attaches `files` (maybe none) and requests the one commit. */
	attach(
		id: string,
		files: string[],
	): Promise<{ ok: true } | { ok: false; error: string }>;
}

export type CaptureResult =
	| { ok: false; error: string }
	| {
			ok: true;
			id: string;
			attached: string[];
			failed: { name: string; error: string }[];
			attachError: string | null;
	  };

/** The idea text: what was typed, else the title, else the first file's name. */
export function captureText(draft: CaptureDraft): string {
	const typed = draft.text.trim();
	if (typed) return draft.text;
	if (draft.title.trim()) return draft.title.trim();
	const first = draft.files[0]?.name;
	return first ? first.replace(/\.[^.]+$/, "") : "";
}

export async function captureIdea(
	deps: CaptureDeps,
	draft: CaptureDraft,
): Promise<CaptureResult> {
	const text = captureText(draft);
	if (!text.trim())
		return { ok: false, error: "Write something or add a file" };
	const created = await deps.create({
		text,
		title: draft.title.trim() || undefined,
		tags: draft.tags,
		links: draft.links,
		...(draft.files.length ? { deferCommit: true } : {}),
	});
	if (!created.ok) return { ok: false, error: created.error };
	const attached: string[] = [];
	const failed: { name: string; error: string }[] = [];
	for (const file of draft.files) {
		try {
			attached.push((await deps.upload(created.id, file)).file);
		} catch (error) {
			failed.push({
				name: file.name,
				error: error instanceof Error ? error.message : "Upload failed",
			});
		}
	}
	let attachError: string | null = null;
	if (draft.files.length) {
		const close = (files: string[]) =>
			deps.attach(created.id, files).catch((error: unknown) => ({
				ok: false as const,
				error:
					error instanceof Error ? error.message : "Could not attach files",
			}));
		const result = await close(attached);
		if (!result.ok) {
			attachError = result.error;
			// The idea is on disk without a commit request: ask for it alone.
			if (attached.length) await close([]);
		}
	}
	return { ok: true, id: created.id, attached, failed, attachError };
}

/** Split pasted text into http(s) links; anything else is reported back. */
export function parseLinks(raw: string): {
	links: string[];
	invalid: string[];
} {
	const links: string[] = [];
	const invalid: string[] = [];
	for (const part of raw.split(/[\s,]+/).filter(Boolean)) {
		let ok = false;
		try {
			const url = new URL(part);
			ok = url.protocol === "http:" || url.protocol === "https:";
		} catch {
			ok = false;
		}
		if (!ok) invalid.push(part);
		else if (!links.includes(part)) links.push(part);
	}
	return { links, invalid };
}
