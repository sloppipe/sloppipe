import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { SAME_FORMAT_TYPES, uploadType } from "@formless63/file-delivery";
import { fileTypeFromBuffer } from "file-type";
import { MAX_REFERENCE_BYTES, MAX_UPLOAD_REQUEST_BYTES } from "./allowlist";
import { isSlug } from "./docs";
import { FEEDBACK_ID, IDEA_ID } from "./layout";
import { ContentPathError } from "./paths";
import uploadTypes from "./upload-types.json";
import { ContentConflictError, writeContentFile } from "./write";

/** Accepted upload types by extension: the one list the CLI's `--file` reads too. */
const UPLOAD_TYPES: Readonly<Record<string, string>> = uploadTypes.types;

// Reference file uploads (CONTENT.md section 3): idea attachments in
// content/inbox/files/<idea-id>/ and mood-board files in
// content/games/<slug>/moodboard/files/. This stores the bytes only; the
// caller writes the metadata it returns into the idea's front matter or
// board.json with an owner action (updateIdea / saveMoodboard), which also
// recomputes it from disk. Serving goes through /api/file.

export type UploadTarget =
	| { kind: "idea"; id: string }
	| { kind: "moodboard"; slug: string }
	/** A feedback entry's photos and screenshots: content/games/<slug>/feedback/files/<id>/. */
	| { kind: "feedback"; slug: string; id: string };

export interface StoredUpload {
	/** Repo-relative path, as stored in content metadata. */
	file: string;
	name: string;
	sha256: string;
	bytes: number;
	media_type: string;
}

export class UploadError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "UploadError";
	}
}

/** CONTENT.md section 3 / the CLI's store_file: base name, runs outside [A-Za-z0-9._-] become "-". */
export function sanitiseFileName(input: string): string {
	const base = input.split(/[/\\]/).pop() ?? "";
	const cleaned = base
		.replace(/[^A-Za-z0-9._-]+/g, "-")
		.replace(/^[.-]+/, "")
		.slice(0, 120);
	return cleaned || "file";
}

