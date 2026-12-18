import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "#/db/schema";
import {
	BINARY_GLOBS,
	INDEX_GLOBS,
	INDEX_TEXT_EXTENSIONS,
	MAX_TEXT_BYTES,
} from "./allowlist";
import { firstHeading, parseFrontMatter } from "./frontmatter";
import { matchesAny } from "./glob";
import { isIgnoredContentPath, kindOf, titleFromPath } from "./layout";
import { canRead, normaliseRelative } from "./paths";
import { staticPrefix, walkFiles } from "./walk";
import { sha256Hex } from "./write";

export type Db = NodePgDatabase<typeof schema>;

export interface IndexedFile {
	path: string;
	kind: string;
	title: string;
	frontMatter: Record<string, unknown>;
	body: string;
	bytes: number;
	sha256: string;
	modifiedAt: Date;
}

/** Read one content file into its index row (no database access). */
export async function readIndexEntry(
	root: string,
	rel: string,
): Promise<IndexedFile | null> {
	const abs = join(root, rel);
	const info = await stat(abs).catch(() => null);
	if (!info?.isFile()) return null;
	const isText =
		INDEX_TEXT_EXTENSIONS.some((ext) => rel.toLowerCase().endsWith(ext)) &&
		!matchesAny(rel, BINARY_GLOBS) &&
		info.size <= MAX_TEXT_BYTES;
	const bytes = await readFile(abs);
	let frontMatter: Record<string, unknown> = {};
	let body = "";
	let title = titleFromPath(rel);
	if (isText) {
		const text = bytes.toString("utf8");
		if (rel.endsWith(".md")) {
			const parsed = parseFrontMatter(text);
			frontMatter = parsed.data;
			body = parsed.body;
		} else if (rel.endsWith(".json")) {
			body = text;
			try {
				const json = JSON.parse(text) as unknown;
				if (json && typeof json === "object" && !Array.isArray(json))
					frontMatter = json as Record<string, unknown>;
			} catch {
				// invalid JSON: indexed as text; ./gametime validate reports it
			}
		} else body = text;
		const fmTitle = frontMatter.title;
		// Feedback has no title: its first line stands in (CONTENT.md section 9b).
		const firstLine =
			kindOf(rel) === "feedback"
				? Array.from(body.trim().split("\n")[0] ?? "")
						.slice(0, 80)
						.join("")
				: "";
		title =
			(typeof fmTitle === "string" && fmTitle.trim()) ||
			firstLine ||
			firstHeading(body) ||
			title;
	}
	return {
		path: rel,
		kind: kindOf(rel),
		title,
		frontMatter,
		body,
		bytes: info.size,
		sha256: sha256Hex(bytes),
		modifiedAt: info.mtime,
	};
}

/** Every indexable file under the content root, sorted. */
export async function scanContent(
	root: string,
	globs: readonly string[] = INDEX_GLOBS,
): Promise<string[]> {
	const prefixes = [...new Set(globs.map(staticPrefix))];
	const found = new Set<string>();
	for (const prefix of prefixes) {
		for await (const rel of walkFiles(root, prefix, { maxEntries: 200_000 })) {
			if (matchesAny(rel, globs) && canRead(rel) && !isIgnoredContentPath(rel))
				found.add(rel);
		}
	}
	return [...found].sort();
}

export interface RebuildResult {
	runId: number;
	files: number;
	skipped: number;
	ms: number;
}

let running: Promise<RebuildResult> | null = null;

/**
 * Throw the index away and rebuild it from the files. Single-flight within
 * the process and serialised across processes by an advisory lock; the swap
 * happens in one transaction, so readers never see a half-built index.
 */
