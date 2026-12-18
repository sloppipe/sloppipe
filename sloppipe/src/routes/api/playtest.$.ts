import { createFileRoute } from "@tanstack/react-router";

// Shareable playtest links: /api/playtest/~<token>/... (page, build files,
// downloads, feedback POST). Everything is in src/server/playtest/; the
// access gate runs before this (policy.ts invariant 5).
const serve = async (request: Request) =>
	(await import("#/server/playtest/playtest.server")).servePlaytest(request);

export const Route = createFileRoute("/api/playtest/$")({
	server: {
		handlers: {
			GET: ({ request }) => serve(request),
			HEAD: ({ request }) => serve(request),
			POST: ({ request }) => serve(request),
		},
	},
});