/** Python os.path.splitext on a name without leading dots. */
function splitExt(name: string): [string, string] {
	const dot = name.lastIndexOf(".");
	return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

export function uploadDir(target: UploadTarget): string {
	if (target.kind === "idea") {
		if (!IDEA_ID.test(target.id)) throw new UploadError(400, "Invalid idea id");
		return `content/inbox/files/${target.id}`;
	}
	if (!isSlug(target.slug)) throw new UploadError(400, "Invalid game slug");
	if (target.kind === "feedback") {
		if (!FEEDBACK_ID.test(target.id))
			throw new UploadError(400, "Invalid feedback id");
		return `content/games/${target.slug}/feedback/files/${target.id}`;
	}
	return `content/games/${target.slug}/moodboard/files`;
}

/** Detected types that are the same format as the extension's type. */
const SAME_FORMAT: Readonly<Record<string, readonly string[]>> = {
	...SAME_FORMAT_TYPES,
	"audio/x-m4a": ["audio/mp4"],
	"audio/mp4": ["video/mp4"],
	"video/mp4": ["audio/mp4"],
	"video/x-m4v": ["video/mp4"],
	"audio/x-flac": ["audio/flac"],
	"audio/opus": ["audio/ogg"],
	"audio/x-wav": ["audio/wav"],
	"audio/vnd.wave": ["audio/wav"],
	"audio/webm": ["video/webm"],
	"image/heif": ["image/heic"],
	"image/heic": ["image/heif"],
	"image/heic-sequence": ["image/heic"],
	"image/heif-sequence": ["image/heif"],
};

/** The type to store for an upload, or an UploadError (415). */
export async function checkUploadType(
	name: string,
	bytes: Uint8Array,
): Promise<string> {
	const ext = splitExt(name)[1].slice(1).toLowerCase();
	const canonical = UPLOAD_TYPES[ext];
	if (!canonical)
		throw new UploadError(
			415,
			`.${ext || "(none)"} files are not accepted (images, audio, video, PDF, text, 3D models)`,
		);
	const detected = (await fileTypeFromBuffer(bytes))?.mime ?? null;
	const decision = uploadType({
		detected,
		declared: canonical,
		filename: name,
		sameFormat: SAME_FORMAT,
	});
	if (!decision.ok)
		throw new UploadError(
			415,
			`The file's contents are ${decision.detected}, not .${ext}`,
		);
	return canonical;
}

async function targetExists(
	root: string,
	target: UploadTarget,
): Promise<boolean> {
	const rel =
		target.kind === "idea"
			? `content/inbox/${target.id}.md`
			: target.kind === "feedback"
				? `content/games/${target.slug}/feedback/${target.id}.md`
				: `content/games/${target.slug}/settings.json`;
	return (await lstat(join(root, rel)).catch(() => null))?.isFile() ?? false;
}

/** Store one reference file under its target's files/ folder with a fresh, sanitised name. */
export async function storeUpload(
	root: string,
	input: { target: UploadTarget; filename: string; bytes: Uint8Array },
): Promise<StoredUpload> {
	const dir = uploadDir(input.target);
	if (!(await targetExists(root, input.target)))
		throw new UploadError(
			404,
			input.target.kind === "idea"
				? "No such idea"
				: input.target.kind === "feedback"
					? "No such feedback entry"
					: "No such game entry",
		);
	if (input.bytes.byteLength === 0)
		throw new UploadError(400, "The file is empty");
	if (input.bytes.byteLength > MAX_REFERENCE_BYTES)
		throw new UploadError(
			413,
			`Files are limited to ${MAX_REFERENCE_BYTES / 1024 / 1024} MiB`,
		);
	const name = sanitiseFileName(input.filename);
	const mediaType = await checkUploadType(name, input.bytes);
	const [stem, ext] = splitExt(name);
	for (let n = 1; n < 1000; n += 1) {
		const candidate = n === 1 ? name : `${stem}-${n}${ext}`;
		try {
			const written = await writeContentFile(
				root,
				`${dir}/${candidate}`,
				input.bytes,
				{
					expectedSha256: null,
					maxBytes: MAX_REFERENCE_BYTES,
				},
			);
			return {
				file: written.rel,
				name: candidate,
				sha256: written.sha256,
				bytes: written.bytes,
				media_type: mediaType,
			};
		} catch (error) {
			if (!(error instanceof ContentConflictError)) throw error;
		}
	}
	throw new UploadError(409, "Too many files with this name");
}

/** Parse a multipart body without ever holding more than `max` bytes of it. */
export async function readLimitedFormData(
	request: Request,
	max: number,
): Promise<FormData> {
	const type = request.headers.get("content-type") ?? "";
	if (!type.toLowerCase().startsWith("multipart/form-data"))
		throw new UploadError(415, "Send multipart/form-data");
	const declared = Number(request.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > max)
		throw new UploadError(
			413,
			`Uploads are limited to ${Math.floor(max / 1024 / 1024)} MiB`,
		);
	if (!request.body) throw new UploadError(400, "Empty request");
	let seen = 0;
	const limited = request.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				seen += chunk.byteLength;
				if (seen > max)
					controller.error(new UploadError(413, "Upload is too large"));
				else controller.enqueue(chunk);
			},
		}),
	);
	const copy = new Request("http://upload.invalid/", {
		method: "POST",
		headers: { "content-type": type },
		body: limited,
		duplex: "half",
	} as RequestInit & { duplex: "half" });
	try {
		return await copy.formData();
	} catch {
		if (seen > max) throw new UploadError(413, "Upload is too large");
		throw new UploadError(400, "Not a valid multipart form");
	}
}

function json(status: number, body: unknown): Response {
	return Response.json(body, {
		status,
		headers: { "cache-control": "no-store" },
	});
}

/**
 * POST /api/upload: multipart fields `target` (`idea` | `moodboard` |
 * `feedback`), `id` (idea id, game slug, or `<slug>/<feedback id>`) and one
 * `file`. Answers
 * `{ ok: true, upload: StoredUpload }` or `{ ok: false, error }`.
 */
export async function handleUpload(
	request: Request,
	deps: { root: string; afterStore?: (upload: StoredUpload) => Promise<void> },
): Promise<Response> {
	try {
		const form = await readLimitedFormData(request, MAX_UPLOAD_REQUEST_BYTES);
		const kind = form.get("target");
		const id = form.get("id");
		const file = form.get("file");
		if (typeof id !== "string") throw new UploadError(400, "Missing id");
		const target: UploadTarget =
			kind === "idea"
				? { kind: "idea", id }
				: kind === "moodboard"
					? { kind: "moodboard", slug: id }
					: kind === "feedback"
						? {
								kind: "feedback",
								slug: id.split("/")[0] ?? "",
								id: id.split("/").length === 2 ? (id.split("/")[1] ?? "") : "",
							}
						: (() => {
								throw new UploadError(
									400,
									"target must be idea, moodboard or feedback",
								);
							})();
		if (!file || typeof file === "string")
			throw new UploadError(400, "Missing file");
		const upload = await storeUpload(deps.root, {
			target,
			filename: file.name,
			bytes: new Uint8Array(await file.arrayBuffer()),
		});
		await deps.afterStore?.(upload);
		return json(201, { ok: true, upload });
	} catch (error) {
		if (error instanceof UploadError)
			return json(error.status, { ok: false, error: error.message });
		if (error instanceof ContentPathError)
			return json(400, { ok: false, error: error.message });
		throw error;
	}
}