export function rebuildIndex(
	db: Db,
	root: string,
	globs: readonly string[] = INDEX_GLOBS,
): Promise<RebuildResult> {
	if (running) return running;
	running = (async () => {
		const started = Date.now();
		const [run] = await db
			.insert(schema.indexRun)
			.values({ status: "running" })
			.returning({ id: schema.indexRun.id });
		const runId = run?.id as number;
		try {
			const paths = await scanContent(root, globs);
			const rows: IndexedFile[] = [];
			let skipped = 0;
			for (const rel of paths) {
				const entry = await readIndexEntry(root, rel).catch(() => null);
				if (entry) rows.push(entry);
				else skipped += 1;
			}
			await db.transaction(async (tx) => {
				await tx.execute(
					sql`select pg_advisory_xact_lock(hashtext('sloppipe.content_index'))`,
				);
				await tx.delete(schema.contentIndex);
				for (let offset = 0; offset < rows.length; offset += 500) {
					await tx
						.insert(schema.contentIndex)
						.values(rows.slice(offset, offset + 500));
				}
				await tx
					.update(schema.indexRun)
					.set({
						status: "ok",
						finishedAt: new Date(),
						files: rows.length,
						skipped,
					})
					.where(eq(schema.indexRun.id, runId));
			});
			return { runId, files: rows.length, skipped, ms: Date.now() - started };
		} catch (error) {
			await db
				.update(schema.indexRun)
				.set({
					status: "failed",
					finishedAt: new Date(),
					error:
						error instanceof Error ? error.message.slice(0, 500) : "failed",
				})
				.where(eq(schema.indexRun.id, runId));
			throw error;
		}
	})().finally(() => {
		running = null;
	});
	return running;
}

export function rebuildInProgress(): boolean {
	return running !== null;
}

/** Re-index (or drop) a single path after a write, without a full rebuild. */
export async function reindexPath(db: Db, root: string, path: string) {
	const rel = normaliseRelative(path);
	if (
		!matchesAny(rel, INDEX_GLOBS) ||
		!canRead(rel) ||
		isIgnoredContentPath(rel)
	)
		return null;
	const entry = await readIndexEntry(root, rel);
	if (!entry) {
		await db
			.delete(schema.contentIndex)
			.where(eq(schema.contentIndex.path, rel));
		return null;
	}
	await db
		.insert(schema.contentIndex)
		.values(entry)
		.onConflictDoUpdate({
			target: schema.contentIndex.path,
			set: { ...entry, indexedAt: new Date() },
		});
	return entry;
}

export interface IndexQuery {
	kind?: string | undefined;
	/** Full-text query (simple config, words ANDed). */
	q?: string | undefined;
	prefix?: string | undefined;
	limit?: number | undefined;
}

export async function queryIndex(db: Db, query: IndexQuery = {}) {
	const filters = [];
	if (query.kind) filters.push(eq(schema.contentIndex.kind, query.kind));
	if (query.prefix)
		filters.push(
			sql`starts_with(${schema.contentIndex.path}, ${query.prefix})`,
		);
	if (query.q?.trim())
		filters.push(
			sql`${schema.contentIndex.search} @@ plainto_tsquery('simple', ${query.q.trim()})`,
		);
	return await db
		.select({
			path: schema.contentIndex.path,
			kind: schema.contentIndex.kind,
			title: schema.contentIndex.title,
			frontMatter: schema.contentIndex.frontMatter,
			bytes: schema.contentIndex.bytes,
			sha256: schema.contentIndex.sha256,
			modifiedAt: schema.contentIndex.modifiedAt,
		})
		.from(schema.contentIndex)
		.where(filters.length ? and(...filters) : undefined)
		.orderBy(
			desc(schema.contentIndex.modifiedAt),
			asc(schema.contentIndex.path),
		)
		.limit(Math.min(Math.max(query.limit ?? 200, 1), 1000));
}

export async function indexStatus(db: Db) {
	const [last] = await db
		.select()
		.from(schema.indexRun)
		.orderBy(desc(schema.indexRun.id))
		.limit(1);
	const [rows] = await db.select({ n: count() }).from(schema.contentIndex);
	return {
		entries: rows?.n ?? 0,
		lastRun: last ?? null,
		running: rebuildInProgress(),
	};
}
