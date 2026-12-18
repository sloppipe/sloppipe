// Content types for files inside a playable web build. Games load wasm, models,
// audio, fonts and compressed textures; a wrong type breaks them (wasm must be
// application/wasm for streaming compile). Unknown types are octet-stream and
// every response is nosniff.
const TYPES: Record<string, string> = {
	html: "text/html; charset=utf-8",
	htm: "text/html; charset=utf-8",
	js: "text/javascript; charset=utf-8",
	mjs: "text/javascript; charset=utf-8",
	css: "text/css; charset=utf-8",
	json: "application/json; charset=utf-8",
	map: "application/json; charset=utf-8",
	webmanifest: "application/manifest+json; charset=utf-8",
	txt: "text/plain; charset=utf-8",
	xml: "application/xml; charset=utf-8",
	csv: "text/csv; charset=utf-8",
	wasm: "application/wasm",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
	obj: "text/plain; charset=utf-8",
	fbx: "application/octet-stream",
	bin: "application/octet-stream",
	basis: "application/octet-stream",
	ktx2: "image/ktx2",
	dds: "image/vnd-ms.dds",
	hdr: "application/octet-stream",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	svg: "image/svg+xml",
	ico: "image/x-icon",
	bmp: "image/bmp",
	mp3: "audio/mpeg",
	ogg: "audio/ogg",
	oga: "audio/ogg",
	opus: "audio/ogg; codecs=opus",
	wav: "audio/wav",
	flac: "audio/flac",
	m4a: "audio/mp4",
	aac: "audio/aac",
	mid: "audio/midi",
	midi: "audio/midi",
	mp4: "video/mp4",
	webm: "video/webm",
	ogv: "video/ogg",
	woff: "font/woff",
	woff2: "font/woff2",
	ttf: "font/ttf",
	otf: "font/otf",
	atlas: "text/plain; charset=utf-8",
	fnt: "text/plain; charset=utf-8",
	tmx: "application/xml; charset=utf-8",
	tsx: "application/xml; charset=utf-8",
};

export function playContentType(path: string): string {
	const name = path.split("/").pop() ?? "";
	const dot = name.lastIndexOf(".");
	const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
	return TYPES[ext] ?? "application/octet-stream";
}
