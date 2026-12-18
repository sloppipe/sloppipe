import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ideaId, links, mode, repoPath, slug, tags, text } from "#/lib/schemas";
import { startInput } from "./game-settings";

// Area A: idea inbox. Uploads go through POST /api/upload (src/lib/upload-client.ts).
const server = () => import("#/server/inbox/inbox.server");

export const getInbox = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z
			.object({
				q: z.string().max(200).optional(),
				tag: z.string().max(80).optional(),
				show: z.enum(["active", "archived", "all"]).optional(),
			})
			.parse(value ?? {}),
	)
	.handler(async ({ data }) => (await server()).inboxView(data));

export const getIdea = createServerFn({ method: "GET" })
	.validator((value: unknown) => z.object({ id: ideaId }).parse(value))
	.handler(async ({ data }) => (await server()).ideaView(data.id));

export const createIdea = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				text,
				title: z.string().max(200).optional(),
				tags: tags.optional(),
				links: links.optional(),
				deferCommit: z.boolean().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).addIdea(data));

export const updateIdea = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				id: ideaId,
				expectedSha256: z.string().optional(),
				capture: z.boolean().optional(),
				patch: z.object({
					title: z.string().max(200).optional(),
					body: text.optional(),
					tags: tags.optional(),
					links: links.optional(),
					status: z.enum(["new", "kept", "archived"]).optional(),
					attachments: z.array(repoPath).max(64).optional(),
					removeFiles: z.array(repoPath).max(64).optional(),
				}),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).editIdea(data));

export const deleteIdea = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({ id: ideaId, expectedSha256: z.string().optional() })
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).removeIdea(data));

export const promoteIdea = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				ideaId,
				slug,
				title: z.string().max(120).optional(),
				mode: mode.optional(),
				/** "Make it a game": also record the start request, in the same owner action. */
				start: startInput.optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).promote(data));

export const bulkIdeas = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				ids: z.array(ideaId).min(1).max(200),
				op: z.discriminatedUnion("kind", [
					z.object({ kind: z.literal("archive") }),
					z.object({ kind: z.literal("unarchive") }),
					z.object({ kind: z.literal("delete") }),
					z.object({ kind: z.literal("tag"), tags: tags.min(1) }),
					z.object({ kind: z.literal("untag"), tags: tags.min(1) }),
				]),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).bulkEdit(data));
