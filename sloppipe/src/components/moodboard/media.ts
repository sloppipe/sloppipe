// What kind of viewer a reference file needs. Pure, shared by the inbox and
// the mood board (browser and server).

export type MediaKind =
	| "image"
	| "audio"
	| "video"
	| "pdf"
	| "model"
	| "text"
	| "other";

const BY_EXTENSION: Record<string, MediaKind> = {
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	avif: "image",
	bmp: "image",
	heic: "image",
	heif: "image",
	mp3: "audio",
	wav: "audio",
	ogg: "audio",
	oga: "audio",
	opus: "audio",
	flac: "audio",
	m4a: "audio",
	aac: "audio",
	mp4: "video",
	m4v: "video",
	webm: "video",
	mov: "video",
	pdf: "pdf",
	glb: "model",
	gltf: "model",
	obj: "model",
	stl: "model",
	ply: "model",
	"3mf": "model",
	txt: "text",
	md: "text",
};

export function extensionOf(name: string): string {
	const base = name.split("/").pop() ?? name;
	const dot = base.lastIndexOf(".");
	return dot > 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function mediaKind(
	mediaType: string | null | undefined,
	name = "",
): MediaKind {
	const type = (mediaType ?? "").toLowerCase();
	if (type.startsWith("image/")) return "image";
	if (type.startsWith("audio/")) return "audio";
	if (type.startsWith("video/")) return "video";
	if (type === "application/pdf") return "pdf";
	if (type.startsWith("model/")) return "model";
	if (type.startsWith("text/")) return "text";
	return BY_EXTENSION[extensionOf(name)] ?? "other";
}

/** Browsers cannot draw HEIC/HEIF; those get an icon tile and a download link. */
export function showsAsImage(
	mediaType: string | null | undefined,
	name = "",
): boolean {
	if (mediaKind(mediaType, name) !== "image") return false;
	const ext = extensionOf(name);
	const type = (mediaType ?? "").toLowerCase();
	return !(
		ext === "heic" ||
		ext === "heif" ||
		type === "image/heic" ||
		type === "image/heif"
	);
}

export function fileUrl(path: string, download = false): string {
	const url = `/api/file/${path.split("/").map(encodeURIComponent).join("/")}`;
	return download ? `${url}?download=1` : url;
}

export function fileName(path: string): string {
	return path.split("/").pop() ?? path;
}

export const KIND_LABEL: Record<MediaKind, string> = {
	image: "Image",
	audio: "Audio",
	video: "Video",
	pdf: "PDF",
	model: "3D model",
	text: "Text",
	other: "File",
};
