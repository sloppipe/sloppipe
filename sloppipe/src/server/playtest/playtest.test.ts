import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type GateDeps, gateRequest } from "../access/gate";
import {
	type AccessSettings,
	decideAccess,
	isPlaytestRequest,
} from "../access/policy";
import { createFeedback } from "../content/owner";
import {
	cliOk,
	cliValidate,
	makeScratch,
	removeScratch,
	testContext,
} from "../content/testing/scratch";
import type { BuildDetail } from "../studio/types";
import { handlePlaytest, type PlaytestDeps } from "./handler";
import { RateLimiter } from "./limits";
import {
	type LinkRecord,
	linkToken,
	playtestGrant,
	playtestPrefix,
} from "./token";

// Security of the shareable playtest link route (policy.ts invariant 5,
// playtest/token.ts, playtest/handler.ts): only a valid, unexpired,
// unrevoked token bound to one build of one game reaches the page, its build
// files, its downloads and its feedback POST, and nothing else opens up.

const SECRET = "x".repeat(48);
const LAN = "http://192.168.1.50:3230";
const PUBLIC = "https://sloppipe.example.test";
const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

function record(overrides: Partial<LinkRecord> = {}): LinkRecord {
	return {
		id: "0123456789abcdef",
		slug: "crab",
		buildId: "aaaaaaaaaaaa",
		label: "friends, round 1",
		createdAt: new Date(NOW - 3_600_000),
		expiresAt: new Date(NOW + 86_400_000),
		revokedAt: null,
		maxResponses: null,
		responses: 0,
		lastResponseAt: null,
		...overrides,
	};
}

const tokenFor = (link: LinkRecord) => linkToken(SECRET, link);
const pathFor = (link: LinkRecord, rest = "") =>
	`${playtestPrefix(tokenFor(link))}${rest}`;

function tamper(token: string): string {
	const last = token.at(-1) === "A" ? "B" : "A";
	return `${token.slice(0, -1)}${last}`;
}

describe("token and grant", () => {
	const link = record();
	const lookup = async (id: string) => (id === link.id ? link : null);
	const grant = (method: string, pathname: string, rec = link, now = NOW) =>
		playtestGrant(
			{ method, pathname },
			{
				secret: SECRET,
				lookup: async (id) => (id === rec.id ? rec : null),
				now,
			},
		);

	it("valid token: page, build files, downloads and the feedback POST", async () => {
		for (const [method, rest] of [
			["GET", ""],
			["HEAD", ""],
			["GET", "play/index.html"],
			["GET", "play/assets/a.js"],
			["GET", "download/0"],
			["POST", "feedback"],
		] as const)
			expect(await grant(method, pathFor(link, rest))).toEqual(link);
	});

	it("expired and revoked links grant nothing", async () => {
		expect(
			await grant("GET", pathFor(link), link, link.expiresAt.getTime()),
		).toBeNull();
		const revoked = record({ revokedAt: new Date(NOW - 1000) });
		expect(await grant("GET", pathFor(revoked), revoked)).toBeNull();
	});

	it("a tampered token, another link's token, or another build's token grants nothing", async () => {
		expect(
			await grant("GET", `${playtestPrefix(tamper(tokenFor(link)))}`),
		).toBeNull();
		const other = record({ id: "fedcba9876543210" });
		// A valid token for a different record id: the lookup finds no such link.
		expect(
			await playtestGrant(
				{ method: "GET", pathname: pathFor(other) },
				{ secret: SECRET, lookup, now: NOW },
			),
		).toBeNull();
		// The token was minted for build A; the record now says build B (or another game, or a longer expiry).
		for (const moved of [
			record({ buildId: "bbbbbbbbbbbb" }),
			record({ slug: "reef" }),
			record({ expiresAt: new Date(NOW + 30 * 86_400_000) }),
		])
			expect(
				await playtestGrant(
					{ method: "GET", pathname: pathFor(link) },
					{ secret: SECRET, lookup: async () => moved, now: NOW },
				),
			).toBeNull();
		expect(
			await playtestGrant(
				{ method: "GET", pathname: pathFor(link) },
				{ secret: "y".repeat(48), lookup, now: NOW },
			),
		).toBeNull();
	});

	it("other methods, other paths and path tricks grant nothing", async () => {
		const prefix = playtestPrefix(tokenFor(link));
		for (const [method, path] of [
			["POST", `${prefix}`],
			["POST", `${prefix}play/index.html`],
			["PUT", `${prefix}feedback`],
			["DELETE", `${prefix}`],
			["GET", `${prefix}feedback/../../x`],
			["GET", `${prefix}play/../../../etc/passwd`],
			["GET", `${prefix}play/%2e%2e/x`],
			["GET", `${prefix}play/a%2fb`],
			["GET", `${prefix}download/../0`],
			["GET", `${prefix}download/x`],
			["GET", `${prefix}other`],
			["GET", prefix.replace("/api/playtest/", "/api/play/")],
			["GET", `/api/playtest/${tokenFor(link)}/`],
			["GET", `/inbox${prefix}`],
		] as const)
			expect(await grant(method, path), `${method} ${path}`).toBeNull();
	});
});

