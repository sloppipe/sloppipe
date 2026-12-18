import {
	type ReactNode,
	useEffect,
	useState,
	useSyncExternalStore,
} from "react";
import {
	type ColorPreference,
	preferenceSnapshot,
	serverPreferenceSnapshot,
	setPreference,
	subscribePreference,
} from "#/lib/color-mode";
import { cn } from "#/lib/utils";
import { PixelIcon, type PixelIconName } from "./pixel-icons";

// Console colours per kit (background, foreground). Referenced, not copied:
// a nod to each machine's case or brand colour, nothing more.
const KIT_COLORS: Record<string, [string, string]> = {
	genesis: ["#17171a", "#ff4b4b"],
	gameboy: ["#9bbc0f", "#0f380f"],
	gba: ["#4b3f9e", "#f2efff"],
	nes: ["#c9c6c0", "#b3121e"],
	snes: ["#b9b3da", "#3d2a7d"],
	sms: ["#1f2a44", "#e8eefc"],
	atari2600: ["#6b3e1c", "#f6a33a"],
	ps1: ["#cfcdc6", "#2d2b6b"],
	tic80: ["#1a1c2c", "#ffcd75"],
	phaser: ["#7c2d8e", "#fbe9ff"],
	playcanvas: ["#e05a1b", "#fff4ec"],
	godot: ["#478cbf", "#ffffff"],
	renpy: ["#ff8fb0", "#3b0d1d"],
};

export function kitColors(kit: string | null | undefined): [string, string] {
	return (kit && KIT_COLORS[kit]) || ["#5b6272", "#f1f1f1"];
}

export function kitStyle(kit: string | null | undefined): React.CSSProperties {
	const [bg, fg] = kitColors(kit);
	return { "--kit-bg": bg, "--kit-fg": fg } as React.CSSProperties;
}

export function KitBadge({ kit, tip }: { kit: string | null; tip?: string }) {
	return (
		<span className="kit-badge" style={kitStyle(kit)} data-tip={tip}>
			{kit ?? "no kit"}
		</span>
	);
}

export function Tip({
	tip,
	children,
	side,
	className,
}: {
	tip: string;
	children: ReactNode;
	side?: "top" | "bottom" | "left";
	className?: string;
}) {
	return (
		<span
			className={cn("inline-flex", className)}
			data-tip={tip}
			data-tip-side={side}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: tooltip must be reachable by keyboard
			tabIndex={0}
			title={tip}
		>
			{children}
		</span>
	);
}

export function CopyButton({
	value,
	label = "Copy",
}: {
	value: string;
	label?: string;
}) {
	const [done, setDone] = useState(false);
	useEffect(() => {
		if (!done) return;
		const timer = setTimeout(() => setDone(false), 1200);
		return () => clearTimeout(timer);
	}, [done]);
	return (
		<button
			type="button"
			className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
			aria-label={`${label}: ${value}`}
			data-tip={done ? "Copied" : label}
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(value);
				} catch {
					const area = document.createElement("textarea");
					area.value = value;
					document.body.append(area);
					area.select();
					document.execCommand("copy");
					area.remove();
				}
				setDone(true);
			}}
		>
			<PixelIcon name={done ? "check" : "copy"} size={12} />
		</button>
	);
}

/** An id or path in mono with a copy button. */
export function Id({ value, short }: { value: string; short?: number }) {
	return (
		<span
			className={`inline-flex items-center gap-0.5 ${short ? "shrink-0" : "min-w-0 max-w-full"}`}
		>
			<code
				className={`font-mono text-[0.72rem] text-muted-foreground ${short ? "shrink-0" : "min-w-0 truncate"}`}
				title={value}
			>
				{short ? value.slice(0, short) : value}
			</code>
			<CopyButton value={value} />
		</span>
	);
}

export function StatusDot({ ok, tip }: { ok: boolean | null; tip: string }) {
	return (
		<Tip tip={tip}>
			<PixelIcon
				name={ok === null ? "auto" : ok ? "check" : "cross"}
				size={12}
				className={
					ok === null ? "text-muted-foreground" : ok ? "text-ok" : "text-bad"
				}
			/>
		</Tip>
	);
}

