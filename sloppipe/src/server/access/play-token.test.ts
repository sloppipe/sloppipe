import { describe, expect, it, vi } from "vitest";
import { gateRequest } from "./gate";
import {
	checkPlayToken,
	createPlayToken,
	MAX_PLAY_TTL_SECONDS,
	parsePlayPath,
	playGrant,
	playTokenPrefix,
} from "./play-token";
import { type AccessRequest, decideAccess } from "./policy";

// Security invariant 4 (policy.ts): a play token replaces the session only
// for GET/HEAD of one build's files, never for another build or path, and
// never lets a host through that the host rules refuse.

const SECRET = "a-test-secret-that-is-at-least-32-chars";
const ID = "0123456789abcdef";
const OTHER = "fedcba9876543210";
const NOW = Date.UTC(2026, 11, 17, 20, 0, 0);
const LAN = "http://192.168.1.50:3230";
const PUBLIC = "https://sloppipe.example.test";
const on = { authEnabled: true, lanOrigins: [LAN] };
const off = { authEnabled: false, lanOrigins: [LAN] };

describe("play tokens", () => {
	const token = createPlayToken(SECRET, ID, 3600, NOW);

	it("verify for the build they were minted for, until they expire", () => {
		expect(checkPlayToken(SECRET, token, ID, NOW)).toBe(true);
		expect(checkPlayToken(SECRET, token, ID, NOW + 3599_000)).toBe(true);
		expect(checkPlayToken(SECRET, token, ID, NOW + 3601_000)).toBe(false);
	});

	it("refuse another build, another secret, tampering and junk", () => {
		expect(checkPlayToken(SECRET, token, OTHER, NOW)).toBe(false);
		expect(checkPlayToken(`${SECRET}x`, token, ID, NOW)).toBe(false);
		const [exp, mac] = token.split(".") as [string, string];
		const later = (Number.parseInt(exp, 36) + 60).toString(36);
		expect(checkPlayToken(SECRET, `${later}.${mac}`, ID, NOW)).toBe(false);
		const flipped = `${exp}.${mac.slice(0, -1)}${mac.endsWith("A") ? "B" : "A"}`;
		expect(checkPlayToken(SECRET, flipped, ID, NOW)).toBe(false);
		for (const junk of [
			"",
			".",
			`${exp}.`,
			`${exp}.${mac}x`,
			"zzzzzzzzzzzz.abc",
		])
			expect(checkPlayToken(SECRET, junk, ID, NOW)).toBe(false);
		expect(checkPlayToken("short", token, ID, NOW)).toBe(false);
	});

	it("cap the lifetime and refuse expiries beyond it", () => {
		const long = createPlayToken(SECRET, ID, 10 * 24 * 3600, NOW);
		const exp = Number.parseInt(long.split(".")[0] as string, 36);
		expect(exp - NOW / 1000).toBe(MAX_PLAY_TTL_SECONDS);
		expect(() => createPlayToken(SECRET, "../x", 60, NOW)).toThrow();
	});

	it("parse only the exact tokenized prefix", () => {
		const prefix = playTokenPrefix(ID, token);
		expect(parsePlayPath(`${prefix}assets/a.js`)).toEqual({
			id: ID,
			token,
			rest: "assets/a.js",
		});
		expect(parsePlayPath(prefix)).toEqual({ id: ID, token, rest: "" });
		for (const path of [
			`/api/play/b/${ID}/assets/a.js`,
			`/api/play/x/${ID}/~${token}/a.js`,
			`${prefix}%2e%2e/%2e%2e/file`,
			`${prefix}..%2Fx`,
			`${prefix}./a.js`,
			`/api/file/~${token}/x`,
		])
			expect(parsePlayPath(path)).toBeNull();
	});

	it("grant GET and HEAD only", () => {
		const pathname = `${playTokenPrefix(ID, token)}index.html`;
		expect(playGrant({ method: "GET", pathname }, SECRET, NOW)).toBe(true);
		expect(playGrant({ method: "HEAD", pathname }, SECRET, NOW)).toBe(true);
		for (const method of ["POST", "PUT", "DELETE", "OPTIONS"])
			expect(playGrant({ method, pathname }, SECRET, NOW)).toBe(false);
		const elsewhere = `/api/play/b/${OTHER}/~${token}/index.html`;
		expect(playGrant({ method: "GET", pathname: elsewhere }, SECRET, NOW)).toBe(
			false,
		);
	});
});