describe("policy invariant 5", () => {
	const lanOrigins = [LAN];
	const settings = (
		authEnabled: boolean,
		playtestWithoutSignIn: boolean,
	): AccessSettings => ({ authEnabled, lanOrigins, playtestWithoutSignIn });
	const page = pathFor(record());
	const post = pathFor(record(), "feedback");
	const decide = (
		s: AccessSettings,
		overrides: {
			method?: string;
			pathname?: string;
			host?: string;
			origin?: string | null;
			grant?: boolean;
		} = {},
	) =>
		decideAccess(
			{
				method: overrides.method ?? "GET",
				pathname: overrides.pathname ?? page,
				host: overrides.host ?? "sloppipe.example.test",
				forwardedHosts: [],
				origin: overrides.origin ?? null,
				playtestGrant: overrides.grant ?? true,
			},
			s,
			PUBLIC,
		);

	it("login on, setting on: the token stands in for the session on the public host", () => {
		expect(decide(settings(true, true))).toMatchObject({
			allow: true,
			needsSession: false,
			reason: "playtest link",
		});
		expect(
			decide(settings(true, true), {
				method: "POST",
				pathname: post,
				origin: PUBLIC,
			}),
		).toMatchObject({ allow: true, needsSession: false });
	});

	it("login on, setting off: a session is required as for every other route", () => {
		expect(decide(settings(true, false))).toMatchObject({
			allow: true,
			needsSession: true,
		});
		// Absent means off.
		expect(
			decideAccess(
				{
					method: "GET",
					pathname: page,
					host: "sloppipe.example.test",
					forwardedHosts: [],
					origin: null,
					playtestGrant: true,
				},
				{ authEnabled: true, lanOrigins },
				PUBLIC,
			),
		).toMatchObject({ needsSession: true });
	});

	it("login off: the public host stays refused, even with a valid link", () => {
		expect(decide(settings(false, true))).toMatchObject({
			allow: false,
			status: 403,
		});
	});

	it("the feedback POST still needs an exact same-side Origin", () => {
		for (const origin of [null, "https://evil.example", LAN])
			expect(
				decide(settings(true, true), {
					method: "POST",
					pathname: post,
					origin,
				}),
			).toMatchObject({ allow: false, status: 403 });
	});

	it("no grant, or a grant on any other path, opens nothing", () => {
		expect(decide(settings(true, true), { grant: false })).toMatchObject({
			needsSession: true,
		});
		for (const pathname of [
			"/",
			"/inbox",
			"/games/crab/feedback",
			"/_serverFn/x",
			"/api/file/content/games/crab/settings.json",
			"/api/upload",
			"/api/play/b/0123456789abcdef/index.html",
			`${page}../inbox`,
			`${page}other`,
		])
			for (const method of ["GET", "POST"])
				expect(
					decide(settings(true, true), {
						pathname,
						method,
						origin: method === "POST" ? PUBLIC : null,
					}),
					`${method} ${pathname}`,
				).toMatchObject({ allow: true, needsSession: true });
		expect(isPlaytestRequest("PUT", `${page}feedback`)).toBe(false);
		expect(isPlaytestRequest("POST", page)).toBe(false);
	});
});

