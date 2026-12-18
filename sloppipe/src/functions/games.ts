import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { mode, slug } from "#/lib/schemas";

// Shared: games list, per-game header and overview, new concept.
const server = () => import("#/server/games/games.server");

export const getGames = createServerFn({ method: "GET" }).handler(async () =>
	(await server()).gamesView(),
);

export const getGame = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ slug: z.string().max(64) }).parse(value),
	)
	.handler(async ({ data }) => (await server()).gameView(data.slug));

export const getGameOverview = createServerFn({ method: "GET" })
	.validator((value: unknown) => z.object({ slug }).parse(value))
	.handler(async ({ data }) => (await server()).gameOverview(data.slug));

export const createConcept = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				title: z.string().max(120).optional(),
				mode: mode.optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).newConcept(data));
