import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, proposalId, sha256, slug } from "#/lib/schemas";

// Area D: agent proposals (diff, accept, reject, decided history).
const server = () => import("#/server/proposals/proposals.server");

export const getProposals = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).proposalsView(data.slug));

export const getProposal = createServerFn({ method: "GET" })
	.validator((value: unknown) =>
		z.object({ slug, id: proposalId }).parse(value),
	)
	.handler(async ({ data }) =>
		(await server()).proposalView(data.slug, data.id),
	);

export const decideProposal = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				proposalId,
				decision: z.enum(["accept", "reject"]),
				/** sha256 of the target the owner reviewed (null: it did not exist). */
				expectedCurrentSha256: sha256.nullable().optional(),
				/** Accept a stale proposal anyway (the owner looked at what changed since). */
				force: z.boolean().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).decide(data));

/** Pending proposals across all games (for the navigation badge): `{ total, byGame }`. */
export const getPendingProposalCount = createServerFn({
	method: "GET",
}).handler(async () => (await server()).pendingCount());
