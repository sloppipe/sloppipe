import {
	createFileRoute,
	Link,
	Outlet,
	useNavigate,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { CommitBanner } from "#/components/commit-banner";
import { PixelIcon, type PixelIconName } from "#/components/pixel-icons";
import { ThemeToggle, Tip } from "#/components/ui";
import { getCommitService } from "#/functions/app";
import { getUnseenChangeCount } from "#/functions/changes";
import { getPendingProposalCount } from "#/functions/proposals";
import { authClient } from "#/lib/auth-client";

const NAV: { to: string; label: string; icon: PixelIconName; tip: string }[] = [
	{
		to: "/inbox",
		label: "Inbox",
		icon: "inbox",
		tip: "Ideas not tied to a game yet",
	},
	{ to: "/games", label: "Games", icon: "cart", tip: "Games and concepts" },
	{
		to: "/studio",
		label: "Studio",
		icon: "studio",
		tip: "Kits, selftests, builds and captures",
	},
	{
		to: "/changes",
		label: "Changes",
		icon: "changes",
		tip: "What changed since you last looked",
	},
	{
		to: "/settings",
		label: "Settings",
		icon: "settings",
		tip: "Access, theme, content root, index",
	},
];

export const Route = createFileRoute("/_app")({
	loader: async () => {
		const [pendingProposals, unseenChanges, commitIssues] = await Promise.all([
			/** Pending agent proposals across every game (Games tab). */
			getPendingProposalCount().then(
				(counts) => counts.total,
				() => 0,
			),
			/** Content commits since the viewer last opened Changes (capped at 100). */
			getUnseenChangeCount().then(
				(unseen) => (unseen.capped ? 100 : unseen.count),
				() => null as number | null,
			),
			/** Host commit service problems for the shell banner (empty when fine). */
			getCommitService().then(
				(service) => service.issues,
				() => [],
			),
		]);
		return { pendingProposals, unseenChanges, commitIssues };
	},
	component: AppShell,
});

/** Small count next to a tab label; hidden at zero. */
function NavBadge({ count, tip }: { count: number | null; tip: string }) {
	if (!count) return null;
	return (
		<Tip tip={tip}>
			<span
				className="rounded-sm bg-amber/20 px-1 font-mono text-[0.6rem] leading-[1.35] text-amber"
				data-testid="nav-badge"
			>
				{count > 99 ? "99+" : count}
			</span>
		</Tip>
	);
}

function AppShell() {
	const { data: session } = authClient.useSession();
	const { pendingProposals, unseenChanges, commitIssues } =
		Route.useLoaderData();
	const navigate = useNavigate();
	// "/" opens the search from anywhere, unless the key is being typed into a field.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey)
				return;
			const el = event.target as HTMLElement | null;
			if (
				el &&
				(el.isContentEditable ||
					["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))
			)
				return;
			event.preventDefault();
			void navigate({ to: "/search" });
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [navigate]);
	const badge = (to: string) =>
		to === "/games" ? (
			<NavBadge
				count={pendingProposals}
				tip={`${pendingProposals} pending agent ${pendingProposals === 1 ? "proposal" : "proposals"}`}
			/>
		) : to === "/changes" ? (
			<NavBadge
				count={unseenChanges}
				tip={`${unseenChanges} unseen ${unseenChanges === 1 ? "change" : "changes"}`}
			/>
		) : null;
	return (
		<div className="min-h-dvh md:grid md:grid-cols-[176px_1fr]">
			<aside className="sticky top-0 hidden h-dvh flex-col border-r bg-card md:flex">
				<Brand />
				<nav className="flex flex-col gap-0.5 px-2 py-2">
					<Link
						to="/search"
						className="mb-1 flex h-8 items-center gap-2 rounded-sm border bg-background px-2 text-[0.8rem] text-muted-foreground hover:text-foreground"
						activeProps={{ className: "border-ring text-foreground" }}
						data-tip="Search every idea, page, note, goal and mood board"
					>
						<PixelIcon name="search" size={16} />
						Search
						<kbd className="ml-auto font-mono text-[0.62rem]">/</kbd>
					</Link>
					{NAV.map((item) => (
						<Link
							key={item.to}
							to={item.to}
							className="flex h-8 items-center gap-2 rounded-sm px-2 text-[0.85rem] text-muted-foreground hover:bg-muted hover:text-foreground"
							activeProps={{
								className: "bg-accent text-accent-foreground font-medium",
							}}
						>
							<PixelIcon name={item.icon} size={18} />
							{item.label}
							<span className="ml-auto">{badge(item.to)}</span>
						</Link>
					))}
				</nav>
				<div className="mt-auto flex items-center gap-1 border-t px-2 py-1.5">
					<ThemeToggle />
					{session ? (
						<button
							type="button"
							className="ml-auto truncate text-[0.72rem] text-muted-foreground hover:text-foreground"
							data-tip="Sign out"
							onClick={async () => {
								await authClient.signOut();
								window.location.href = "/login";
							}}
						>
							{session.user.email}
						</button>
					) : null}
				</div>
			</aside>

			<header className="sticky top-0 z-20 flex h-11 items-center border-b bg-card/95 px-2 backdrop-blur md:hidden">
				<Brand compact />
				<div className="ml-auto flex items-center gap-1">
					<Link
						to="/search"
						aria-label="Search"
						className="flex size-9 items-center justify-center rounded-sm text-muted-foreground"
						activeProps={{ className: "text-primary" }}
					>
						<PixelIcon name="search" size={20} />
					</Link>
					<ThemeToggle />
				</div>
			</header>

			<main className="min-w-0 px-3 pb-20 pt-3 md:px-6 md:pb-8 md:pt-5">
				<div className="mx-auto max-w-5xl">
					<CommitBanner issues={commitIssues} />
					<Outlet />
				</div>
			</main>

			<nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t bg-card pb-[env(safe-area-inset-bottom)] md:hidden">
				{NAV.map((item) => (
					<Link
						key={item.to}
						to={item.to}
						aria-label={item.label}
						className="relative flex h-13 flex-col items-center justify-center gap-0.5 text-[0.64rem] text-muted-foreground"
						activeProps={{ className: "text-primary font-semibold" }}
					>
						<PixelIcon name={item.icon} size={20} />
						{item.label}
						<span className="absolute top-1 left-1/2 ml-2.5">
							{badge(item.to)}
						</span>
					</Link>
				))}
			</nav>
		</div>
	);
}

function Brand({ compact }: { compact?: boolean }) {
	return (
		<Link
			to="/inbox"
			className={`flex items-center gap-2 font-mono font-bold tracking-tight ${compact ? "px-1 text-[0.95rem]" : "h-12 border-b px-3 text-[1rem]"}`}
		>
			<PixelIcon
				name="pipe"
				size={compact ? 20 : 22}
				className="text-primary"
			/>
			<span>
				Slop<span className="text-primary">Pipe</span>
			</span>
		</Link>
	);
}
