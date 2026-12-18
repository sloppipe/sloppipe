import { MAX_PLAY_TTL_SECONDS, playTokenPrefix } from "../access/play-token";
import { signPlayToken } from "../access/play-token.server";
import { contentRoot } from "../content/root";
import { kitChoices } from "./choices";
import { buildDetail } from "./detail";
import { evidenceBuildUrl } from "./evidence";
import { kitDetail, studioIndex } from "./view";

// Entry points for functions/studio.ts. Read only.

export const index = () => studioIndex(contentRoot());
export const kit = (name: string) => kitDetail(contentRoot(), name);

// The play frame has no session cookie (sandbox without allow-same-origin), so
// its URL carries a signed token for this one build. Minted here, after the
// access gate, for the longest allowed lifetime; the page reloads it on every
// visit. With login off the token is simply unused.
export async function build(id: string) {
	const detail = await buildDetail(contentRoot(), id);
	if (!detail?.play) return detail;
	const token = signPlayToken(detail.play.id, MAX_PLAY_TTL_SECONDS);
	return {
		...detail,
		play: {
			...detail.play,
			url: `${playTokenPrefix(detail.play.id, token)}index.html`,
		},
	};
}

/** Studio build page for a repo-relative result.json or capture path (or null). */
export const evidenceUrl = (path: string) =>
	evidenceBuildUrl(contentRoot(), path);

/** Kits the owner may pick for a start request ("Make it a game", "Start building"). */
export const choices = () => kitChoices(contentRoot());
