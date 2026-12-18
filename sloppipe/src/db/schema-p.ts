import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// Area P (playtest links). App state only: the feedback a link collects is
// content (content/games/<slug>/feedback/), the link records and their
// counters are not. Revoking is a column, so it survives a restart.

/** One shareable playtest link for one build of one game. */
export const playtestLink = pgTable(
	"playtest_link",
	{
		/** 16 random hex characters; the first half of the token. */
		id: text("id").primaryKey(),
		slug: text("slug").notNull(),
		/** Studio build id (12 hex, `/studio/build/<id>`). */
		buildId: text("build_id").notNull(),
		label: text("label").notNull(),
		createdAt: timestamp("created_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		revokedAt: timestamp("revoked_at", { mode: "date", withTimezone: true }),
		/** null: no cap. */
		maxResponses: integer("max_responses"),
		responses: integer("responses").notNull().default(0),
		lastResponseAt: timestamp("last_response_at", {
			mode: "date",
			withTimezone: true,
		}),
	},
	(table) => [index("playtest_link_slug_idx").on(table.slug)],
);
