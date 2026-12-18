import { useState } from "react";
import { PixelIcon, type PixelIconName } from "#/components/pixel-icons";
import { Tag } from "#/components/segmented";
import type { BoardRef } from "./board-types";
import { fileUrl, KIND_LABEL, type MediaKind } from "./media";
import { RefOnly } from "./ref-only";

// The board: a responsive grid of reference tiles. Images show as thumbnails,
// everything else as a labelled tile. On a wide screen tiles drag to reorder
// (the detail view has Earlier / Later buttons for a phone).

function host(url: string | undefined): string {
	try {
		return new URL(url ?? "").hostname.replace(/^www\./, "");
	} catch {
		return url ?? "";
	}
}

const KIND_ICON: Record<MediaKind | "link", PixelIconName> = {
	image: "file",
	audio: "file",
	video: "file",
	pdf: "page",
	model: "cart",
	text: "note",
	other: "file",
	link: "board",
};

export function BoardGrid({
	refs,
	onOpen,
	onMove,
	canEdit,
}: {
	refs: BoardRef[];
	onOpen: (id: string) => void;
	onMove: (id: string, to: number) => void;
	canEdit: boolean;
}) {
	const [dragging, setDragging] = useState<string | null>(null);
	const [over, setOver] = useState<string | null>(null);
	return (
		<ul
			className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4"
			data-testid="board"
		>
			{refs.map((ref, index) => (
				<li
					key={ref.id}
					data-ref={ref.id}
					draggable={canEdit}
					onDragStart={(event) => {
						setDragging(ref.id);
						event.dataTransfer.effectAllowed = "move";
						event.dataTransfer.setData("text/plain", ref.id);
					}}
					onDragOver={(event) => {
						if (!dragging || dragging === ref.id) return;
						event.preventDefault();
						setOver(ref.id);
					}}
					onDragLeave={() => setOver((id) => (id === ref.id ? null : id))}
					onDrop={(event) => {
						event.preventDefault();
						if (dragging && dragging !== ref.id) onMove(dragging, index);
						setDragging(null);
						setOver(null);
					}}
					onDragEnd={() => {
						setDragging(null);
						setOver(null);
					}}
					className={`group flex min-w-0 flex-col overflow-hidden rounded-md border bg-card ${over === ref.id ? "border-primary ring-1 ring-primary" : ""} ${dragging === ref.id ? "opacity-40" : ""}`}
				>
					<button
						type="button"
						onClick={() => onOpen(ref.id)}
						aria-label={`Open ${ref.title}`}
						className="relative block aspect-[4/3] w-full overflow-hidden bg-muted"
					>
						{ref.thumb ? (
							<img
								src={fileUrl(ref.thumb)}
								alt=""
								loading="lazy"
								decoding="async"
								draggable={false}
								className="size-full object-cover"
							/>
						) : (
							<span className="scanlines flex size-full flex-col items-center justify-center gap-1 text-muted-foreground">
								<PixelIcon name={KIND_ICON[ref.media]} size={28} />
								<span className="max-w-full truncate px-2 font-mono text-[0.66rem] uppercase">
									{ref.media === "link" ? host(ref.url) : KIND_LABEL[ref.media]}
								</span>
							</span>
						)}
						{ref.missing ? (
							<span className="absolute right-1 top-1 rounded-sm bg-bad px-1 font-mono text-[0.58rem] text-white">
								missing
							</span>
						) : null}
					</button>
					<div className="flex min-w-0 flex-1 flex-col gap-0.5 px-2 py-1.5">
						<span className="truncate text-[0.82rem] font-medium">
							{ref.title}
						</span>
						{ref.take ? (
							<span className="line-clamp-2 text-[0.72rem] leading-snug">
								{ref.take}
							</span>
						) : null}
						<span
							className="truncate text-[0.68rem] text-muted-foreground"
							title={ref.source}
						>
							{ref.source}
						</span>
						<span className="mt-0.5 flex flex-wrap items-center gap-1">
							<RefOnly />
							{ref.tags?.slice(0, 2).map((tag) => (
								<Tag key={tag}>{tag}</Tag>
							))}
						</span>
					</div>
				</li>
			))}
		</ul>
	);
}
