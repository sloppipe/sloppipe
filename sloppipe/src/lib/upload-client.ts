// Browser side of POST /api/upload: XHR (fetch cannot report upload
// progress). The browser sends Origin on the POST, which the access gate
// requires to be an exact allowed origin.

export type UploadTarget =
	| { kind: "idea"; id: string }
	| { kind: "moodboard"; slug: string }
	| { kind: "feedback"; slug: string; id: string };

export interface UploadedFile {
	file: string;
	name: string;
	sha256: string;
	bytes: number;
	media_type: string;
}

export class UploadFailed extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "UploadFailed";
	}
}

export function uploadFile(
	target: UploadTarget,
	file: File,
	options: {
		onProgress?: (fraction: number) => void;
		signal?: AbortSignal;
	} = {},
): Promise<UploadedFile> {
	return new Promise((resolve, reject) => {
		const form = new FormData();
		form.set("target", target.kind);
		form.set(
			"id",
			target.kind === "idea"
				? target.id
				: target.kind === "feedback"
					? `${target.slug}/${target.id}`
					: target.slug,
		);
		form.set("file", file, file.name);
		const xhr = new XMLHttpRequest();
		xhr.open("POST", "/api/upload");
		xhr.responseType = "json";
		xhr.upload.onprogress = (event) => {
			if (event.lengthComputable)
				options.onProgress?.(event.loaded / event.total);
		};
		xhr.onload = () => {
			const body = xhr.response as {
				ok?: boolean;
				upload?: UploadedFile;
				error?: string;
			} | null;
			if (xhr.status === 201 && body?.ok && body.upload) {
				options.onProgress?.(1);
				resolve(body.upload);
			} else
				reject(
					new UploadFailed(
						xhr.status,
						body?.error ??
							(xhr.status === 403
								? "Refused by the access gate"
								: `Upload failed (${xhr.status})`),
					),
				);
		};
		xhr.onerror = () => reject(new UploadFailed(0, "Network error"));
		xhr.onabort = () => reject(new UploadFailed(0, "Cancelled"));
		options.signal?.addEventListener("abort", () => xhr.abort(), {
			once: true,
		});
		xhr.send(form);
	});
}

/** Max upload size (mirrors MAX_REFERENCE_BYTES; the server enforces it). */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** What the file picker offers (the server checks the real list). */
export const UPLOAD_ACCEPT =
	"image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/heic,image/heif,audio/*,video/mp4,video/webm,video/quicktime,application/pdf,text/plain,text/markdown,.md,.txt,.glb,.gltf,.obj,.stl,.ply,.3mf,.fbx,.heic,.heif,.m4a,.flac,.opus";

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
	return `${(bytes / 1024 / 1024).toFixed(1)} MiB`;
}
