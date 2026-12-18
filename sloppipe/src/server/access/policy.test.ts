import { describe, expect, it } from "vitest";
import {
	type AccessRequest,
	type AccessSettings,
	decideAccess,
	forwardedHostsOf,
	normaliseOrigin,
} from "./policy";

// Security invariants (see policy.ts). Every combination of auth mode,
// host, method and path that matters is pinned here.

const LAN = "http://192.168.1.50:3230";
const TAILNET = "http://100.100.1.2:3230";
const PUBLIC = "https://sloppipe.example.test";

const off: AccessSettings = { authEnabled: false, lanOrigins: [LAN, TAILNET] };
const on: AccessSettings = { authEnabled: true, lanOrigins: [LAN, TAILNET] };

function req(overrides: Partial<AccessRequest> = {}): AccessRequest {
	return {
		method: "GET",
		pathname: "/inbox",
		host: "192.168.1.50:3230",
		forwardedHosts: [],
		origin: null,
		...overrides,
	};
}

const APP_PATHS = [
	"/",
	"/inbox",
	"/settings",
	"/_serverFn/abc",
	"/api/file/docs/x.md",
	"/view/x",
];
const LOGIN_PATHS = [
	"/login",
	"/api/auth/sign-in/social",
	"/api/auth/callback/pocket-id",
	"/api/auth/get-session",
];

describe("invariant 1: the public hostname never serves without a session", () => {
	for (const settings of [off, on]) {
		for (const path of [...APP_PATHS, ...LOGIN_PATHS, "/api/health"]) {
			for (const method of ["GET", "POST", "HEAD"]) {
				it(`auth ${settings.authEnabled ? "on" : "off"} ${method} ${path} via Host`, () => {
					const decision = decideAccess(
						req({
							method,
							pathname: path,
							host: "sloppipe.example.test",
							origin: method === "POST" ? PUBLIC : null,
						}),
						settings,
						PUBLIC,
					);
					if (!settings.authEnabled) {
						expect(decision.allow).toBe(false);
						return;
					}
					// auth on: allowed only with a session, except the login flow and health
					if (decision.allow && !decision.needsSession)
						expect([...LOGIN_PATHS, "/api/health"]).toContain(path);
				});
			}
		}
	}

	it("is refused with auth off even when the public host was put on the LAN list", () => {
		const settings = {
			authEnabled: false,
			lanOrigins: [LAN, PUBLIC, "http://sloppipe.example.test"],
		};
		expect(
			decideAccess(req({ host: "sloppipe.example.test" }), settings, PUBLIC)
				.allow,
		).toBe(false);
		expect(
			decideAccess(req({ host: "sloppipe.example.test:443" }), settings, PUBLIC)
				.allow,
		).toBe(false);
	});

	it("is detected through X-Forwarded-Host and Forwarded, even when Host is a LAN address", () => {
		for (const forwardedHosts of [
			["sloppipe.example.test"],
			["SLOPPIPE.example.test:443"],
		]) {
			expect(decideAccess(req({ forwardedHosts }), off, PUBLIC).allow).toBe(
				false,
			);
			const viaOn = decideAccess(req({ forwardedHosts }), on, PUBLIC);
			expect(viaOn).toMatchObject({ allow: true, needsSession: true });
		}
	});

	it("matches the hostname case-insensitively and with any port", () => {
		for (const host of [
			"SlopPipe.Example.Test",
			"sloppipe.example.test:8443",
		]) {
			expect(decideAccess(req({ host }), off, PUBLIC).allow).toBe(false);
			expect(decideAccess(req({ host }), on, PUBLIC)).toMatchObject({
				allow: true,
				needsSession: true,
			});
		}
	});
});

