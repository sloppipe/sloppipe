import { Link } from "@tanstack/react-router";
import { PixelIcon, type PixelIconName } from "./pixel-icons";

// Per-game sub-navigation: Overview · Pages · Mood board · Goals · Feedback ·
// Proposals · Notes · Settings. Scrolls sideways on a phone. Counts show as small badges.
//   <GameNav slug={slug} counts={{ pages: 7, proposals: 1 }} />

export const MODE_TIP: Record<string, string> = {
	open: "Open: agents may edit any unlocked page",
	guided: "Guided: agents propose, you accept or reject",
	strict: "Strict: agents read only (notes still allowed)",
};

type Count =
	| "pages"
	| "references"
	| "milestones"
	| "feedback"
	| "proposals"
	| "notes";

const TABS = [
	{ to: "/games/$slug", label: "Overview", icon: "cart", exact: true },
	{ to: "/games/$slug/pages", label: "Pages", icon: "page", count: "pages" },
	{
		to: "/games/$slug/moodboard",
		label: "Mood board",
		icon: "board",
		count: "references",
	},
	{
		to: "/games/$slug/goals",
		label: "Goals",
		icon: "goal",
		count: "milestones",
	},
	{
		to: "/games/$slug/feedback",
		label: "Feedback",
		icon: "chat",
		count: "feedback",
	},
	{
		to: "/games/$slug/proposals",
		label: "Proposals",
		icon: "proposal",
		count: "proposals",
		alert: true,
	},
	{ to: "/games/$slug/notes", label: "Notes", icon: "note", count: "notes" },
	{ to: "/games/$slug/settings", label: "Settings", icon: "settings" },
] as const satisfies readonly {
	to: string;
	label: string;
	icon: PixelIconName;
	exact?: boolean;
	count?: Count;
	alert?: boolean;
}[];

export function GameNav({
	slug,
	counts = {},
}: {
	slug: string;
	counts?: Partial<Record<Count, number>>;
}) {
	return (
		<nav
			aria-label="Game sections"
			className="-mx-3 mb-3 flex overflow-x-auto border-b px-3 [scrollbar-width:none] md:mx-0 md:px-0"
		>
			{TABS.map((tab) => {
				const count = "count" in tab ? counts[tab.count] : undefined;
				return (
					<Link
						key={tab.to}
						to={tab.to}
						params={{ slug }}
						activeOptions={{ exact: "exact" in tab && tab.exact }}
						className="-mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2.5 text-[0.8rem] text-muted-foreground hover:text-foreground"
						activeProps={{
							className: "border-primary! text-foreground font-medium",
						}}
					>
						<PixelIcon name={tab.icon} size={14} />
						{tab.label}
						{count ? (
							<span
								className={`rounded-sm px-1 font-mono text-[0.62rem] ${"alert" in tab && tab.alert ? "bg-amber font-bold text-black" : "bg-muted text-muted-foreground"}`}
							>
								{count}
							</span>
						) : null}
					</Link>
				);
			})}
		</nav>
	);
}
