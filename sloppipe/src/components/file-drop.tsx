import { type DragEvent, useRef, useState } from "react";
import {
	formatBytes,
	MAX_UPLOAD_BYTES,
	UPLOAD_ACCEPT,
	type UploadedFile,
	type UploadTarget,
	uploadFile,
} from "#/lib/upload-client";
import { cn } from "#/lib/utils";
import { PixelIcon } from "./pixel-icons";

// Drop zone plus Camera and Files buttons (the phone's camera and picker),
// one progress row per file. Stores the bytes via /api/upload; the caller
// records each returned file in the idea or board with an owner action.
//   <FileDrop target={{ kind: "idea", id }} onUploaded={(file) => setFiles((f) => [...f, file.file])} />

type Row = {
	key: number;
	name: string;
	bytes: number;
	progress: number;
	state: "uploading" | "done" | "error";
	error?: string;
	abort?: AbortController;
};

export function FileDrop({
	target,
	onUploaded,
	multiple = true,
	disabled,
	label = "Drop files here",
}: {
	target: UploadTarget;
	onUploaded: (file: UploadedFile) => void;
	multiple?: boolean;
	disabled?: boolean;
	label?: string;
}) {
	const [rows, setRows] = useState<Row[]>([]);
	const [over, setOver] = useState(false);
	const counter = useRef(0);
	const files = useRef<HTMLInputElement>(null);
	const camera = useRef<HTMLInputElement>(null);

	const update = (key: number, patch: Partial<Row>) =>
		setRows((all) =>
			all.map((row) => (row.key === key ? { ...row, ...patch } : row)),
		);

	const start = async (list: FileList | File[]) => {
		for (const file of Array.from(list)) {
			counter.current += 1;
			const key = counter.current;
			if (file.size > MAX_UPLOAD_BYTES) {
				setRows((all) => [
					...all,
					{
						key,
						name: file.name,
						bytes: file.size,
						progress: 0,
						state: "error",
						error: `Over ${formatBytes(MAX_UPLOAD_BYTES)}`,
					},
				]);
				continue;
			}
			const abort = new AbortController();
			setRows((all) => [
				...all,
				{
					key,
					name: file.name,
					bytes: file.size,
					progress: 0,
					state: "uploading",
					abort,
				},
			]);
			try {
				const stored = await uploadFile(target, file, {
					signal: abort.signal,
					onProgress: (progress) => update(key, { progress }),
				});
				update(key, { state: "done", progress: 1, name: stored.name });
				onUploaded(stored);
			} catch (error) {
				update(key, {
					state: "error",
					error: error instanceof Error ? error.message : "Upload failed",
				});
			}
		}
	};

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		setOver(false);
		if (!disabled && event.dataTransfer.files.length)
			void start(event.dataTransfer.files);
	};

	return (
		<div className="flex flex-col gap-1.5">
			<section
				aria-label={label}
				onDragOver={(event) => {
					event.preventDefault();
					setOver(true);
				}}
				onDragLeave={() => setOver(false)}
				onDrop={onDrop}
				className={cn(
					"scanlines flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2.5",
					over && "border-primary bg-accent",
				)}
			>
				<PixelIcon name="upload" size={18} className="text-muted-foreground" />
				<span className="hidden text-[0.78rem] text-muted-foreground sm:inline">
					{label}
				</span>
				<div className="ml-auto flex gap-1.5">
					<button
						type="button"
						disabled={disabled}
						data-tip="Take a photo or video"
						onClick={() => camera.current?.click()}
						className="inline-flex h-8 items-center gap-1.5 rounded-sm border bg-card px-2.5 text-[0.8rem] hover:bg-muted"
					>
						<PixelIcon name="camera" size={14} />
						Camera
					</button>
					<button
						type="button"
						disabled={disabled}
						data-tip={`Images, audio, video, PDF, text, 3D models; up to ${formatBytes(MAX_UPLOAD_BYTES)} each`}
						onClick={() => files.current?.click()}
						className="inline-flex h-8 items-center gap-1.5 rounded-sm border bg-card px-2.5 text-[0.8rem] hover:bg-muted"
					>
						<PixelIcon name="file" size={14} />
						Files
					</button>
				</div>
				<input
					ref={camera}
					type="file"
					accept="image/*,video/*"
					capture="environment"
					hidden
					onChange={(event) => {
						if (event.target.files) void start(event.target.files);
						event.target.value = "";
					}}
				/>
				<input
					ref={files}
					type="file"
					accept={UPLOAD_ACCEPT}
					multiple={multiple}
					hidden
					onChange={(event) => {
						if (event.target.files) void start(event.target.files);
						event.target.value = "";
					}}
				/>
			</section>
			{rows.length ? (
				<ul className="flex flex-col gap-1">
					{rows.map((row) => (
						<li
							key={row.key}
							className="flex items-center gap-2 text-[0.75rem]"
						>
							<span className="min-w-0 flex-1 truncate">{row.name}</span>
							<span className="shrink-0 font-mono text-muted-foreground">
								{formatBytes(row.bytes)}
							</span>
							{row.state === "uploading" ? (
								<>
									<progress
										value={row.progress}
										max={1}
										className="h-1.5 w-20 accent-[var(--primary)]"
									/>
									<button
										type="button"
										aria-label={`Cancel ${row.name}`}
										className="text-muted-foreground hover:text-foreground"
										onClick={() => row.abort?.abort()}
									>
										<PixelIcon name="cross" size={12} />
									</button>
								</>
							) : row.state === "done" ? (
								<PixelIcon
									name="check"
									size={12}
									className="text-ok"
									label="Uploaded"
								/>
							) : (
								<span className="shrink-0 text-bad">{row.error}</span>
							)}
						</li>
					))}
				</ul>
			) : null}
		</div>
	);
}
