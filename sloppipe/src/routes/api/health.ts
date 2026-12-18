import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { db } from "#/db";

export const Route = createFileRoute("/api/health")({
	server: {
		handlers: {
			GET: async () => {
				try {
					await db.execute(sql`select 1`);
					return Response.json(
						{ status: "ok", checks: { database: "ok" } },
						{ headers: { "cache-control": "no-store" } },
					);
				} catch {
					return Response.json(
						{ status: "unhealthy", checks: { database: "failed" } },
						{ status: 503, headers: { "cache-control": "no-store" } },
					);
				}
			},
		},
	},
});
