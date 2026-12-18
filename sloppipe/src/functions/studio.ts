import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// Studio server functions (read only). Implementations load lazily so fs and
// content modules never reach the client bundle.

const studio = () => import("#/server/studio/api.server");

export const getStudioIndex = createServerFn({ method: "GET" }).handler(
	async () => (await studio()).index(),
);

export const getKitDetail = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ kit: z.string().min(1).max(41) }).parse(value),
	)
	.handler(async ({ data }) => (await studio()).kit(data.kit));

export const getBuildDetail = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ id: z.string().regex(/^[0-9a-f]{12}$/) }).parse(value),
	)
	.handler(async ({ data }) => (await studio()).build(data.id));

// Studio build page for a repo-relative result.json or capture path; null when
// it does not resolve. For evidence links from other areas.
export const getEvidenceUrl = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ path: z.string().min(1).max(1024) }).parse(value),
	)
	.handler(async ({ data }) => (await studio()).evidenceUrl(data.path));

/** Kits with their targets and recipes, for the start-request picker. */
export const getKitChoices = createServerFn({ method: "GET" }).handler(
	async () => (await studio()).choices(),
);
