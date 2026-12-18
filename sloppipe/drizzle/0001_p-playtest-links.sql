CREATE TABLE "playtest_link" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"build_id" text NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"max_responses" integer,
	"responses" integer DEFAULT 0 NOT NULL,
	"last_response_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "playtest_link_slug_idx" ON "playtest_link" USING btree ("slug");