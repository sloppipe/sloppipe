import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { repoPath } from "#/lib/schemas";

// Area B: change feed.
const server = () => import("#/server/changes/changes.server");

const kinds = z.enum([
	"page",
	"goals",
	"moodboard",
	"settings",
	"idea",
	"proposal",
	"note",
	"other",
]);

export const getChanges = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z
			.object({
				game: z.string().max(41).optional(),
				kind: kinds.optional(),
				agentOnly: z.boolean().optional(),
			})
			.default({})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).changesView(data));

export const markChangesSeen = createServerFn({ method: "POST" }).handler(
	async () => (await server()).markChangesSeen(),
);

/**
 * Content commits newer than the viewer's last-seen marker (capped at 100):
 * for a badge in the navigation. `{ count, capped }`.
 */
export const getUnseenChangeCount = createServerFn({ method: "GET" }).handler(
	async () => (await server()).unseenChangeCount(),
);

/** One file's text before and after a commit; `rev` "pending" compares HEAD with the working tree. */
export const getChangeDiff = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z
			.object({
				rev: z.union([
					z.literal("pending"),
					z.string().regex(/^[0-9a-f]{7,64}$/),
				]),
				path: repoPath,
			})
			.parse(value),
	)
	.handler(async ({ data }) =>
		(await server()).changeDiff(data.rev, data.path),
	);
