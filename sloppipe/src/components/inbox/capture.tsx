import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { inputClass, TextInput } from "#/components/form";
import { PixelIcon } from "#/components/pixel-icons";
import { TagInput } from "#/components/segmented";
import { toastError, toastOk } from "#/components/toast";
import { Button } from "#/components/ui";
import { createIdea, updateIdea } from "#/functions/inbox";
import {
	formatBytes,
	MAX_UPLOAD_BYTES,
	UPLOAD_ACCEPT,
	uploadFile,
} from "#/lib/upload-client";
import { cn } from "#/lib/utils";
import { captureIdea, parseLinks } from "./capture-flow";

// Quick capture at the top of the Inbox: one text field is enough (Save is
// the second tap); title, links, tags and files unfold on demand. Files are
// staged in the browser and uploaded to the new idea right after it is
// created (FileDrop needs an idea id, which only exists after creation).

const keys = new WeakMap<File, number>();
let nextKey = 0;
function keyOf(file: File): number {
	let key = keys.get(file);
	if (key === undefined) {
		nextKey += 1;
		key = nextKey;
		keys.set(file, key);
	}
	return key;
}

function Thumb({ file }: { file: File }) {
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		if (!file.type.startsWith("image/")) return;
		const made = URL.createObjectURL(file);
		setUrl(made);
		return () => URL.revokeObjectURL(made);
	}, [file]);
	return url ? (
		<img src={url} alt="" className="size-8 shrink-0 rounded-sm object-cover" />
	) : (
		<span className="inline-flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted text-muted-foreground">
			<PixelIcon name="file" size={14} />
		</span>
	);
}

