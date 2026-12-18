// THE single place that says which repo paths SlopPipe may write and read.
//
// Layout: docs/sloppipe/CONTENT.md (contract v1). All SlopPipe content lives
// under content/; nothing is written in games/ or platforms/. Keep WRITE_GLOBS
// in step with the host committer's pathspec list, deploy/content-pathspecs
// (`content/` <-> `content/**`): allowlist.test.ts fails when they drift.
// Deny always wins over allow.

/** Content paths the app may create, replace or delete. */
export const WRITE_GLOBS: readonly string[] = ["content/**"];

/** Never written, whatever WRITE_GLOBS says. */
export const WRITE_DENY_GLOBS: readonly string[] = [
	"**/.git/**",
	"**/.git",
	"**/.env*",
	"**/node_modules/**",
];

/** Never read or served (on top of the traversal and symlink checks). */
export const READ_DENY_GLOBS: readonly string[] = [
	".git/**",
	".git",
	"**/.git/**",
	"**/.git",
	".claude/**",
	"**/.env*",
	"**/private/**",
	"**/node_modules/**",
	"**/*.pem",
	"**/*.key",
	"**/id_*",
];

/**
 * Under `.cache/` (shared tool installs, SDKs, scratch runs) only these are
 * readable: scratch run output (captures, result.json). Tool installs under
 * `.cache/kits/**` and every other `.cache` folder stay private. Checked on
 * the requested path and on its real path (paths.ts).
 */
export const CACHE_READ_GLOBS: readonly string[] = [".cache/scratch/**"];

/** Where the content index looks (a subset of what may be read). */
export const INDEX_GLOBS: readonly string[] = ["content/**"];

/** Binary reference files live only in folders named files/ (CONTENT.md section 3, Git LFS). */
export const BINARY_GLOBS: readonly string[] = ["content/**/files/**"];

/** Largest reference file (CONTENT.md section 3). */
export const MAX_REFERENCE_BYTES = 50 * 1024 * 1024;

/** File types the index reads as text. Everything else is listed by name only. */
export const INDEX_TEXT_EXTENSIONS: readonly string[] = [
	".md",
	".markdown",
	".txt",
	".json",
	".jsonl",
];

/** Largest file the index or a text read will load into memory. */
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

/**
 * What an upload may be (CONTENT.md section 3 reference files), by extension.
 * Images (no SVG: it can carry script), audio, video, PDF, plain text and
 * common 3D model formats. The stored type comes from this table; the bytes
 * must not contradict it (upload.ts checks the signature).
 */
export const UPLOAD_TYPES: Readonly<Record<string, string>> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	bmp: "image/bmp",
	heic: "image/heic",
	heif: "image/heif",
	mp3: "audio/mpeg",
	wav: "audio/wav",
	ogg: "audio/ogg",
	oga: "audio/ogg",
	opus: "audio/ogg",
	flac: "audio/flac",
	m4a: "audio/mp4",
	aac: "audio/aac",
	mp4: "video/mp4",
	m4v: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	pdf: "application/pdf",
	txt: "text/plain",
	md: "text/markdown",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
	obj: "model/obj",
	stl: "model/stl",
	ply: "model/ply",
	"3mf": "model/3mf",
	fbx: "application/octet-stream",
};

/** Largest multipart request body accepted: one reference file plus form overhead. */
export const MAX_UPLOAD_REQUEST_BYTES = MAX_REFERENCE_BYTES + 256 * 1024;
