import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { SEARCH_KINDS } from "#/server/search/search";

// Global search over every plan (read-only).
const server = () => import("#/server/search/search.server");

export const searchContent = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z
			.object({
				q: z.string().max(200).optional(),
				kind: z.enum(SEARCH_KINDS).optional(),
			})
			.parse(value ?? {}),
	)
	.handler(async ({ data }) => (await server()).searchView(data));
