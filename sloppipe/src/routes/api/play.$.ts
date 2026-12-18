import { createFileRoute } from "@tanstack/react-router";

// Read-only studio files and playable web builds. Everything is in
// src/server/studio/handlers.server.ts; the access gate runs before this.
export const Route = createFileRoute("/api/play/$")({
	server: {
		handlers: {
			GET: async ({ request, params }) => {
				const [{ handlePlay }, { contentRoot }] = await Promise.all([
					import("#/server/studio/handlers.server"),
					import("#/server/content/root"),
				]);
				return handlePlay(request, contentRoot(), params._splat ?? "");
			},
			HEAD: async ({ request, params }) => {
				const [{ handlePlay }, { contentRoot }] = await Promise.all([
					import("#/server/studio/handlers.server"),
					import("#/server/content/root"),
				]);
				return handlePlay(request, contentRoot(), params._splat ?? "");
			},
		},
	},
});