describe("policy matrix with play grants", () => {
	const path = `/api/play/b/${ID}/~x.${"A".repeat(43)}/index.html`;
	const req = (overrides: Partial<AccessRequest>): AccessRequest => ({
		method: "GET",
		pathname: path,
		host: "192.168.1.50:3230",
		forwardedHosts: [],
		origin: null,
		playGrant: true,
		...overrides,
	});

	it("auth on, LAN: a granted play path needs no session", () => {
		expect(decideAccess(req({}), on, PUBLIC)).toMatchObject({
			allow: true,
			needsSession: false,
		});
		expect(decideAccess(req({ method: "HEAD" }), on, PUBLIC)).toMatchObject({
			allow: true,
			needsSession: false,
		});
	});

	it("auth on, public host: a granted play path needs no session", () => {
		expect(
			decideAccess(req({ host: "sloppipe.example.test" }), on, PUBLIC),
		).toMatchObject({
			allow: true,
			needsSession: false,
		});
	});

	it("never relaxes the host rules", () => {
		expect(
			decideAccess(req({ host: "sloppipe.example.test" }), off, PUBLIC),
		).toMatchObject({ allow: false, status: 403 });
		expect(
			decideAccess(
				req({ forwardedHosts: ["sloppipe.example.test"] }),
				off,
				PUBLIC,
			),
		).toMatchObject({ allow: false });
		expect(
			decideAccess(req({ host: "attacker.example" }), on, PUBLIC),
		).toMatchObject({ allow: false, status: 403 });
	});

	it("never applies to other paths or methods", () => {
		for (const pathname of [
			"/api/file/content/x.md",
			"/inbox",
			"/_serverFn/abc",
			`/api/play/b/${ID}/index.html`,
			`/api/play/b/${ID}/~x.${"A".repeat(43)}/%2e%2e/%2e%2e/file/x`,
		])
			expect(decideAccess(req({ pathname }), on, PUBLIC)).toMatchObject({
				allow: true,
				needsSession: true,
			});
		expect(
			decideAccess(req({ method: "POST", origin: LAN }), on, PUBLIC),
		).toMatchObject({ needsSession: true });
		expect(decideAccess(req({ method: "POST" }), on, PUBLIC)).toMatchObject({
			allow: false,
			status: 403,
		});
		expect(decideAccess(req({ playGrant: false }), on, PUBLIC)).toMatchObject({
			needsSession: true,
		});
	});
});

describe("gate: play tokens at the request level", () => {
	const deps = () => {
		const hasSession = vi.fn(async () => false);
		return {
			settings: async () => on,
			hasSession,
			publicOrigin: PUBLIC,
			playSecret: SECRET,
		};
	};
	const get = (pathname: string, host = "192.168.1.50:3230") =>
		new Request(`http://internal${pathname}`, { headers: { host } });

	it("a valid token for this build is served without a session", async () => {
		const token = createPlayToken(SECRET, ID);
		const d = deps();
		expect(
			await gateRequest(get(`${playTokenPrefix(ID, token)}main.js`), d),
		).toBeNull();
		expect(
			await gateRequest(
				get(`${playTokenPrefix(ID, token)}main.js`, "sloppipe.example.test"),
				d,
			),
		).toBeNull();
		expect(d.hasSession).not.toHaveBeenCalled();
	});

	it("a token for another build, an expired token or no secret needs a session", async () => {
		const other = createPlayToken(SECRET, OTHER);
		expect(
			(await gateRequest(get(`/api/play/b/${ID}/~${other}/main.js`), deps()))
				?.status,
		).toBe(401);
		const old = createPlayToken(SECRET, ID, 60, Date.now() - 3600_000);
		expect(
			(await gateRequest(get(`${playTokenPrefix(ID, old)}main.js`), deps()))
				?.status,
		).toBe(401);
		const token = createPlayToken(SECRET, ID);
		const { playSecret: _unused, ...noSecret } = deps();
		expect(
			(await gateRequest(get(`${playTokenPrefix(ID, token)}main.js`), noSecret))
				?.status,
		).toBe(401);
	});
});
