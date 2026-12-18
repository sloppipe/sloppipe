import "@formless63/viewer-core/styles.css";
import {
	AudioViewer,
	ImageViewer,
	TextViewer,
	VideoViewer,
} from "@formless63/viewer-media";
import { PdfViewer } from "@formless63/viewer-pdf";
import { lazy, type ReactNode, Suspense, useSyncExternalStore } from "react";
import { PixelIcon } from "#/components/pixel-icons";
import {
	extensionOf,
	fileName,
	fileUrl,
	mediaKind,
	showsAsImage,
} from "./media";

// The right viewer for one reference file, through the installed
// @formless63/viewer-* packages: image (pan/zoom), audio and video players,
// PDF (browser viewer, pdf.js on phones), 3D models (GLB/glTF through
// model-viewer, STL/OBJ/PLY/3MF through the mesh viewer) and text. Viewers
// run in the browser only.

const GltfViewer = lazy(() =>
	import("@formless63/viewer-model").then((m) => ({ default: m.GltfViewer })),
);
const MeshViewer = lazy(() =>
	import("@formless63/viewer-model").then((m) => ({ default: m.MeshViewer })),
);

const subscribe = () => () => {};
function useClient() {
	return useSyncExternalStore(
		subscribe,
		() => true,
		() => false,
	);
}

export function ReferenceViewer({
	file,
	mediaType,
	name,
	className,
}: {
	file: string;
	mediaType?: string | null | undefined;
	name?: string | undefined;
	className?: string | undefined;
}) {
	const client = useClient();
	const label = name ?? fileName(file);
	const kind = mediaKind(mediaType, file);
	const source = fileUrl(file);
	const common = {
		source,
		name: label,
		contentType: mediaType ?? undefined,
	};
	let body: ReactNode;
	if (!client) body = <Placeholder />;
	else if (kind === "image" && !showsAsImage(mediaType, file))
		body = (
			<Fallback
				file={file}
				note="This browser cannot draw HEIC photos. Download it to view."
			/>
		);
	else if (kind === "image")
		body = <ImageViewer {...common} className="h-full" />;
	else if (kind === "audio") body = <AudioViewer {...common} />;
	else if (kind === "video") body = <VideoViewer {...common} />;
	else if (kind === "pdf") body = <PdfViewer {...common} className="h-full" />;
	else if (kind === "text") body = <TextViewer {...common} />;
	else if (kind === "model") {
		const ext = extensionOf(file);
		body = (
			<Suspense fallback={<Placeholder />}>
				{ext === "glb" || ext === "gltf" ? (
					<GltfViewer {...common} className="h-full" />
				) : ext === "fbx" ? (
					<Fallback file={file} note="FBX has no in-browser viewer." />
				) : (
					<MeshViewer {...common} className="h-full" />
				)}
			</Suspense>
		);
	} else body = <Fallback file={file} note="No viewer for this file type." />;
	// The viewers fill their box, so every kind needs one with a height.
	const height =
		kind === "audio"
			? "3.5rem"
			: kind === "text"
				? undefined
				: kind === "other"
					? undefined
					: kind === "video"
						? "min(60dvh, 30rem)"
						: "min(56dvh, 40rem)";
	return (
		<div
			className={className}
			style={height ? { height } : undefined}
			data-kind={kind}
		>
			{body}
		</div>
	);
}

function Placeholder() {
	return (
		<div className="flex h-full min-h-24 items-center justify-center text-muted-foreground">
			<PixelIcon name="file" size={24} />
		</div>
	);
}

function Fallback({ file, note }: { file: string; note: string }) {
	return (
		<div className="flex h-full min-h-24 flex-col items-center justify-center gap-2 p-4 text-center text-[0.8rem] text-muted-foreground">
			<PixelIcon name="file" size={28} />
			<p>{note}</p>
			<a
				href={fileUrl(file, true)}
				className="inline-flex h-7 items-center rounded-sm border bg-card px-2 text-foreground hover:bg-muted"
			>
				Download {fileName(file)}
			</a>
		</div>
	);
}
