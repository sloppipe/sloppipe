import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "#/db/schema";
import {
	indexStatus,
	queryIndex,
	rebuildIndex,
	reindexPath,
} from "./content/index-store";
import { syncIndex } from "./content/index-sync";
import { getLastSeen, markSeen } from "./content/seen";
import { writeContentFile } from "./content/write";
import {
	claimResponse,
	getLink,
	insertLink,
	releaseResponse,
	revokeLink,
} from "./playtest/store";
import { searchIndex } from "./search/search.server";
import {
	invalidateSettingsCache,
	isLanHostname,
	loadSettings,
	SettingsError,
	saveSettings,
} from "./settings";

// Runs only against a disposable database: TEST_DATABASE_URL must be set
// (scripts/test-db.ts starts one with `docker run --rm` on a loopback port).
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

let pool: pg.Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;
let root: string;

suite("database-backed state (disposable Postgres)", () => {
	beforeAll(async () => {
		pool = new pg.Pool({ connectionString: url, max: 2 });
		db = drizzle(pool, { schema });
		await db.execute(
			sql`drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade`,
		);
		await migrate(db, {
			migrationsFolder: new URL("../../drizzle", import.meta.url).pathname,
		});
		root = await mkdtemp(join(tmpdir(), "sloppipe-index-"));
		await mkdir(join(root, "content/inbox"), { recursive: true });
		await mkdir(join(root, "content/games/crab/pages"), { recursive: true });
		await writeFile(
			join(root, "content/inbox/20261217-crab.md"),
			'---\ntitle: "A crab that repairs cables"\nstatus: "new"\n---\nSolder the cables.\n',
		);
		await writeFile(
			join(root, "content/games/crab/pages/pitch.md"),
			'---\ntitle: "Pitch"\ntemplate: "pitch"\norder: 10\n---\n# Pitch\nPurple grass.\n',
		);
		await writeFile(
			join(root, "content/games/crab/settings.json"),
			'{\n  "contract": 1,\n  "slug": "crab",\n  "title": "Crab Fix",\n  "mode": "open",\n  "locks": []\n}\n',
		);
		await mkdir(join(root, "platforms/x"), { recursive: true });
		await writeFile(join(root, "platforms/x/README.md"), "not content\n");
	});
	afterAll(async () => {
		await pool?.end();
		if (root) await rm(root, { recursive: true, force: true });
	});

	it("rebuilds the index from files only", async () => {
		const result = await rebuildIndex(db, root);
		expect(result.files).toBe(3);
		const rows = await queryIndex(db);
		expect(rows.map((r) => [r.path, r.kind, r.title]).sort()).toEqual([
			["content/games/crab/pages/pitch.md", "page", "Pitch"],
			["content/games/crab/settings.json", "settings", "Crab Fix"],
			["content/inbox/20261217-crab.md", "idea", "A crab that repairs cables"],
		]);
		expect((await queryIndex(db, { q: "purple" })).map((r) => r.path)).toEqual([
			"content/games/crab/pages/pitch.md",
		]);
	});

	it("loses no content when the index is deleted and rebuilt", async () => {
		const before = (await queryIndex(db)).map((r) => [r.path, r.sha256]).sort();
		await db.delete(schema.contentIndex);
		expect((await indexStatus(db)).entries).toBe(0);
		await rebuildIndex(db, root);
		expect(
			(await queryIndex(db)).map((r) => [r.path, r.sha256]).sort(),
		).toEqual(before);
		const status = await indexStatus(db);
		expect(status.lastRun?.status).toBe("ok");
	});

	it("single-flights concurrent rebuilds", async () => {
		const [a, b] = await Promise.all([
			rebuildIndex(db, root),
			rebuildIndex(db, root),
		]);
		expect(a.runId).toBe(b.runId);
	});

	it("re-indexes one path after a write and ignores non-content paths", async () => {
		await writeContentFile(
			root,
			"content/inbox/20261218-new.md",
			'---\ntitle: "New"\n---\nx\n',
		);
		await reindexPath(db, root, "content/inbox/20261218-new.md");
		expect(
			(await queryIndex(db, { kind: "idea" })).map((r) => r.title).sort(),
		).toEqual(["A crab that repairs cables", "New"]);
		expect(await reindexPath(db, root, "platforms/x/README.md")).toBeNull();
	});

	it("stores per-viewer last-seen markers", async () => {
		expect(await getLastSeen(db, "lan", "changes")).toBeNull();
		await markSeen(db, "lan", "changes", "abc123");
		await markSeen(db, "lan", "changes", "def456");
		await markSeen(db, "user-1", "changes", "abc123");
		expect((await getLastSeen(db, "lan", "changes"))?.seenRev).toBe("def456");
		expect((await getLastSeen(db, "user-1", "changes"))?.seenRev).toBe(
			"abc123",
		);
	});

	it("stores settings with validation", async () => {
		invalidateSettingsCache();
		expect(await loadSettings(db)).toEqual({
			authEnabled: false,
			extraLanOrigins: [],
			playtestWithoutSignIn: true,
			theme: "system",
		});
		const saved = await saveSettings(db, {
			extraLanOrigins: ["http://100.100.1.2:3230/", "http://box.ts.net:3230"],
			theme: "dark",
		});
		expect(saved).toMatchObject({
			extraLanOrigins: ["http://100.100.1.2:3230", "http://box.ts.net:3230"],
			theme: "dark",
		});
		await expect(
			saveSettings(db, { extraLanOrigins: ["https://example.com"] }),
		).rejects.toBeInstanceOf(SettingsError);
		await expect(
			saveSettings(db, { extraLanOrigins: ["http://8.8.8.8"] }),
		).rejects.toBeInstanceOf(SettingsError);
		// Login cannot be turned on before the OIDC client exists (no lock-out).
		await expect(
			saveSettings(db, { authEnabled: true }),
		).rejects.toBeInstanceOf(SettingsError);
		expect((await loadSettings(db)).authEnabled).toBe(false);
	});
	it("playtest links: the response cap holds under concurrent claims; revoked and expired links take none", async () => {
		const capped = await insertLink(db, {
			slug: "moth",
			buildId: "0123456789ab",
			label: "round 1",
			days: 1,
			maxResponses: 3,
		});
		// Ten submissions at once: the single UPDATE ... WHERE responses < cap
		// lets exactly three through.
		const claims = await Promise.all(
			Array.from({ length: 10 }, () => claimResponse(db, capped.id)),
		);
		expect(claims.filter(Boolean)).toHaveLength(3);
		expect((await getLink(db, capped.id))?.responses).toBe(3);
		await releaseResponse(db, capped.id);
		expect(await claimResponse(db, capped.id)).not.toBeNull();
		expect(await claimResponse(db, capped.id)).toBeNull();

		const open = await insertLink(db, {
			slug: "moth",
			buildId: "0123456789ab",
			label: "round 2",
			days: 7,
			maxResponses: null,
		});
		expect(await claimResponse(db, open.id)).not.toBeNull();
		const later = new Date(open.expiresAt.getTime() + 1000);
		expect(await claimResponse(db, open.id, later)).toBeNull();
		await revokeLink(db, open.id);
		// Revocation lives in the database: a fresh read sees it.
		expect((await getLink(db, open.id))?.revokedAt).toBeInstanceOf(Date);
		expect(await claimResponse(db, open.id)).toBeNull();
		expect(await getLink(db, "../../etc")).toBeNull();
	});

	it("searches every plan by word prefix, title first, with marked snippets", async () => {
		const game = join(root, "content/games/moth");
		await mkdir(join(game, "pages"), { recursive: true });
		await mkdir(join(game, "notes"), { recursive: true });
		await writeFile(
			join(game, "pages/mechanics.md"),
			'---\ntitle: "Mechanics"\ntemplate: "mechanics"\norder: 30\n---\n## Core loop\nThe moth chases lanterns across the marsh.\n',
		);
		await writeFile(
			join(game, "pages/lanterns.md"),
			'---\ntitle: "Lanterns"\ntemplate: "free"\norder: 100\n---\nEvery colour is a different rule.\n',
		);
		await writeFile(
			join(game, "notes/20261217-n.md"),
			'---\nauthor: "agent:builder"\n---\nTried a lantern timer; it felt unfair.\n',
		);
		await writeFile(
			join(game, "goals.json"),
			'{\n  "contract": 1,\n  "goals": [{"id": "g1", "title": "Light ten lanterns"}],\n  "milestones": []\n}\n',
		);
		await writeFile(
			join(game, "settings.json"),
			'{\n  "contract": 1,\n  "slug": "moth",\n  "title": "Lantern Moth",\n  "mode": "open",\n  "locks": []\n}\n',
		);
		await rebuildIndex(db, root);

		const all = await searchIndex(db, { q: "lant" });
		// Title matches first: the page titled Lanterns and the game Lantern Moth.
		expect(
			all.hits
				.slice(0, 2)
				.map((hit) => hit.path)
				.sort(),
		).toEqual([
			"content/games/moth/pages/lanterns.md",
			"content/games/moth/settings.json",
		]);
		const gameHit = all.hits.find((hit) => hit.kind === "game");
		expect(gameHit).toMatchObject({
			title: "Lantern Moth",
			target: { to: "game", slug: "moth" },
			snippet: [],
		});
		// A game is found by its title only, never by the rest of its settings.
		expect((await searchIndex(db, { q: "open" })).hits).toEqual([]);
		expect(
			(await searchIndex(db, { q: "moth", kind: "game" })).hits.map(
				(hit) => hit.title,
			),
		).toEqual(["Lantern Moth"]);
		expect(all.hits.map((hit) => hit.kind).sort()).toEqual([
			"game",
			"goals",
			"note",
			"page",
			"page",
		]);
		const mechanics = all.hits.find((hit) => hit.path.endsWith("mechanics.md"));
		expect(mechanics?.target).toEqual({
			to: "page",
			slug: "moth",
			pageId: "mechanics",
		});
		expect(mechanics?.snippet.filter((part) => part.hit)).toEqual([
			{ text: "lanterns", hit: true },
		]);

		// Every word must match; a kind filter narrows; syntax characters are harmless.
		expect(
			(await searchIndex(db, { q: "moth marsh" })).hits.map((h) => h.path),
		).toEqual(["content/games/moth/pages/mechanics.md"]);
		expect((await searchIndex(db, { q: "moth zebra" })).hits).toEqual([]);
		expect(
			(await searchIndex(db, { q: "lantern", kind: "note" })).hits.map(
				(h) => h.kind,
			),
		).toEqual(["note"]);
		expect((await searchIndex(db, { q: "') | !zz9:* & (" })).hits).toEqual([]);
		expect((await searchIndex(db, { q: "  " })).hits).toEqual([]);
	});

	it("catches the index up with files written outside the app", async () => {
		const notes = join(root, "content/games/moth/notes");
		expect(await syncIndex(db, root, { force: true })).toEqual({
			changed: 0,
			removed: 0,
			skipped: false,
		});
		// An agent adds a note with the CLI, edits a page, and git removes a file.
		await writeFile(
			join(notes, "20261218-agent.md"),
			'---\nauthor: "agent:builder"\n---\nFireflies distract the moth.\n',
		);
		await writeFile(
			join(root, "content/games/moth/pages/lanterns.md"),
			'---\ntitle: "Lanterns"\ntemplate: "free"\norder: 100\n---\nGreen lanterns slow the moth down a lot.\n',
		);
		await rm(join(notes, "20261217-n.md"));
		expect((await searchIndex(db, { q: "fireflies" })).hits).toEqual([]);
		expect(await syncIndex(db, root, { force: true })).toEqual({
			changed: 2,
			removed: 1,
			skipped: false,
		});
		expect(
			(await searchIndex(db, { q: "fireflies" })).hits.map((h) => h.path),
		).toEqual(["content/games/moth/notes/20261218-agent.md"]);
		expect((await searchIndex(db, { q: "green slow" })).hits).toHaveLength(1);
		expect((await searchIndex(db, { q: "unfair" })).hits).toEqual([]);
		// Throttled: a second call right away does no work.
		expect((await syncIndex(db, root)).skipped).toBe(true);
	});
});

describe("LAN host classification", () => {
	it.each([
		"192.168.1.50",
		"10.0.0.1",
		"172.16.0.1",
		"100.86.1.1",
		"127.0.0.1",
		"box",
		"box.local",
		"box.tailnet-x.ts.net",
		"::1",
		"fd12:3456::1",
	])("%s is LAN", (host) => expect(isLanHostname(host)).toBe(true));
	it.each([
		"8.8.8.8",
		"172.32.0.1",
		"100.128.0.1",
		"example.com",
		"sloppipe.example.test",
		"2001:db8::1",
	])("%s is not LAN", (host) => expect(isLanHostname(host)).toBe(false));
});
