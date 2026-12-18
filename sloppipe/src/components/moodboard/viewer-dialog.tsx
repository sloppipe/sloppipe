import { Id } from "#/components/ui";
import { fileName, fileUrl } from "./media";
import { Modal } from "./modal";
import { ReferenceViewer } from "./reference-viewer";

// One file in a full viewer (lightbox).

export function ViewerDialog({
	file,
	mediaType,
	onClose,
}: {
	file: string | null;
	mediaType?: string | undefined;
	onClose: () => void;
}) {
	return (
		<Modal
			open={file !== null}
			onClose={onClose}
			title={file ? fileName(file) : ""}
			actions={
				file ? (
					<a
						href={fileUrl(file, true)}
						className="inline-flex h-7 items-center rounded-sm border bg-card px-2 text-[0.78rem] hover:bg-muted"
					>
						Download
					</a>
				) : null
			}
		>
			{file ? (
				<div className="flex flex-col gap-2 p-3">
					<ReferenceViewer file={file} mediaType={mediaType} />
					<Id value={file} />
				</div>
			) : null}
		</Modal>
	);
}
