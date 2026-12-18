import { rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { gateRequest } from "../access/gate";
import { createPlayToken, playTokenPrefix } from "../access/play-token";
import { clearDiscoveryCache } from "./discover";
import { type Fixture, makeFixture } from "./fixture";
import { handlePlay } from "./handlers.server";
import { playCsp, playId } from "./play";

// A signed-in session is not available to the sandboxed play frame, so with
// login on its requests must pass the gate on the token alone and then be
// served by the play handler; nothing else may be reachable with it.

const SECRET = "s".repeat(48);
const LAN = "http://192.0.2.10:3230";
const HOST = "192.0.2.10:3230";
const BUILD = ".cache/scratch/phaser-selftest/with space/kindle/dist";

let fx: Fixture;
beforeAll(async () => {
	fx = await makeFixture();
	clearDiscoveryCache();
});
afterAll(async () => {
	await rm(fx.base, { recursive: true, force: true });
});

const id = playId(BUILD);
const other = "0123456789abcdef";

function deps(authEnabled: boolean) {
	const hasSession = vi.fn(async () => false);
	return {
		settings: async () => ({ authEnabled, lanOrigins: [LAN] }),
		hasSession,
		publicOrigin: "https://sloppipe.example.test",
		playSecret: SECRET,
	};
}

/** The whole path a browser frame would use: gate first, then the route handler. */
async function frame(path: string, authEnabled = true, method = "GET") {
	const request = new Request(`http://internal${path}`, {
		method,
		headers: { host: HOST },
	});
	const refused = await gateRequest(request, deps(authEnabled));
	if (refused) return refused;
	const splat = decodeURIComponent(path.replace(/^\/api\/play\//, ""));
	return handlePlay(request, fx.root, splat);
}

const token = (forId = id, ttl?: number, now?: number) =>
	createPlayToken(SECRET, forId, ttl, now);

describe("play frame with login on and no session", () => {
	it("serves the build's files under a valid token", async () => {
		const prefix = playTokenPrefix(id, token());
		const index = await frame(`${prefix}index.html`);
		expect(index.status).toBe(200);
		expect(await index.text()).toContain("<title>k</title>");
		expect(index.headers.get("content-security-policy")).toContain(
			"sandbox allow-scripts allow-pointer-lock",
		);
		expect(index.headers.has("set-cookie")).toBe(false);
		expect((await frame(prefix)).status).toBe(200); // the bare folder is the index
		const wasm = await frame(`${prefix}assets/engine.wasm`);
		expect(wasm.headers.get("content-type")).toBe("application/wasm");
		const spaced = await frame(`${prefix}assets/level%20one.glb`);
		expect(spaced.status).toBe(200);
		expect(await spaced.text()).toBe("glb");
		expect((await frame(`${prefix}index.html`, true, "HEAD")).status).toBe(200);
	});

	it("redirects the token folder without a slash (the gate only grants the slash form)", async () => {
		const t = token();
		expect((await frame(`/api/play/b/${id}/~${t}`)).status).toBe(401);
		const response = await frame(`/api/play/b/${id}/~${t}`, false);
		expect(response.status).toBe(308);
		expect(response.headers.get("location")).toBe(playTokenPrefix(id, t));
	});

	it("refuses the same files without a token", async () => {
		const response = await frame(`/api/play/b/${id}/index.html`);
		expect(response.status).toBe(401);
		expect((await frame(`/api/play/b/${id}/`)).status).toBe(401);
	});

	it("refuses a token minted for another build", async () => {
		const response = await frame(
			`/api/play/b/${id}/~${token(other)}/index.html`,
		);
		expect(response.status).toBe(401);
	});

	it("refuses an expired token and one signed with another secret", async () => {
		const old = createPlayToken(SECRET, id, 3600, Date.now() - 2 * 3600_000);
		expect((await frame(`/api/play/b/${id}/~${old}/index.html`)).status).toBe(
			401,
		);
		const forged = createPlayToken("x".repeat(48), id);
		expect(
			(await frame(`/api/play/b/${id}/~${forged}/index.html`)).status,
		).toBe(401);
		expect(
			(await frame(`/api/play/b/${id}/~${token().slice(0, -2)}/index.html`))
				.status,
		).toBe(401);
	});

	it("reaches nothing outside the build's own folder", async () => {
		const t = token();
		const prefix = playTokenPrefix(id, t);
		for (const path of [
			// other build, studio files, the app, uploads
			`/api/play/b/${other}/~${t}/index.html`,
			`/api/play/f/.cache/scratch/phaser-selftest/run-a/captures/title.png?x=~${t}`,
			`/api/play/f/~${t}/x`,
			`/api/file/content/games/x/notes.md?t=~${t}`,
			`/inbox?t=~${t}`,
			`/api/upload`,
			// traversal out of the token folder, in every spelling
			`${prefix}../game.json`,
			`${prefix}%2e%2e/game.json`,
			`${prefix}assets/..%2f..%2fgame.json`,
			`${prefix}assets/..%5c..%5cgame.json`,
			`/api/play/b/${id}/~${t}/../../kindle/game.json`,
		]) {
			const response = await frame(path);
			expect([401, 403, 404], path).toContain(response.status);
			expect(response.status, path).not.toBe(200);
		}
		// Symlinks inside the build still cannot leave it.
		expect((await frame(`${prefix}leak.txt`)).status).toBe(403);
		expect((await frame(`${prefix}assets/escape/secret.txt`)).status).toBe(403);
	});

	it("never lets a token write", async () => {
		const prefix = playTokenPrefix(id, token());
		for (const method of ["POST", "PUT", "DELETE"]) {
			const response = await frame(`${prefix}index.html`, true, method);
			expect([401, 403, 405]).toContain(response.status);
		}
	});

	it("does not make the public host usable with login off", async () => {
		const request = new Request(
			`http://internal${playTokenPrefix(id, token())}index.html`,
			{ headers: { host: "sloppipe.example.test" } },
		);
		const refused = await gateRequest(request, deps(false));
		expect(refused?.status).toBe(403);
	});
});

describe("play frame with login off", () => {
	it("serves with or without a token", async () => {
		expect((await frame(`/api/play/b/${id}/index.html`, false)).status).toBe(
			200,
		);
		expect(
			(await frame(`${playTokenPrefix(id, token())}index.html`, false)).status,
		).toBe(200);
	});
});

describe("the handler strips only well-formed tokens", () => {
	it("404s a tilde segment that is not a token path", async () => {
		const request = new Request(
			`http://${HOST}/api/play/b/${id}/~nope/index.html`,
		);
		expect(
			(await handlePlay(request, fx.root, `b/${id}/~nope/index.html`)).status,
		).toBe(404);
		expect((await handlePlay(request, fx.root, `b/${id}/~`)).status).toBe(404);
	});
});

describe("the build's CSP covers its token folder and nothing else", () => {
	// A CSP path source ending in `/` matches every URL path below it.
	const origin = "http://192.0.2.10:3230";
	const sources = (directive: string) =>
		playCsp(id, origin)
			.split("; ")
			.find((part) => part.startsWith(`${directive} `))
			?.split(" ")
			.slice(1) ?? [];
	const allowed = (url: string) =>
		sources("connect-src").some((source) =>
			source.endsWith("/") ? url.startsWith(source) : url === source,
		);

	it("allows the tokenised prefix and files below it", () => {
		const prefix = `${origin}${playTokenPrefix(id, token())}`;
		expect(allowed(`${prefix}assets/app.js`)).toBe(true);
		expect(allowed(prefix)).toBe(true);
	});

	it("allows no other build, studio file or app path", () => {
		expect(allowed(`${origin}${playTokenPrefix(other, token(other))}x`)).toBe(
			false,
		);
		expect(allowed(`${origin}/api/play/f/games/x/y.png`)).toBe(false);
		expect(allowed(`${origin}/api/file/anything`)).toBe(false);
		expect(allowed(`${origin}/inbox`)).toBe(false);
		expect(allowed(`https://example.net/api/play/b/${id}/x`)).toBe(false);
	});
});
