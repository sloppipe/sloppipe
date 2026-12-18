import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptureGroup } from "#/server/studio/types";
import { StatusDot } from "../ui";
import { fileUrl } from "./format";
import { StudioIcon } from "./icons";

// Capture gallery: one swipeable strip per group on a phone, a grid on desktop.
// Images load lazily; tapping one opens a full-screen viewer that swipes (or
// uses the arrow keys) through the group.

export function CaptureGallery({ groups }: { groups: CaptureGroup[] }) {
	const [open, setOpen] = useState<{ group: number; index: number } | null>(
		null,
	);
	return (
		<>
			<div className="space-y-3">
				{groups.map((group, groupIndex) => (
					<div key={group.label}>
						<div className="mb-1 flex items-center gap-1.5">
							{group.scenario ? (
								<StatusDot
									ok={group.scenario.ok}
									tip={`Scenario: ${group.scenario.name}`}
								/>
							) : null}
							<h3
								className="min-w-0 truncate font-mono text-[0.72rem] text-muted-foreground"
								title={group.label}
							>
								{group.label}
							</h3>
							<span className="font-mono text-[0.66rem] text-muted-foreground">
								{group.items.length}
							</span>
						</div>
						<div className="-mx-3 flex snap-x snap-mandatory gap-1.5 overflow-x-auto px-3 pb-1 md:mx-0 md:grid md:grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] md:overflow-visible md:px-0">
							{group.items.map((item, index) => (
								<button
									key={item.path}
									type="button"
									className="group relative h-24 min-w-20 shrink-0 snap-start overflow-hidden rounded-sm border bg-muted md:h-auto md:aspect-[4/3] md:min-w-0"
									data-tip={item.name}
									onClick={() => setOpen({ group: groupIndex, index })}
								>
									<img
										src={fileUrl(item.path)}
										alt={item.name}
										loading="lazy"
										decoding="async"
										className="size-full object-contain [image-rendering:pixelated]"
									/>
									{item.gif ? (
										<span className="absolute right-0.5 top-0.5 rounded-sm bg-foreground/80 px-1 font-mono text-[0.58rem] text-background">
											GIF
										</span>
									) : null}
								</button>
							))}
						</div>
					</div>
				))}
			</div>
			{open ? (
				<Viewer
					group={groups[open.group] as CaptureGroup}
					index={open.index}
					onIndex={(index) => setOpen({ group: open.group, index })}
					onClose={() => setOpen(null)}
				/>
			) : null}
		</>
	);
}

function Viewer({
	group,
	index,
	onIndex,
	onClose,
}: {
	group: CaptureGroup;
	index: number;
	onIndex: (index: number) => void;
	onClose: () => void;
}) {
	const count = group.items.length;
	const item = group.items[index];
	const start = useRef<number | null>(null);
	const go = useCallback(
		(delta: number) => onIndex((index + delta + count) % count),
		[index, count, onIndex],
	);
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
			else if (event.key === "ArrowLeft") go(-1);
			else if (event.key === "ArrowRight") go(1);
		};
		window.addEventListener("keydown", onKey);
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			window.removeEventListener("keydown", onKey);
			document.body.style.overflow = overflow;
		};
	}, [go, onClose]);
	if (!item) return null;
	return (
		<div
			className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
			role="dialog"
			aria-modal="true"
			aria-label={item.name}
			onTouchStart={(event) => {
				start.current = event.touches[0]?.clientX ?? null;
			}}
			onTouchEnd={(event) => {
				const from = start.current;
				start.current = null;
				const to = event.changedTouches[0]?.clientX;
				if (from === null || to === undefined) return;
				if (Math.abs(to - from) > 50) go(to < from ? 1 : -1);
			}}
		>
			<div className="flex h-11 shrink-0 items-center gap-2 px-3 font-mono text-[0.72rem]">
				<span className="min-w-0 flex-1 truncate" title={item.path}>
					{group.label} / {item.name}
				</span>
				<span className="text-white/60">
					{index + 1}/{count}
				</span>
				<a
					href={fileUrl(item.path, true)}
					className="inline-flex size-8 items-center justify-center rounded-sm hover:bg-white/10"
					aria-label="Download"
					data-tip="Download"
					data-tip-side="bottom"
				>
					<StudioIcon name="download" size={16} />
				</a>
				<button
					type="button"
					onClick={onClose}
					className="inline-flex size-8 items-center justify-center rounded-sm hover:bg-white/10"
					aria-label="Close"
					data-tip="Close"
					data-tip-side="bottom"
				>
					<StudioIcon name="close" size={16} />
				</button>
			</div>
			<div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-3">
				<button
					type="button"
					tabIndex={-1}
					onClick={onClose}
					className="absolute inset-0 cursor-default"
					aria-label="Close"
				/>
				<img
					key={item.path}
					src={fileUrl(item.path)}
					alt={item.name}
					decoding="async"
					className="pointer-events-none relative max-h-full max-w-full object-contain [image-rendering:pixelated]"
				/>
				{count > 1 ? (
					<>
						<button
							type="button"
							onClick={() => go(-1)}
							className="absolute left-1 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-sm bg-white/10 hover:bg-white/20 md:inline-flex"
							aria-label="Previous"
						>
							<StudioIcon name="left" size={18} />
						</button>
						<button
							type="button"
							onClick={() => go(1)}
							className="absolute right-1 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-sm bg-white/10 hover:bg-white/20 md:inline-flex"
							aria-label="Next"
						>
							<StudioIcon name="right" size={18} />
						</button>
					</>
				) : null}
			</div>
		</div>
	);
}
