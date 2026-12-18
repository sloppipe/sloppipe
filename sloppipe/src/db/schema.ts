import { sql } from "drizzle-orm";
import {
	boolean,
	customType,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	serial,
	text,
	timestamp,
	uniqueIndex,
} from "drizzle-orm/pg-core";

// The database holds app state only. Content lives in files in the repo;
// everything in content_index can be rebuilt from them.

const tsvector = customType<{ data: string }>({
	dataType: () => "tsvector",
});

const createdAt = () =>
	timestamp("created_at", { mode: "date", withTimezone: true })
		.defaultNow()
		.notNull();
const updatedAt = () =>
	timestamp("updated_at", { mode: "date", withTimezone: true })
		.defaultNow()
		.notNull();

// --- Better Auth -----------------------------------------------------------

export const user = pgTable("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: boolean("email_verified").default(false).notNull(),
	image: text("image"),
	createdAt: createdAt(),
	updatedAt: updatedAt(),
});

export const session = pgTable(
	"session",
	{
		id: text("id").primaryKey(),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		token: text("token").notNull().unique(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
		ipAddress: text("ip_address"),
		userAgent: text("user_agent"),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
	},
	(table) => [index("session_user_idx").on(table.userId)],
);

export const account = pgTable(
	"account",
	{
		id: text("id").primaryKey(),
		accountId: text("account_id").notNull(),
		providerId: text("provider_id").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		accessToken: text("access_token"),
		refreshToken: text("refresh_token"),
		idToken: text("id_token"),
		accessTokenExpiresAt: timestamp("access_token_expires_at", {
			mode: "date",
			withTimezone: true,
		}),
		refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
			mode: "date",
			withTimezone: true,
		}),
		scope: text("scope"),
		password: text("password"),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [
		uniqueIndex("account_provider_identity_idx").on(
			table.providerId,
			table.accountId,
		),
		index("account_user_idx").on(table.userId),
	],
);

export const verification = pgTable(
	"verification",
	{
		id: text("id").primaryKey(),
		identifier: text("identifier").notNull(),
		value: text("value").notNull(),
		expiresAt: timestamp("expires_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt(),
	},
	(table) => [index("verification_identifier_idx").on(table.identifier)],
);

// --- App state -------------------------------------------------------------

/** Key/value settings edited in the UI. Values are validated in src/server/settings.ts. */
export const appSetting = pgTable("app_setting", {
	key: text("key").primaryKey(),
	value: jsonb("value").notNull(),
	updatedAt: updatedAt(),
});

/** Rebuildable index of content files. Dropping every row loses nothing. */
export const contentIndex = pgTable(
	"content_index",
	{
		path: text("path").primaryKey(),
		kind: text("kind").notNull(),
		title: text("title").notNull(),
		frontMatter: jsonb("front_matter").notNull().default({}),
		body: text("body").notNull().default(""),
		bytes: integer("bytes").notNull(),
		sha256: text("sha256").notNull(),
		modifiedAt: timestamp("modified_at", {
			mode: "date",
			withTimezone: true,
		}).notNull(),
		indexedAt: timestamp("indexed_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		search: tsvector("search").generatedAlwaysAs(
			sql`to_tsvector('simple', coalesce("title", '') || ' ' || coalesce("body", ''))`,
		),
	},
	(table) => [
		index("content_index_kind_idx").on(table.kind),
		index("content_index_search_idx").using("gin", table.search),
	],
);

/** One row per index rebuild, newest last. */
export const indexRun = pgTable("index_run", {
	id: serial("id").primaryKey(),
	startedAt: timestamp("started_at", { mode: "date", withTimezone: true })
		.defaultNow()
		.notNull(),
	finishedAt: timestamp("finished_at", { mode: "date", withTimezone: true }),
	status: text("status").notNull(),
	files: integer("files").notNull().default(0),
	skipped: integer("skipped").notNull().default(0),
	error: text("error"),
});

/**
 * Per-viewer "last seen" markers for the change feed. `viewer` is the user id
 * when signed in, or `lan` when auth is off.
 */
export const lastSeen = pgTable(
	"last_seen",
	{
		viewer: text("viewer").notNull(),
		scope: text("scope").notNull(),
		seenAt: timestamp("seen_at", { mode: "date", withTimezone: true })
			.defaultNow()
			.notNull(),
		seenRev: text("seen_rev"),
	},
	(table) => [primaryKey({ columns: [table.viewer, table.scope] })],
);

// --- Area tables -----------------------------------------------------------
// Each feature area owns one schema file, so parallel branches never edit
// this one. Migration naming and merge rule: sloppipe/README.md.
export * from "./schema-a";
export * from "./schema-b";
export * from "./schema-d";
export * from "./schema-p";
