import { stat } from "node:fs/promises";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import * as schema from "#/db/schema";
import {
	type Db,
	rebuildInProgress,
	reindexPath,
	scanContent,
} from "./index-store";

// The app re-indexes a file when the owner saves it, but agents write plans
// with the CLI and git moves files under the app. syncIndex brings the index
// up to date without throwing it away: files that are new or whose size or
// modification time changed are indexed again, rows whose file is gone are
// dropped. One directory walk and one select when nothing changed.

export interface SyncResult {
	changed: number;
	removed: number;
	skipped: boolean;
}

const MIN_INTERVAL_MS = 5_000;
let last = 0;
let running: Promise<SyncResult> | null = null;

export function syncIndex(
	db: Db,
	root: string,
	options: { force?: boolean } = {},
): Promise<SyncResult> {
	if (running) return running;
	if (
		rebuildInProgress() ||
		(!options.force && Date.now() - last < MIN_INTERVAL_MS)
	)
		return Promise.resolve({ changed: 0, removed: 0, skipped: true });
	running = (async () => {
		const [paths, rows] = await Promise.all([
			scanContent(root),
			db
				.select({
					path: schema.contentIndex.path,
					bytes: schema.contentIndex.bytes,
					modifiedAt: schema.contentIndex.modifiedAt,
				})
				.from(schema.contentIndex),
		]);
		const indexed = new Map(rows.map((row) => [row.path, row]));
		let changed = 0;
		let removed = 0;
		for (const rel of paths) {
			const row = indexed.get(rel);
			indexed.delete(rel);
			const info = await stat(join(root, rel)).catch(() => null);
			if (!info?.isFile()) continue;
			if (
				row &&
				row.bytes === info.size &&
				row.modifiedAt.getTime() === info.mtime.getTime()
			)
				continue;
			if (await reindexPath(db, root, rel).catch(() => null)) changed += 1;
		}
		for (const path of indexed.keys()) {
			await db
				.delete(schema.contentIndex)
				.where(eq(schema.contentIndex.path, path));
			removed += 1;
		}
		last = Date.now();
		return { changed, removed, skipped: false };
	})().finally(() => {
		running = null;
	});
	return running;
}
