import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { playtestLink } from "#/db/schema";
import type { Db } from "../content/index-store";
import { LINK_ID, type LinkRecord, newLinkId } from "./token";

// Playtest link records (database; see schema-p.ts). No content here.

export const EXPIRY_DAYS = [1, 7, 30] as const;
export const MAX_LINK_RESPONSES = 1000;

export async function getLink(db: Db, id: string): Promise<LinkRecord | null> {
	if (!LINK_ID.test(id)) return null;
	const rows = await db
		.select()
		.from(playtestLink)
		.where(eq(playtestLink.id, id))
		.limit(1);
	return rows[0] ?? null;
}

export async function listLinks(db: Db, slug: string): Promise<LinkRecord[]> {
	return await db
		.select()
		.from(playtestLink)
		.where(eq(playtestLink.slug, slug))
		.orderBy(desc(playtestLink.createdAt))
		.limit(200);
}

export async function insertLink(
	db: Db,
	input: {
		slug: string;
		buildId: string;
		label: string;
		days: (typeof EXPIRY_DAYS)[number];
		maxResponses: number | null;
		now?: Date;
	},
): Promise<LinkRecord> {
	const now = input.now ?? new Date();
	// Whole seconds: the token's mac covers the expiry in seconds.
	const expiresAt = new Date(
		Math.floor(now.getTime() / 1000) * 1000 + input.days * 86_400_000,
	);
	const rows = await db
		.insert(playtestLink)
		.values({
			id: newLinkId(),
			slug: input.slug,
			buildId: input.buildId,
			label: input.label,
			createdAt: now,
			expiresAt,
			maxResponses: input.maxResponses,
		})
		.returning();
	return rows[0] as LinkRecord;
}

export async function revokeLink(
	db: Db,
	id: string,
	now = new Date(),
): Promise<LinkRecord | null> {
	const rows = await db
		.update(playtestLink)
		.set({ revokedAt: now })
		.where(and(eq(playtestLink.id, id), isNull(playtestLink.revokedAt)))
		.returning();
	return rows[0] ?? (await getLink(db, id));
}

/**
 * Take one response slot atomically: only while the link is not revoked, not
 * expired and under its cap. Null when no slot is left.
 */
export async function claimResponse(
	db: Db,
	id: string,
	now = new Date(),
): Promise<LinkRecord | null> {
	const rows = await db
		.update(playtestLink)
		.set({
			responses: sql`${playtestLink.responses} + 1`,
			lastResponseAt: now,
		})
		.where(
			and(
				eq(playtestLink.id, id),
				isNull(playtestLink.revokedAt),
				gt(playtestLink.expiresAt, now),
				or(
					isNull(playtestLink.maxResponses),
					lt(playtestLink.responses, playtestLink.maxResponses),
				),
			),
		)
		.returning();
	return rows[0] ?? null;
}

/** Give a slot back when the feedback could not be saved. */
export async function releaseResponse(db: Db, id: string): Promise<void> {
	await db
		.update(playtestLink)
		.set({ responses: sql`greatest(${playtestLink.responses} - 1, 0)` })
		.where(eq(playtestLink.id, id));
}
