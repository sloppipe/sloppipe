import { stat } from "node:fs/promises";
import { fileDelivery } from "@formless63/file-delivery";
import { parsePlayPath, playTokenPrefix } from "../access/play-token";
import { contentTypeFor } from "../content/mime";
import { ContentPathError } from "../content/paths";
import { playBuildDir } from "./discover";
import { resolveStudioFile } from "./paths";
import {
	PLAY_ID,
	playHeaders,
	playPrefix,
	requestOrigin,
	resolvePlayFile,
} from "./play";
import { fileResponse } from "./serve";

// Request handling for /api/play/**, kept out of the route file so tests can
// call it with a plain Request.
//
//   /api/play/b/<id>/<path>   a file of a playable web build (CSP + sandbox)
//   /api/play/f/<rel path>    a capture, result or artifact from the studio paths
//
// The access gate (nitro middleware + request middleware) runs before this.

function text(
	status: number,
	body: string,
	extra: Record<string, string> = {},
) {
	return new Response(body, {
		status,
		headers: {
			"content-type": "text/plain; charset=utf-8",
			"cache-control": "no-store",
			"x-content-type-options": "nosniff",
			...extra,
		},
	});
}

function refusal(error: unknown): Response {
	if (error instanceof ContentPathError)
		return error.code === "not-found"
			? text(404, "Not found\n")
			: text(403, "Refused\n");
	throw error;
}

export async function handlePlay(
	request: Request,
	root: string,
	splat: string,
): Promise<Response> {
	if (request.method !== "GET" && request.method !== "HEAD")
		return text(405, "Method not allowed\n", { allow: "GET, HEAD" });
	const slash = splat.indexOf("/");
	const kind = slash < 0 ? splat : splat.slice(0, slash);
	const rest = slash < 0 ? "" : splat.slice(slash + 1);
	if (kind === "b") return await playBuild(request, root, rest);
	if (kind === "f") return await studioFile(request, root, rest);
	return text(404, "Not found\n");
}

async function playBuild(
	request: Request,
	root: string,
	rest: string,
): Promise<Response> {
	const slash = rest.indexOf("/");
	const id = slash < 0 ? rest : rest.slice(0, slash);
	const inner = slash < 0 ? "" : rest.slice(slash + 1);
	if (!PLAY_ID.test(id)) return text(404, "Not found\n");
	if (slash < 0)
		return new Response(null, {
			status: 308,
			headers: { location: playPrefix(id), "cache-control": "no-store" },
		});
	// `b/<id>/~<token>/rest`: a signed play token for a sandboxed frame. The
	// access gate already checked it (against this id); here it is only
	// stripped. Anything starting with `~` that is not a well-formed token path
	// is not a build file (dot-like names are never served anyway).
	let served = inner;
	if (inner.startsWith("~")) {
		const parsed = parsePlayPath(`/api/play/b/${id}/${inner}`);
		if (!parsed) return text(404, "Not found\n");
		if (!inner.includes("/"))
			return new Response(null, {
				status: 308,
				headers: {
					location: playTokenPrefix(id, parsed.token),
					"cache-control": "no-store",
				},
			});
		served = parsed.rest;
	}
	const buildRel = await playBuildDir(root, id);
	if (!buildRel) return text(404, "Not found\n");
	try {
		const file = await resolvePlayFile(root, buildRel, served);
		const headers = playHeaders({
			id,
			origin: requestOrigin(request.headers, request.url),
			contentType: file.contentType,
			bytes: file.bytes,
		});
		return fileResponse(request, file.abs, file.bytes, headers);
	} catch (error) {
		return refusal(error);
	}
}

async function studioFile(
	request: Request,
	root: string,
	rel: string,
): Promise<Response> {
	try {
		const target = await resolveStudioFile(root, rel);
		const info = await stat(target.abs);
		const delivery = fileDelivery({
			contentType: contentTypeFor(target.rel),
			filename: target.rel.split("/").pop() ?? "file",
			download: new URL(request.url).searchParams.get("download") === "1",
		});
		return fileResponse(request, target.abs, info.size, {
			...delivery.headers,
			"cache-control": "private, max-age=60",
			"accept-ranges": "bytes",
		});
	} catch (error) {
		return refusal(error);
	}
}
