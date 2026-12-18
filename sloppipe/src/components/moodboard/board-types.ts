import type { Reference } from "#/server/moodboard/ops";
import type { MediaKind } from "./media";

/** A reference as the board view returns it: the stored fields plus display facts. */
export type BoardRef = Reference & {
	media: MediaKind | "link";
	/** Image file to show as the tile, when the browser can draw it. */
	thumb: string | null;
	/** The file is one of this board's own (removing the reference deletes it). */
	own: boolean;
	/** The file is not on disk (a fresh clone without LFS objects). */
	missing: boolean;
};
