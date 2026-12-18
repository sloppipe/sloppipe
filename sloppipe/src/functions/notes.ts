import { createServerFn } from "@tanstack/react-start";
import { bySlug } from "#/lib/schemas";

// Area D: agent notes (read-only in the UI; agents write them).
const server = () => import("#/server/notes/notes.server");

export const getNotes = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).notesView(data.slug));