export function Capture() {
	const router = useRouter();
	const navigate = useNavigate();
	const [text, setText] = useState("");
	const [title, setTitle] = useState("");
	const [tags, setTags] = useState<string[]>([]);
	const [linksRaw, setLinksRaw] = useState("");
	const [files, setFiles] = useState<File[]>([]);
	const [open, setOpen] = useState(false);
	const [busy, setBusy] = useState(false);
	const [over, setOver] = useState(false);
	const picker = useRef<HTMLInputElement>(null);
	const camera = useRef<HTMLInputElement>(null);

	const stage = (list: FileList | File[]) => {
		const next: File[] = [];
		for (const file of Array.from(list)) {
			if (file.size > MAX_UPLOAD_BYTES)
				toastError(
					`${file.name} is over ${formatBytes(MAX_UPLOAD_BYTES)} and was not added`,
				);
			else next.push(file);
		}
		if (next.length) {
			setFiles((all) => [...all, ...next]);
			setOpen(true);
		}
	};

	const save = async () => {
		if (busy) return;
		const { links, invalid } = parseLinks(linksRaw);
		if (invalid.length) {
			setOpen(true);
			toastError(`Not a web link: ${invalid[0]}`);
			return;
		}
		setBusy(true);
		try {
			const result = await captureIdea(
				{
					create: async (input) => {
						const outcome = await createIdea({ data: input });
						return outcome.ok
							? { ok: true, id: outcome.id }
							: { ok: false, error: outcome.error };
					},
					upload: (id, file) => uploadFile({ kind: "idea", id }, file),
					attach: async (id, attached) => {
						const outcome = await updateIdea({
							data: {
								id,
								capture: true,
								patch: attached.length ? { attachments: attached } : {},
							},
						});
						return outcome.ok
							? { ok: true }
							: { ok: false, error: outcome.error };
					},
				},
				{ text, title, tags, links, files },
			);
			if (!result.ok) {
				toastError(result.error);
				return;
			}
			setText("");
			setTitle("");
			setTags([]);
			setLinksRaw("");
			setFiles([]);
			setOpen(false);
			await router.invalidate();
			if (result.failed.length || result.attachError) {
				for (const failure of result.failed)
					toastError(`${failure.name}: ${failure.error}`);
				if (result.attachError) toastError(result.attachError);
				toastError("Idea saved; open it to add the missing files");
				await navigate({ to: "/inbox/$id", params: { id: result.id } });
			} else
				toastOk(
					result.attached.length
						? `Idea saved with ${result.attached.length} file${result.attached.length === 1 ? "" : "s"}`
						: "Idea saved",
				);
		} finally {
			setBusy(false);
		}
	};

	return (
		<section
			aria-label="Capture an idea"
			onDragOver={(event) => {
				event.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={(event) => {
				event.preventDefault();
				setOver(false);
				if (event.dataTransfer.files.length) stage(event.dataTransfer.files);
			}}
			className={cn(
				"mb-3 rounded-md border bg-card",
				over && "border-primary bg-accent",
			)}
		>
			<textarea
				aria-label="Idea"
				value={text}
				rows={open || text ? 3 : 2}
				placeholder="Capture an idea"
				onChange={(event) => setText(event.target.value)}
				onFocus={() => setOpen(true)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
						event.preventDefault();
						void save();
					}
				}}
				className="block w-full resize-none rounded-t-md bg-transparent px-3 py-2 text-[0.9rem] outline-none"
			/>
			{open ? (
				<div className="flex flex-col gap-1.5 border-t px-3 py-2">
					<TextInput
						aria-label="Title"
						placeholder="Title (optional)"
						value={title}
						maxLength={200}
						onChange={(event) => setTitle(event.target.value)}
					/>
					<input
						aria-label="Links"
						placeholder="Links (optional)"
						value={linksRaw}
						inputMode="url"
						onChange={(event) => setLinksRaw(event.target.value)}
						className={inputClass}
					/>
					<TagInput value={tags} onChange={setTags} placeholder="Tags" />
				</div>
			) : null}
			{files.length ? (
				<ul className="flex flex-wrap gap-1.5 border-t px-3 py-2">
					{files.map((file) => (
						<li
							key={keyOf(file)}
							className="flex max-w-full items-center gap-1.5 rounded-sm border bg-background py-0.5 pl-0.5 pr-1.5 text-[0.75rem]"
						>
							<Thumb file={file} />
							<span className="min-w-0 max-w-40 truncate">{file.name}</span>
							<span className="font-mono text-muted-foreground">
								{formatBytes(file.size)}
							</span>
							<button
								type="button"
								aria-label={`Remove ${file.name}`}
								className="text-muted-foreground hover:text-foreground"
								onClick={() => setFiles((all) => all.filter((f) => f !== file))}
							>
								<PixelIcon name="cross" size={12} />
							</button>
						</li>
					))}
				</ul>
			) : null}
			<div className="flex items-center gap-1.5 border-t px-2 py-1.5">
				<button
					type="button"
					data-tip="Take a photo or video"
					aria-label="Camera"
					onClick={() => camera.current?.click()}
					className="inline-flex h-8 items-center gap-1.5 rounded-sm px-2 text-[0.8rem] text-muted-foreground hover:bg-muted hover:text-foreground"
				>
					<PixelIcon name="camera" size={14} />
					<span className="hidden sm:inline">Camera</span>
				</button>
				<button
					type="button"
					data-tip="Images, audio, video, PDF, text, 3D models"
					aria-label="Attach files"
					onClick={() => picker.current?.click()}
					className="inline-flex h-8 items-center gap-1.5 rounded-sm px-2 text-[0.8rem] text-muted-foreground hover:bg-muted hover:text-foreground"
				>
					<PixelIcon name="upload" size={14} />
					<span className="hidden sm:inline">Files</span>
				</button>
				<input
					ref={camera}
					type="file"
					accept="image/*,video/*"
					capture="environment"
					hidden
					onChange={(event) => {
						if (event.target.files) stage(event.target.files);
						event.target.value = "";
					}}
				/>
				<input
					ref={picker}
					type="file"
					accept={UPLOAD_ACCEPT}
					multiple
					hidden
					data-testid="capture-files"
					onChange={(event) => {
						if (event.target.files) stage(event.target.files);
						event.target.value = "";
					}}
				/>
				<div className="ml-auto flex items-center gap-1.5">
					<Button
						variant="primary"
						onClick={() => void save()}
						disabled={busy || (!text.trim() && !title.trim() && !files.length)}
					>
						{busy ? "Saving" : "Save"}
					</Button>
				</div>
			</div>
		</section>
	);
}
