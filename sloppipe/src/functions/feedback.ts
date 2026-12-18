import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, repoPath, slug } from "#/lib/schemas";

// Area F: playtest feedback. Photos go through POST /api/upload (target
// `feedback`), then editFeedback({ capture: true, patch: { attachments } }).
const server = () => import("#/server/feedback/feedback.server");

const feedbackId = z
	.string()
	.regex(/^\d{8}-\d{6}-[a-z0-9][a-z0-9-]{0,40}$/, "Invalid feedback id");
const status = z.enum(["open", "triaged", "addressed", "closed", "dismissed"]);
const refId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const tag = z.string().trim().min(1).max(80);
const rating = z.number().int().min(1).max(5);

export const getFeedback = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).feedbackView(data.slug));

export const getFeedbackEntry = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ slug, id: feedbackId }).parse(value),
	)
	.handler(async ({ data }) =>
		(await server()).feedbackEntry(data.slug, data.id),
	);

export const addFeedback = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				text: z.string().min(1).max(20_000),
				who: z.string().max(80).optional(),
				rating: rating.nullable().optional(),
				tags: z.array(tag).max(32).optional(),
				build: z
					.string()
					.regex(/^[0-9a-f]{12}$/)
					.nullable()
					.optional(),
				target: refId.nullable().optional(),
				milestone: refId.nullable().optional(),
				deferCommit: z.boolean().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).addFeedback(data));

export const editFeedback = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				id: feedbackId,
				expectedSha256: z.string().optional(),
				capture: z.boolean().optional(),
				patch: z.object({
					status: status.optional(),
					milestone: refId.nullable().optional(),
					tags: z.array(tag).max(32).optional(),
					item: z
						.string()
						.regex(/^[a-z][a-z0-9]*-[a-z0-9]+(\.[0-9]+)*$/)
						.nullable()
						.optional(),
					rating: rating.nullable().optional(),
					resolution: z.string().max(4000).nullable().optional(),
					attachments: z.array(repoPath).max(16).optional(),
				}),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).editFeedback(data));

export const bulkEditFeedback = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				ids: z.array(feedbackId).min(1).max(500),
				patch: z.object({
					status: status.optional(),
					milestone: refId.nullable().optional(),
					addTags: z.array(tag).max(8).optional(),
				}),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).bulkEditFeedback(data));
