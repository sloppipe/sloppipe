import { readContentText } from "../content/docs";
import { parseDocument } from "../content/pyjson";
import { listNotes } from "../content/reads";
import { fileHistory } from "../game-settings/versions";

// Area D core for agent notes (read-only in the UI): every note with its
// body, newest first, and the last commits that touched it.

const MAX_BODY = 256 * 1024;

export async function notesDetail(root: string, slug: string) {
	const notes = await listNotes(root, slug);
	const out = await Promise.all(
		notes.map(async (note) => {
			const read = await readContentText(root, note.path);
			const parsed = "text" in read ? parseDocument(read.text) : null;
			const body = "text" in read ? (parsed?.ok ? parsed.body : read.text) : "";
			const history = await fileHistory(root, note.path, 5);
			return {
				...note,
				body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n\n…` : body,
				error:
					"error" in read
						? read.error
						: parsed && !parsed.ok
							? parsed.error
							: null,
				history,
				/** created, else the newest commit, else nothing. */
				when: note.created ?? history[0]?.committedAt ?? null,
			};
		}),
	);
	const time = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
	return {
		notes: out.sort(
			(a, b) => time(b.when) - time(a.when) || (a.path < b.path ? 1 : -1),
		),
	};
}
