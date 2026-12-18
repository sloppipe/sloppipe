import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../ui";
import { StudioIcon } from "./icons";

// The sandboxed frame. `allow-same-origin` is deliberately absent: the build
// gets an opaque origin, so it cannot read the app's cookies, storage or pages.
// The served files carry the same sandbox and a CSP that confines the build to
// its own folder (src/server/studio/play.ts). With login on the URL carries a
// signed play token for this one build (src/server/access/play-token.ts).
//
// Sizing. Phone width: the frame fills what is visible between the sticky
// header (2.75rem) and the fixed bottom nav (3.25rem + safe-area inset), in
// dynamic viewport units, so the game's own on-screen controls are never under
// the nav. Desktop: 16:9, capped to the window. Fullscreen: the browser's
// Fullscreen API where there is one, and in every case a fixed overlay above
// the app chrome (iPhone Safari has no element fullscreen) with an Exit button.
const FIT =
	"h-[calc(100dvh-2.75rem-3.25rem-env(safe-area-inset-bottom)-0.75rem)] scroll-mt-12 md:h-auto md:aspect-video md:max-h-[calc(100dvh-4rem)] md:scroll-mt-4 rounded-sm border";
const FULL =
	"fixed inset-0 z-50 h-dvh w-screen pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]";

export function PlayFrame({ url, title }: { url: string; title: string }) {
	const [running, setRunning] = useState(false);
	const [full, setFull] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const native = useRef(false);

	const leave = useCallback(() => {
		setFull(false);
		if (native.current && document.fullscreenElement)
			void document.exitFullscreen().catch(() => {});
		native.current = false;
	}, []);

	const enter = () => {
		setFull(true);
		const el = box.current;
		if (el?.requestFullscreen) {
			native.current = true;
			el.requestFullscreen().catch(() => {
				native.current = false; // the overlay alone still hides the chrome
			});
		}
	};

	useEffect(() => {
		// Phone only: there the frame is sized to the visible area, so bring it
		// into view. On wider screens the controls above it stay visible.
		if (running && window.matchMedia("(max-width: 767px)").matches)
			box.current?.scrollIntoView({ block: "start" });
	}, [running]);

	useEffect(() => {
		if (!full) return;
		const onChange = () => {
			if (native.current && !document.fullscreenElement) {
				native.current = false;
				setFull(false);
			}
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") leave();
		};
		const root = document.documentElement;
		const overflow = root.style.overflow;
		root.style.overflow = "hidden";
		document.addEventListener("fullscreenchange", onChange);
		window.addEventListener("keydown", onKey);
		return () => {
			root.style.overflow = overflow;
			document.removeEventListener("fullscreenchange", onChange);
			window.removeEventListener("keydown", onKey);
		};
	}, [full, leave]);

	return (
		<div>
			<div className="flex flex-wrap items-center gap-2">
				{running ? (
					<Button
						onClick={() => {
							leave();
							setRunning(false);
						}}
					>
						Stop
					</Button>
				) : (
					<Button variant="primary" onClick={() => setRunning(true)}>
						<StudioIcon name="play" size={12} />
						Play
					</Button>
				)}
				<Button onClick={enter} disabled={!running || full}>
					Fullscreen
				</Button>
				<a
					href={url}
					target="_blank"
					rel="noreferrer"
					className="inline-flex h-7 items-center gap-1.5 rounded-sm border bg-card px-2.5 text-[0.8rem] font-medium hover:bg-muted"
					title="Open in its own tab (same sandbox)"
				>
					<StudioIcon name="external" size={12} />
					Open
				</a>
			</div>
			{running ? (
				<div
					ref={box}
					className={`${full ? FULL : `mt-2 w-full ${FIT}`} overflow-hidden bg-black`}
				>
					<iframe
						title={title}
						src={url}
						sandbox="allow-scripts allow-pointer-lock"
						allow="fullscreen; gamepad; autoplay"
						allowFullScreen
						referrerPolicy="no-referrer"
						className="size-full border-0"
					/>
					{full ? (
						<div className="absolute top-[max(0.25rem,env(safe-area-inset-top))] left-1/2 z-10 -translate-x-1/2">
							<button
								type="button"
								onClick={leave}
								data-tip="Exit fullscreen"
								data-tip-side="bottom"
								className="inline-flex h-6 items-center rounded-sm border border-white/25 bg-black/45 px-2 text-[0.68rem] font-medium text-white/90 backdrop-blur hover:bg-black/75"
							>
								Exit
							</button>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}
