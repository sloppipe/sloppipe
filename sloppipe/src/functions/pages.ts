import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, docId, pageId, rev, slug, tags, text } from "#/lib/schemas";

// Area B: design pages, history and revert.
const server = () => import("#/server/pages/pages.server");

export const getPages = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).pagesView(data.slug));

export const getPageDoc = createServerFn({ method: "GET" })
	.validator((value: unknown) => z.object({ slug, pageId }).parse(value))
	.handler(async ({ data }) =>
		(await server()).pageDocView(data.slug, data.pageId),
	);

export const getPageHistory = createServerFn({ method: "GET" })
	.validator((value: unknown) => z.object({ slug, pageId }).parse(value))
	.handler(async ({ data }) =>
		(await server()).pageHistory(data.slug, data.pageId),
	);

export const savePage = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				pageId,
				title: z.string().min(1).max(200),
				body: text,
				template: z.string().max(41).optional(),
				order: z.number().int().optional(),
				tags: tags.optional(),
				expectedSha256: z.string().nullable().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).save(data));

export const createPage = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				template: z.string().max(41),
				pageId: pageId.optional(),
				title: z.string().max(200).optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).create(data));

export const deletePage = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({ slug, pageId, expectedSha256: z.string().optional() })
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).remove(data));

export const reorderPages = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z.object({ slug, pageIds: z.array(pageId).max(500) }).parse(value),
	)
	.handler(async ({ data }) => (await server()).reorder(data));

export const revertDocument = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				docId,
				rev,
				expectedSha256: z.string().nullable().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).revert(data));
