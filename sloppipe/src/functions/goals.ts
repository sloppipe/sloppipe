import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { bySlug, slug } from "#/lib/schemas";

// Area D: goals and milestones.
const server = () => import("#/server/goals/goals.server");

export const getGoals = createServerFn({ method: "GET" })
	.validator((value: unknown) => bySlug.parse(value))
	.handler(async ({ data }) => (await server()).goalsView(data.slug));

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const goal = z
	.object({
		id,
		title: z.string().min(1).max(300),
		status: z.enum(["active", "met", "dropped"]),
		detail: z.string().max(8000).optional(),
	})
	.loose();
const milestone = z
	.object({
		id,
		title: z.string().min(1).max(300),
		status: z.enum(["planned", "active", "done", "dropped"]),
		detail: z.string().max(8000).optional(),
		goals: z.array(id).optional(),
		items: z
			.array(z.string().regex(/^[a-z][a-z0-9]*-[a-z0-9]+(\.[0-9]+)*$/))
			.optional(),
		// Paths, or recorded kit results (kept as they are; CONTENT.md section 5).
		evidence: z
			.array(z.union([z.string().max(1024), z.record(z.string(), z.unknown())]))
			.max(200)
			.optional(),
		gate: z
			.enum([
				"prototype",
				"vertical-slice",
				"content-complete",
				"release-candidate",
				"release",
			])
			.nullable()
			.optional(),
		due: z.string().nullable().optional(),
		done: z.string().nullable().optional(),
	})
	.loose();

export const saveGoals = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				goals: z.array(goal).max(500),
				milestones: z.array(milestone).max(500),
				expectedSha256: z.string().nullable().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).saveGoalsDoc(data));

export const setAcceptance = createServerFn({ method: "POST" })
	.validator((value: unknown) =>
		z
			.object({
				slug,
				id,
				action: z.enum(["accept", "withdraw", "reopen"]),
				expectedSha256: z.string().optional(),
			})
			.parse(value),
	)
	.handler(async ({ data }) => (await server()).milestoneAcceptance(data));