describe("gateRequest with playtest links", () => {
	const deps = (
		settings: AccessSettings,
		grant: boolean,
	): GateDeps & { grantFn: ReturnType<typeof vi.fn> } => {
		const grantFn = vi.fn(async () => grant);
		return {
			settings: async () => settings,
			hasSession: async () => false,
			publicOrigin: PUBLIC,
			playtestGrant: grantFn,
			grantFn,
		};
	};
	const req = (path: string, method = "GET", origin?: string) =>
		new Request(`http://internal${path}`, {
			method,
			headers: {
				host: "sloppipe.example.test",
				accept: "text/html",
				...(origin ? { origin } : {}),
			},
		});
	const on = {
		authEnabled: true,
		lanOrigins: [LAN],
		playtestWithoutSignIn: true,
	};

	it("valid link: served without a session; the grant is asked only for playtest paths", async () => {
		const d = deps(on, true);
		expect(await gateRequest(req(pathFor(record())), d)).toBeNull();
		expect(
			await gateRequest(req(pathFor(record(), "feedback"), "POST", PUBLIC), d),
		).toBeNull();
		const inbox = await gateRequest(req("/inbox"), d);
		expect(inbox?.status).toBe(302);
		expect(d.grantFn).toHaveBeenCalledTimes(2);
	});

	it("invalid link (expired, revoked, tampered: the grant says no): login as for any page", async () => {
		const res = await gateRequest(req(pathFor(record())), deps(on, false));
		expect(res?.status).toBe(302);
		expect(res?.headers.get("location")).toMatch(/^\/login/);
	});

	it("login on with the setting off: a valid link still needs a session", async () => {
		const res = await gateRequest(
			req(pathFor(record())),
			deps({ ...on, playtestWithoutSignIn: false }, true),
		);
		expect(res?.status).toBe(302);
	});
});

// ---------------------------------------------------------------- handler