describe("invariant 2: auth off serves only allowlisted LAN hosts, mutations need an exact Origin", () => {
	it("serves an allowlisted LAN host without a session", () => {
		expect(decideAccess(req(), off, PUBLIC)).toMatchObject({
			allow: true,
			needsSession: false,
		});
		expect(
			decideAccess(req({ host: "100.100.1.2:3230" }), off, null),
		).toMatchObject({ allow: true, needsSession: false });
	});

	it.each([
		"evil.example.com",
		"192.168.1.50", // right IP, wrong port
		"192.168.1.50:3231",
		"192.168.1.51:3230",
		"localhost:3230",
		"192.168.1.50:3230.evil.com",
		"",
	])("refuses Host %s", (host) => {
		expect(decideAccess(req({ host }), off, PUBLIC).allow).toBe(false);
	});

	it("refuses a missing Host", () => {
		expect(decideAccess(req({ host: null }), off, PUBLIC).allow).toBe(false);
	});

	it("refuses an unknown forwarded host (someone else's proxy)", () => {
		expect(
			decideAccess(req({ forwardedHosts: ["evil.example.com"] }), off, PUBLIC)
				.allow,
		).toBe(false);
	});

	it("accepts a mutation only with an exact same-side allowed Origin", () => {
		const post = (origin: string | null, host = "192.168.1.50:3230") =>
			decideAccess(req({ method: "POST", host, origin }), off, PUBLIC);
		expect(post(LAN).allow).toBe(true);
		expect(post("http://192.168.1.50:3230/").allow).toBe(true); // trailing slash is the same origin
		expect(post(null).allow).toBe(false);
		expect(post("null").allow).toBe(false);
		expect(post("http://evil.example.com").allow).toBe(false);
		expect(post("https://192.168.1.50:3230").allow).toBe(false); // scheme differs
		expect(post("http://192.168.1.50:3231").allow).toBe(false); // port differs
		expect(post("http://192.168.1.50:3230.evil.com").allow).toBe(false);
		expect(post(PUBLIC).allow).toBe(false); // public origin cannot post to the LAN host
	});

	it.each(["POST", "PUT", "PATCH", "DELETE", "post"])(
		"%s is a mutation",
		(method) => {
			expect(
				decideAccess(req({ method, origin: null }), off, PUBLIC).allow,
			).toBe(false);
			expect(
				decideAccess(req({ method, origin: LAN }), off, PUBLIC).allow,
			).toBe(true);
		},
	);

	it("serves no-session login and health to LAN as well", () => {
		expect(decideAccess(req({ pathname: "/login" }), off, PUBLIC).allow).toBe(
			true,
		);
		expect(
			decideAccess(req({ pathname: "/api/health" }), off, PUBLIC).allow,
		).toBe(true);
	});
});

describe("invariant 3: auth on needs a session except login flow and health", () => {
	for (const path of APP_PATHS) {
		it(`requires a session for ${path} on LAN`, () => {
			expect(decideAccess(req({ pathname: path }), on, PUBLIC)).toMatchObject({
				allow: true,
				needsSession: true,
			});
		});
	}
	for (const path of [...LOGIN_PATHS, "/api/health"]) {
		it(`lets ${path} through without a session`, () => {
			expect(decideAccess(req({ pathname: path }), on, PUBLIC)).toMatchObject({
				allow: true,
				needsSession: false,
			});
		});
	}
	it("does not treat look-alike paths as the login flow", () => {
		for (const pathname of [
			"/loginx",
			"/api/authx",
			"/api/health/x",
			"/login/../settings",
			"/api/auth/../settings",
			"/api/auth/%2e%2e/settings",
			"/api/auth/..%2Fsettings",
			"/api/auth\\..\\settings",
		])
			expect(decideAccess(req({ pathname }), on, PUBLIC)).toMatchObject({
				needsSession: true,
			});
	});
	it("still refuses unknown hosts and origin-less mutations", () => {
		expect(
			decideAccess(req({ host: "evil.example.com" }), on, PUBLIC).allow,
		).toBe(false);
		expect(
			decideAccess(req({ method: "POST", origin: null }), on, PUBLIC).allow,
		).toBe(false);
		expect(
			decideAccess(
				req({ method: "POST", host: "sloppipe.example.test", origin: PUBLIC }),
				on,
				PUBLIC,
			),
		).toMatchObject({ allow: true, needsSession: true });
		expect(
			decideAccess(
				req({ method: "POST", host: "sloppipe.example.test", origin: LAN }),
				on,
				PUBLIC,
			).allow,
		).toBe(false);
	});
});

describe("helpers", () => {
	it("normalises origins strictly", () => {
		expect(normaliseOrigin("HTTP://192.168.1.50:3230/")).toBe(
			"http://192.168.1.50:3230",
		);
		expect(normaliseOrigin("https://a.test:443")).toBe("https://a.test");
		expect(normaliseOrigin("http://a.test/path")).toBeNull();
		expect(normaliseOrigin("http://user:pw@a.test")).toBeNull();
		expect(normaliseOrigin("javascript:alert(1)")).toBeNull();
		expect(normaliseOrigin("null")).toBeNull();
	});

	it("reads X-Forwarded-Host and Forwarded host", () => {
		const headers = new Headers({
			"x-forwarded-host": "a.test, b.test",
			forwarded: 'for=1.2.3.4;host="c.test";proto=https, host=d.test',
		});
		expect(forwardedHostsOf(headers)).toEqual([
			"a.test",
			"b.test",
			"c.test",
			"d.test",
		]);
	});
});
