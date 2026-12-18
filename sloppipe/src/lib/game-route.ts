import { getRouteApi } from "@tanstack/react-router";

// Per-game pages read the header data their layout (/games/$slug) loaded:
//   const game = useGame();   // title, kit, stage, mode, locks, counts, lastChange
const gameRoute = getRouteApi("/_app/games/$slug");

export function useGame() {
	return gameRoute.useLoaderData();
}
