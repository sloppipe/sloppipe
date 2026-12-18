import { contentRoot } from "../content/root";
import { notesDetail } from "./core";

// Area D: agent notes (content/games/<slug>/notes/**.md), always writable by agents.

export function notesView(slug: string) {
	return notesDetail(contentRoot(), slug);
}
