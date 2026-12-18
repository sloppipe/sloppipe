// Content types by extension for serving repo files. Delivery headers come
// from @formless63/file-delivery, which decides inline vs download itself.
const TYPES: Record<string, string> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	svg: "image/svg+xml",
	bmp: "image/bmp",
	md: "text/markdown; charset=utf-8",
	markdown: "text/markdown; charset=utf-8",
	txt: "text/plain; charset=utf-8",
	log: "text/plain; charset=utf-8",
	json: "application/json",
	csv: "text/csv; charset=utf-8",
	wav: "audio/wav",
	ogg: "audio/ogg",
	mp3: "audio/mpeg",
	mp4: "video/mp4",
	webm: "video/webm",
	pdf: "application/pdf",
	zip: "application/zip",
	// Reference file types accepted by uploads (allowlist.ts UPLOAD_TYPES).
	heic: "image/heic",
	heif: "image/heif",
	oga: "audio/ogg",
	opus: "audio/ogg",
	flac: "audio/flac",
	m4a: "audio/mp4",
	aac: "audio/aac",
	m4v: "video/mp4",
	mov: "video/quicktime",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
	obj: "model/obj",
	stl: "model/stl",
	ply: "model/ply",
	"3mf": "model/3mf",
};

export function contentTypeFor(path: string): string {
	const ext = path.split(".").pop()?.toLowerCase() ?? "";
	return TYPES[ext] ?? "application/octet-stream";
}