export function PageHeader({
	icon,
	title,
	tip,
	children,
}: {
	icon: PixelIconName;
	title: string;
	tip?: string;
	children?: ReactNode;
}) {
	return (
		<header className="mb-3 flex min-h-8 items-center gap-2">
			<PixelIcon name={icon} size={18} className="text-primary" />
			<h1 className="text-[1.05rem] font-semibold tracking-tight">{title}</h1>
			{tip ? (
				<Tip tip={tip} side="bottom">
					<span className="font-mono text-[0.7rem] text-muted-foreground">
						?
					</span>
				</Tip>
			) : null}
			<div className="ml-auto flex items-center gap-2">{children}</div>
		</header>
	);
}

/** Honest empty state: what would be here and where it comes from. */
export function Empty({
	icon,
	title,
	detail,
	children,
}: {
	icon: PixelIconName;
	title: string;
	detail?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div className="scanlines flex flex-col items-center gap-2 rounded-md border border-dashed px-4 py-8 text-center">
			<PixelIcon name={icon} size={36} className="text-muted-foreground" />
			<p className="font-medium">{title}</p>
			{detail ? (
				<div className="max-w-sm text-[0.78rem] text-muted-foreground">
					{detail}
				</div>
			) : null}
			{children}
		</div>
	);
}

export function Section({
	title,
	tip,
	children,
	aside,
}: {
	title: string;
	tip?: string;
	children: ReactNode;
	aside?: ReactNode;
}) {
	return (
		<section className="mb-4 rounded-md border bg-card">
			<div className="flex items-center gap-2 border-b px-3 py-1.5">
				<h2 className="text-[0.78rem] font-semibold uppercase tracking-wider text-muted-foreground">
					{title}
				</h2>
				{tip ? (
					<Tip tip={tip}>
						<span className="font-mono text-[0.7rem] text-muted-foreground">
							?
						</span>
					</Tip>
				) : null}
				<div className="ml-auto flex items-center gap-2">{aside}</div>
			</div>
			<div className="px-3 py-2">{children}</div>
		</section>
	);
}

export function Button({
	children,
	onClick,
	disabled,
	variant = "default",
	tip,
	type = "button",
}: {
	children: ReactNode;
	onClick?: () => void;
	disabled?: boolean;
	variant?: "default" | "primary" | "ghost" | "danger";
	tip?: string;
	type?: "button" | "submit";
}) {
	return (
		<button
			type={type}
			onClick={onClick}
			disabled={disabled}
			data-tip={tip}
			className={cn(
				"inline-flex h-7 items-center gap-1.5 rounded-sm px-2.5 text-[0.8rem] font-medium",
				variant === "primary" && "chunky bg-primary text-primary-foreground",
				variant === "default" && "border bg-card hover:bg-muted",
				variant === "ghost" && "hover:bg-muted",
				variant === "danger" && "border text-bad hover:bg-muted",
			)}
		>
			{children}
		</button>
	);
}

const subscribeHydration = () => () => {};

export function ThemeToggle() {
	const hydrated = useSyncExternalStore(
		subscribeHydration,
		() => true,
		() => false,
	);
	const preference = useSyncExternalStore(
		subscribePreference,
		preferenceSnapshot,
		serverPreferenceSnapshot,
	);
	const order: ColorPreference[] = ["system", "light", "dark"];
	const next = order[
		(order.indexOf(preference) + 1) % order.length
	] as ColorPreference;
	const icon: PixelIconName =
		preference === "light" ? "sun" : preference === "dark" ? "moon" : "auto";
	return (
		<button
			type="button"
			disabled={!hydrated}
			className="inline-flex size-8 items-center justify-center rounded-sm hover:bg-muted"
			aria-label={`Theme: ${preference}. Switch to ${next}`}
			data-tip={`Theme on this device: ${preference}`}
			data-tip-side="left"
			onClick={() => setPreference(next)}
		>
			<PixelIcon name={icon} size={18} />
		</button>
	);
}

export function relativeTime(iso: string | null | undefined): string {
	if (!iso) return "never";
	const then = Date.parse(iso);
	if (Number.isNaN(then)) return iso;
	const seconds = Math.round((Date.now() - then) / 1000);
	if (seconds < 60) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 48) return `${hours}h ago`;
	return `${Math.round(hours / 24)}d ago`;
}
