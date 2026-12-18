import { createReadStream } from "node:fs";
import { Readable } from "node:stream";

// A small, safe file responder: HEAD, and one `Range` (Safari will not play
// audio or video without byte ranges). Callers pass the security headers.

export function parseRange(
	header: string | null,
	size: number,
): { start: number; end: number } | "unsatisfiable" | null {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) return null; // unknown unit or several ranges: serve it whole
	const [, from = "", to = ""] = match;
	if (from === "" && to === "") return null;
	let start: number;
	let end: number;
	if (from === "") {
		const suffix = Number(to);
		if (suffix === 0) return "unsatisfiable";
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(from);
		end = to === "" ? size - 1 : Math.min(Number(to), size - 1);
	}
	if (start >= size || start > end) return "unsatisfiable";
	return { start, end };
}

export function fileResponse(
	request: Request,
	abs: string,
	size: number,
	headers: Record<string, string>,
): Response {
	const head = request.method === "HEAD";
	const range = parseRange(request.headers.get("range"), size);
	if (range === "unsatisfiable")
		return new Response(null, {
			status: 416,
			headers: {
				...headers,
				"content-range": `bytes */${size}`,
				"content-length": "0",
			},
		});
	if (range) {
		const length = range.end - range.start + 1;
		return new Response(
			head
				? null
				: (Readable.toWeb(
						createReadStream(abs, { start: range.start, end: range.end }),
					) as ReadableStream),
			{
				status: 206,
				headers: {
					...headers,
					"content-length": String(length),
					"content-range": `bytes ${range.start}-${range.end}/${size}`,
				},
			},
		);
	}
	return new Response(
		head ? null : (Readable.toWeb(createReadStream(abs)) as ReadableStream),
		{ status: 200, headers: { ...headers, "content-length": String(size) } },
	);
}
