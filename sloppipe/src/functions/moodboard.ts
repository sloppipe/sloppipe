import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, repoPath, slug, tags } from "#/lib/schemas";

// Area A: mood board. Files go up through POST /api/upload first.
const server = () => import("#/server/moodboard/moodboard.server");

export const getMoodboard = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).moodboardView(data.slug));

const reference = z
	.object({
		id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/),
		kind: z.enum(["file", "link"]),
		title: z.string().min(1).max(200),
		note: z.string().max(4000),
		take: z.string().max(4000),
		source: z.string().min(1).max(1000),
		added: z.string().max(40),
		file: repoPath.optional(),
		media_type: z.string().max(100).optional(),
		url: z.url().max(2000).optional(),
		tags: tags.optional(),
	})
	.loose();

export const saveMoodboard = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				references: z.array(reference).max(1000),
				removeFiles: z.array(repoPath).max(100).optional(),
				expectedSha256: z.string().nullable().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).saveBoard(data));
