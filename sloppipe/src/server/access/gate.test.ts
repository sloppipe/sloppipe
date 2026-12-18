import { describe, expect, it, vi } from "vitest";
import { type GateDeps, gateRequest } from "./gate";
import type { AccessSettings } from "./policy";

// Request-level checks of the same invariants: what an HTTP client gets back.

const LAN = "http://192.168.1.50:3230";
const PUBLIC = "https://sloppipe.example.test";

function deps(settings: AccessSettings, session: boolean) {
	const hasSession = vi.fn(async () => session);
	const value: GateDeps = {
		settings: async () => settings,
		hasSession,
		publicOrigin: PUBLIC,
	};
	return Object.assign(value, { hasSession });
}

function request(
	path: string,
	init: {
		method?: string;
		host?: string;
		origin?: string;
		accept?: string;
		xfh?: string;
	} = {},
) {
	const headers = new Headers({ host: init.host ?? "192.168.1.50:3230" });
	if (init.origin) headers.set("origin", init.origin);
	if (init.accept) headers.set("accept", init.accept);
	if (init.xfh) headers.set("x-forwarded-host", init.xfh);
	return new Request(`http://internal${path}`, {
		method: init.method ?? "GET",
		headers,
	});
}

const offLan = { authEnabled: false, lanOrigins: [LAN] };
const onLan = { authEnabled: true, lanOrigins: [LAN] };

describe("gateRequest", () => {
	it("auth off, LAN host: served without asking for a session", async () => {
		const d = deps(offLan, false);
		expect(await gateRequest(request("/inbox"), d)).toBeNull();
		expect(d.hasSession).not.toHaveBeenCalled();
	});

	it("auth off, forged public Host: 403 even with a session cookie", async () => {
		const response = await gateRequest(
			request("/inbox", { host: "sloppipe.example.test" }),
			deps(offLan, true),
		);
		expect(response?.status).toBe(403);
	});

	it("auth off, forged public X-Forwarded-Host behind a LAN Host: 403", async () => {
		const response = await gateRequest(
			request("/inbox", { xfh: "sloppipe.example.test" }),
			deps(offLan, true),
		);
		expect(response?.status).toBe(403);
	});

	it("auth off, unknown Host (DNS rebinding): 403", async () => {
		const response = await gateRequest(
			request("/inbox", { host: "attacker.example" }),
			deps(offLan, false),
		);
		expect(response?.status).toBe(403);
	});

	it("auth off, cross-origin or origin-less mutation: 403; exact origin: allowed", async () => {
		const cross = await gateRequest(
			request("/_serverFn/x", {
				method: "POST",
				origin: "http://evil.example",
			}),
			deps(offLan, false),
		);
		expect(cross?.status).toBe(403);
		const none = await gateRequest(
			request("/_serverFn/x", { method: "POST" }),
			deps(offLan, false),
		);
		expect(none?.status).toBe(403);
		const same = await gateRequest(
			request("/_serverFn/x", { method: "POST", origin: LAN }),
			deps(offLan, false),
		);
		expect(same).toBeNull();
	});

	it("auth on, public host without a session: page redirects to login, API gets 401", async () => {
		const page = await gateRequest(
			request("/settings?x=1", {
				host: "sloppipe.example.test",
				accept: "text/html",
			}),
			deps(onLan, false),
		);
		expect(page?.status).toBe(302);
		expect(page?.headers.get("location")).toBe(
			"/login?redirect=%2Fsettings%3Fx%3D1",
		);
		const api = await gateRequest(
			request("/api/file/docs/a.md", { host: "sloppipe.example.test" }),
			deps(onLan, false),
		);
		expect(api?.status).toBe(401);
	});

	it("auth on, public host with a session: served", async () => {
		const d = deps(onLan, true);
		expect(
			await gateRequest(
				request("/settings", { host: "sloppipe.example.test" }),
				d,
			),
		).toBeNull();
		expect(d.hasSession).toHaveBeenCalledOnce();
	});

	it("auth on, LAN host without a session: refused; login and health stay open", async () => {
		expect(
			(await gateRequest(request("/inbox"), deps(onLan, false)))?.status,
		).toBe(401);
		expect(
			await gateRequest(
				request("/login", { accept: "text/html" }),
				deps(onLan, false),
			),
		).toBeNull();
		expect(
			await gateRequest(request("/api/auth/get-session"), deps(onLan, false)),
		).toBeNull();
		expect(
			await gateRequest(request("/api/health"), deps(onLan, false)),
		).toBeNull();
	});

	it("auth off, public host: even the login page is refused", async () => {
		const response = await gateRequest(
			request("/login", { host: "sloppipe.example.test", accept: "text/html" }),
			deps(offLan, false),
		);
		expect(response?.status).toBe(403);
	});
});
