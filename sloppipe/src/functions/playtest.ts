import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { slug } from "#/lib/schemas";

// Area P: shareable playtest links (records in the database). The public
// route is /api/playtest/~<token>/ (src/server/playtest/).
const server = () => import("#/server/playtest/playtest.server");
const buildId = z.string().regex(/^[0-9a-f]{12}$/);

export const getPlaytestLinks = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ slug, buildId: buildId.optional() }).parse(value),
	)
	.handler(async ({ data }) => (await server()).linksView(data));

export const createPlaytestLink = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				buildId,
				label: z.string().min(1).max(200),
				days: z.union([z.literal(1), z.literal(7), z.literal(30)]),
				maxResponses: z.number().int().min(1).max(1000).nullable().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).createLink(data));

export const revokePlaytestLink = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z.object({ id: z.string().regex(/^[0-9a-f]{16}$/) }).parse(value),
	)
	.handler(async ({ data }) => (await server()).revoke(data));

/** The game a Studio build belongs to, for the build page's feedback and links. */
export const getBuildGame = createServerFn({ method: "GET" })
	.validator((value: unknown) => z.object({ id: buildId }).parse(value))
	.handler(async ({ data }) => (await server()).buildGame(data.id));
