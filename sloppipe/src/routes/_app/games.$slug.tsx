import {
	createFileRoute,
	Link,
	notFound,
	Outlet,
} from "@tanstack/react-router";
import { GameNav, MODE_TIP } from "#/components/game-nav";
import { PixelIcon } from "#/components/pixel-icons";
import { ReviewBanner } from "#/components/review-gate";
import {
	Empty,
	Id,
	KitBadge,
	kitStyle,
	relativeTime,
	Tip,
} from "#/components/ui";
import { getGame } from "#/functions/games";

// Shared layout for one game or concept: header (title, kit, stage, mode)
// and the sub-navigation. Area pages render in the Outlet and read this
// loader's data with useGame() (src/lib/game-route.ts).

export const Route = createFileRoute("/_app/games/$slug")({
	loader: async ({ params }) => {
		const game = await getGame({ data: { slug: params.slug } });
		if (!game.found) throw notFound();
		return game;
	},
	component: GameLayout,
	notFoundComponent: () => (
		<Empty icon="cart" title="No such game or concept">
			<Link to="/games" className="text-[0.8rem] text-primary underline">
				All games
			</Link>
		</Empty>
	),
});

function GameLayout() {
	const game = Route.useLoaderData();
	return (
		<>
			<header
				className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1"
				style={kitStyle(game.kit)}
			>
				<Link
					to="/games"
					aria-label="All games"
					className="inline-flex size-6 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted"
					data-tip="All games"
				>
					<PixelIcon name="cart" size={16} />
				</Link>
				<h1 className="min-w-0 truncate font-mono text-[1.02rem] font-bold uppercase tracking-tight">
					{game.title}
				</h1>
				{game.kit ? (
					<KitBadge kit={game.kit} tip={game.kitTitle ?? undefined} />
				) : (
					<Tip tip="No kit chosen yet: a concept becomes a game when games/<slug> exists">
						<span className="kit-badge" style={kitStyle(null)}>
							concept
						</span>
					</Tip>
				)}
				{game.mode ? (
					<Tip tip={MODE_TIP[game.mode] ?? game.mode}>
						<span className="rounded-sm border px-1 font-mono text-[0.62rem] uppercase text-muted-foreground">
							{game.mode}
						</span>
					</Tip>
				) : null}
				{game.protected ? (
					<Tip tip="Protected: the kit game folder never changes">
						<PixelIcon
							name="lock"
							size={12}
							className="text-muted-foreground"
						/>
					</Tip>
				) : null}
				{game.lastChange ? (
					<Tip tip={game.lastChange.subject} className="ml-auto">
						<time
							className="text-[0.7rem] text-muted-foreground"
							suppressHydrationWarning
						>
							{relativeTime(game.lastChange.committedAt)}
						</time>
					</Tip>
				) : null}
			</header>
			{game.settingsError ? (
				<p className="mb-2 text-[0.75rem] text-bad">{game.settingsError}</p>
			) : null}
			{game.needsReview ? <ReviewBanner slug={game.slug} /> : null}
			{game.entry ? (
				<GameNav slug={game.slug} counts={game.counts} />
			) : (
				<div className="mb-3 flex min-w-0">
					<Id value={game.kitGamePath ?? game.slug} />
				</div>
			)}
			<Outlet />
		</>
	);
}