describe("handlePlaytest", () => {
	let root: string;
	const scratches: string[] = [];
	beforeAll(async () => {
		root = await makeScratch("playtest");
		scratches.push(root);
		await cliOk(root, "concept", "crab", "--title", "Crab Fix");
		await mkdir(join(root, "games/crab"), { recursive: true });
		await writeFile(join(root, "games/crab/crab.gb"), "ROM!");
	}, 60_000);
	afterAll(() => removeScratch(...scratches));

	const detail = (gameDir = "games/crab"): BuildDetail =>
		({
			summary: {
				id: "aaaaaaaaaaaa",
				kit: "gameboy",
				target: "dmg",
				recipe: "puzzle",
				title: "Crab Fix",
				gameDir,
			},
			artifacts: [
				{
					name: "crab.gb",
					path: "games/crab/crab.gb",
					isDir: false,
					bytes: 4,
					recordedBytes: 4,
					changedSinceRun: false,
					sha256: "ab".repeat(32),
					hashSource: "recorded",
					note: null,
				},
			],
			launch: "Arrows move, A jumps.\n<script>alert(1)</script>",
			play: null,
		}) as unknown as BuildDetail;

	function setup(link: LinkRecord, overrides: Partial<PlaytestDeps> = {}) {
		const state = { link: { ...link } };
		const saved: Parameters<PlaytestDeps["saveFeedback"]>[0][] = [];
		const deps: PlaytestDeps = {
			root,
			secret: SECRET,
			lookup: async (id) => (id === state.link.id ? state.link : null),
			claim: async (id) => {
				const l = state.link;
				if (id !== l.id || l.revokedAt) return null;
				if (l.maxResponses !== null && l.responses >= l.maxResponses)
					return null;
				l.responses += 1;
				return l;
			},
			release: async () => {
				state.link.responses -= 1;
			},
			build: async (id) => (id === "aaaaaaaaaaaa" ? detail() : null),
			gameTitle: async (slug) => (slug === "crab" ? "Crab Fix" : null),
			saveFeedback: async (input) => {
				saved.push(input);
				const out = await createFeedback(testContext(root), input);
				return { ok: true, id: out.id };
			},
			limits: {
				perLink: new RateLimiter(30, 600_000),
				perClient: new RateLimiter(6, 600_000),
			},
			now: () => NOW,
			...overrides,
		};
		return { deps, saved, state };
	}

	const post = (
		path: string,
		body: string,
		headers: Record<string, string> = {},
	) =>
		new Request(`http://192.168.1.50:3230${path}`, {
			method: "POST",
			headers: {
				host: "192.168.1.50:3230",
				origin: LAN,
				"content-type": "application/x-www-form-urlencoded",
				...headers,
			},
			body,
		});
	const get = (path: string) =>
		new Request(`http://192.168.1.50:3230${path}`, {
			headers: { host: "192.168.1.50:3230" },
		});

	it("valid token: the page escapes everything and has a strict CSP", async () => {
		const link = record({ label: 'friends <b>"1"</b>' });
		const { deps } = setup(link);
		const res = await handlePlaytest(get(pathFor(link)), deps);
		expect(res.status).toBe(200);
		const html = await res.text();
		expect(html).toContain("Crab Fix");
		expect(html).toContain("friends &lt;b&gt;&quot;1&quot;&lt;/b&gt;");
		// The build's run notes are developer commands: never on the public page.
		expect(html).not.toContain("Arrows move");
		expect(html).not.toContain("<script");
		expect(html).toContain(`sha256 ${"ab".repeat(32)}`);
		expect(res.headers.get("content-security-policy")).toContain(
			"default-src 'none'",
		);
		expect(res.headers.get("referrer-policy")).toBe("same-origin");
		expect(res.headers.get("set-cookie")).toBeNull();
	});

	it("download: the build's artifact as an attachment; other indexes 404", async () => {
		const link = record();
		const { deps } = setup(link);
		const res = await handlePlaytest(get(pathFor(link, "download/0")), deps);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("ROM!");
		expect(res.headers.get("content-disposition")).toMatch(/attachment/);
		expect(
			(await handlePlaytest(get(pathFor(link, "download/1")), deps)).status,
		).toBe(404);
	});

	it("expired, revoked and tampered tokens are refused", async () => {
		const expired = record({ expiresAt: new Date(NOW - 1000) });
		expect(
			(await handlePlaytest(get(pathFor(expired)), setup(expired).deps)).status,
		).toBe(410);
		const revoked = record({ revokedAt: new Date(NOW - 1000) });
		expect(
			(await handlePlaytest(get(pathFor(revoked)), setup(revoked).deps)).status,
		).toBe(410);
		const link = record();
		expect(
			(
				await handlePlaytest(
					get(`${playtestPrefix(tamper(tokenFor(link)))}`),
					setup(link).deps,
				)
			).status,
		).toBe(404);
		expect(
			(
				await handlePlaytest(
					post(pathFor(revoked, "feedback"), "text=hi"),
					setup(revoked).deps,
				)
			).status,
		).toBe(410);
	});

	it("wrong build: a token whose build is not that game's (or is gone) serves nothing", async () => {
		const link = record();
		const moved = setup(link, { build: async () => detail("games/reef") });
		expect((await handlePlaytest(get(pathFor(link)), moved.deps)).status).toBe(
			404,
		);
		const gone = setup(link, { build: async () => null });
		expect(
			(await handlePlaytest(get(pathFor(link, "download/0")), gone.deps))
				.status,
		).toBe(404);
	});

	it("feedback: one entry under feedback/, source link, plain text, valid for the CLI", async () => {
		const link = record();
		const { deps, saved } = setup(link);
		const body = new URLSearchParams({
			who: "Sam",
			rating: "4",
			text: "Fun!\n<img src=x onerror=alert(1)>\n../../../settings.json",
			slug: "other-game",
			path: "content/games/crab/settings.json",
		}).toString();
		const res = await handlePlaytest(
			post(pathFor(link, "feedback"), body),
			deps,
		);
		expect(res.status).toBe(303);
		expect(res.headers.get("location")).toBe(`${pathFor(link)}?sent=1`);
		expect(saved).toHaveLength(1);
		expect(saved[0]).toMatchObject({
			slug: "crab",
			source: "link",
			who: "Sam",
			rating: 4,
			build: "aaaaaaaaaaaa",
			target: "dmg",
			link: "friends, round 1",
		});
		const files = await readdir(join(root, "content/games/crab/feedback"));
		expect(files).toHaveLength(1);
		const text = await readFile(
			join(root, "content/games/crab/feedback", files[0] as string),
			"utf8",
		);
		expect(text).toContain('source: "link"');
		expect(text).toContain("<img src=x onerror=alert(1)>");
		expect((await cliValidate(root)).errors).toEqual([]);
	});

	it("oversized body, multipart, missing text and bad rating are refused without writing", async () => {
		const link = record();
		const { deps, saved } = setup(link);
		const url = pathFor(link, "feedback");
		const big = `text=${"a".repeat(40_000)}`;
		expect((await handlePlaytest(post(url, big), deps)).status).toBe(413);
		expect(
			(await handlePlaytest(post(url, `text=${"b".repeat(4001)}`), deps))
				.status,
		).toBe(413);
		expect(
			(
				await handlePlaytest(
					post(url, "text=hi", {
						"content-type": "multipart/form-data; boundary=x",
					}),
					deps,
				)
			).status,
		).toBe(415);
		expect((await handlePlaytest(post(url, "who=x"), deps)).status).toBe(400);
		expect(
			(await handlePlaytest(post(url, "text=hi&rating=9"), deps)).status,
		).toBe(400);
		expect(
			(await handlePlaytest(post(url, "text=hi", { origin: "" }), deps)).status,
		).toBe(403);
		expect(saved).toHaveLength(0);
	});

	it("response cap: the link stops taking feedback once full", async () => {
		const link = record({ maxResponses: 1 });
		const { deps, saved, state } = setup(link, {
			saveFeedback: async () => ({ ok: true, id: "x" }),
		});
		const url = pathFor(link, "feedback");
		expect((await handlePlaytest(post(url, "text=one"), deps)).status).toBe(
			303,
		);
		expect((await handlePlaytest(post(url, "text=two"), deps)).status).toBe(
			409,
		);
		expect(state.link.responses).toBe(1);
		expect(saved).toHaveLength(0);
		const page = await (await handlePlaytest(get(pathFor(link)), deps)).text();
		expect(page).not.toContain("<form");
	});

	it("rate limit per client and per link", async () => {
		const link = record();
		const { deps } = setup(link, {
			saveFeedback: async () => ({ ok: true, id: "x" }),
			limits: {
				perLink: new RateLimiter(3, 600_000),
				perClient: new RateLimiter(2, 600_000),
			},
		});
		const url = pathFor(link, "feedback");
		const as = (ip: string) => ({ "x-forwarded-for": ip });
		expect(
			(await handlePlaytest(post(url, "text=1", as("a")), deps)).status,
		).toBe(303);
		expect(
			(await handlePlaytest(post(url, "text=2", as("a")), deps)).status,
		).toBe(303);
		expect(
			(await handlePlaytest(post(url, "text=3", as("a")), deps)).status,
		).toBe(429);
		expect(
			(await handlePlaytest(post(url, "text=4", as("b")), deps)).status,
		).toBe(303);
		expect(
			(await handlePlaytest(post(url, "text=5", as("c")), deps)).status,
		).toBe(429);
	});

	it("path tricks and other methods never reach a file", async () => {
		const link = record();
		const { deps } = setup(link);
		const prefix = pathFor(link);
		for (const path of [
			`${prefix}download/../../content/games/crab/settings.json`,
			`${prefix}play/%2e%2e/%2e%2e/content/games/crab/settings.json`,
			`${prefix}x`,
			`${prefix}feedback`,
		])
			expect(
				(await handlePlaytest(get(path), deps)).status,
				path,
			).toBeGreaterThanOrEqual(400);
		expect(
			(
				await handlePlaytest(
					new Request(`http://192.168.1.50:3230${prefix}feedback`, {
						method: "PUT",
						headers: { host: "192.168.1.50:3230", origin: LAN },
						body: "text=x",
					}),
					deps,
				)
			).status,
		).toBe(405);
	});
});
