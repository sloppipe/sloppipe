import { and, eq } from "drizzle-orm";
import * as schema from "#/db/schema";
import type { Db } from "./index-store";

// Per-viewer "last seen" markers for the change feed. A marker stores the
// commit the viewer had seen, so "what changed since" is `git log seenRev..HEAD`.

export const LAN_VIEWER = "lan";

export async function getLastSeen(db: Db, viewer: string, scope: string) {
	const [row] = await db
		.select()
		.from(schema.lastSeen)
		.where(
			and(eq(schema.lastSeen.viewer, viewer), eq(schema.lastSeen.scope, scope)),
		)
		.limit(1);
	return row ?? null;
}

export async function markSeen(
	db: Db,
	viewer: string,
	scope: string,
	seenRev: string | null,
) {
	const seenAt = new Date();
	await db
		.insert(schema.lastSeen)
		.values({ viewer, scope, seenRev, seenAt })
		.onConflictDoUpdate({
			target: [schema.lastSeen.viewer, schema.lastSeen.scope],
			set: { seenRev, seenAt },
		});
	return { viewer, scope, seenRev, seenAt };
}
