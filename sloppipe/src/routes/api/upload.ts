import { createFileRoute } from "@tanstack/react-router";
import { db } from "#/db";
import { reindexPath } from "#/server/content/index-store";
import { contentRoot } from "#/server/content/root";
import { handleUpload } from "#/server/content/upload";
import { log } from "#/server/log";

// Multipart upload of one reference file (idea attachment or mood-board
// file). The access gate (server/access.ts and src/start.ts) runs first, so
// the exact-origin rule for mutations applies here like everywhere else.
// Stores the bytes only; the caller records the returned metadata with an
// owner action, which is what triggers the commit.
export const Route = createFileRoute("/api/upload")({
	server: {
		handlers: {
			POST: async ({ request }) => {
				const root = contentRoot();
				return await handleUpload(request, {
					root,
					afterStore: async (upload) => {
						log({
							event: "upload.stored",
							file: upload.file,
							bytes: upload.bytes,
						});
						await reindexPath(db, root, upload.file).catch(() => null);
					},
				});
			},
		},
	},
});
