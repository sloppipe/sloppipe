import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileDelivery } from "@formless63/file-delivery";
import { createFileRoute } from "@tanstack/react-router";
import { contentTypeFor } from "#/server/content/mime";
import { ContentPathError, resolveForRead } from "#/server/content/paths";
import { parseRange } from "#/server/content/range";
import { contentRoot } from "#/server/content/root";

// Read-only file serving from the content root: captures, artifacts, reference
// files. Traversal/symlink/denylist checks in resolveForRead; safe delivery
// headers (sandbox CSP, nosniff, legal Content-Disposition) from file-delivery;
// single byte ranges so audio and video can seek.
async function serve(
	request: Request,
	splat: string | undefined,
	head: boolean,
) {
	const url = new URL(request.url);
	let target: Awaited<ReturnType<typeof resolveForRead>>;
	try {
		target = await resolveForRead(contentRoot(), splat ?? "");
	} catch (error) {
		const status =
			error instanceof ContentPathError && error.code === "not-found"
				? 404
				: 403;
		return new Response(status === 404 ? "Not found\n" : "Refused\n", {
			status,
			headers: { "content-type": "text/plain; charset=utf-8" },
		});
	}
	const info = await stat(target.abs);
	const delivery = fileDelivery({
		contentType: contentTypeFor(target.rel),
		filename: target.rel.split("/").pop() ?? "file",
		download: url.searchParams.get("download") === "1",
	});
	const headers: Record<string, string> = {
		...delivery.headers,
		"accept-ranges": "bytes",
		"cache-control": "private, max-age=60",
		"last-modified": info.mtime.toUTCString(),
	};
	const range = parseRange(request.headers.get("range"), info.size);
	if (range.kind === "unsatisfiable")
		return new Response(null, {
			status: 416,
			headers: { ...headers, "content-range": `bytes */${info.size}` },
		});
	const start = range.kind === "partial" ? range.start : 0;
	const end = range.kind === "partial" ? range.end : info.size - 1;
	headers["content-length"] = String(Math.max(0, end - start + 1));
	if (range.kind === "partial")
		headers["content-range"] = `bytes ${start}-${end}/${info.size}`;
	const status = range.kind === "partial" ? 206 : 200;
	if (head || info.size === 0) return new Response(null, { status, headers });
	const stream = Readable.toWeb(
		createReadStream(target.abs, { start, end }),
	) as ReadableStream;
	return new Response(stream, { status, headers });
}

export const Route = createFileRoute("/api/file/$")({
	server: {
		handlers: {
			GET: ({ params, request }) => serve(request, params._splat, false),
			HEAD: ({ params, request }) => serve(request, params._splat, true),
		},
	},
});
