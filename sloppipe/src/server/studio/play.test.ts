import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ContentPathError } from "../content/paths";
import { clearDiscoveryCache } from "./discover";
import { type Fixture, makeFixture } from "./fixture";
import { handlePlay } from "./handlers.server";
import { playContentType } from "./mime";
import {
	playCsp,
	playHeaders,
	playId,
	requestOrigin,
	resolvePlayFile,
} from "./play";
import { parseRange } from "./serve";

const BUILD = ".cache/scratch/phaser-selftest/with space/kindle/dist";
let fx: Fixture;
beforeAll(async () => {
	fx = await makeFixture();
	clearDiscoveryCache();
});
afterAll(async () => {
	await rm(fx.base, { recursive: true, force: true });
});

const code = async (promise: Promise<unknown>) => {
	try {
		await promise;
		return "ok";
	} catch (error) {
		return error instanceof ContentPathError ? error.code : "other";
	}
};

describe("resolvePlayFile: containment", () => {
	it("serves the index and files in a folder with spaces", async () => {
		expect((await resolvePlayFile(fx.root, BUILD, "")).rel).toBe(
			`${BUILD}/index.html`,
		);
		expect(
			(await resolvePlayFile(fx.root, BUILD, "assets/app.js")).contentType,
		).toContain("text/javascript");
		expect(
			(await resolvePlayFile(fx.root, BUILD, "assets/level one.glb"))
				.contentType,
		).toBe("model/gltf-binary");
	});

	it("refuses traversal in every spelling", async () => {
		for (const rest of [
			"../index.html",
			"assets/../../game.json",
			"..",
			"assets//app.js",
			"./assets/app.js",
			"assets\\app.js",
			"assets/app.js\0",
			"%2e%2e/game.json",
		]) {
			const result = await code(resolvePlayFile(fx.root, BUILD, rest));
			expect(["invalid", "not-found"], rest).toContain(result);
		}
		expect(await code(resolvePlayFile(fx.root, BUILD, "../game.json"))).toBe(
			"invalid",
		);
	});

	it("refuses dot files and files in dot folders", async () => {
		expect(await code(resolvePlayFile(fx.root, BUILD, ".hidden"))).toBe(
			"invalid",
		);
	});

	it("refuses a symlinked file or folder that leaves the build", async () => {
		expect(await code(resolvePlayFile(fx.root, BUILD, "leak.txt"))).toBe(
			"escape",
		);
		expect(
			await code(resolvePlayFile(fx.root, BUILD, "assets/escape/secret.txt")),
		).toBe("escape");
	});

	it("refuses a symlink to a sibling file inside the repo but outside the build", async () => {
		await symlink(
			join(
				fx.root,
				".cache/scratch/phaser-selftest/with space/kindle/game.json",
			),
			join(fx.root, BUILD, "game-link.json"),
		);
		expect(await code(resolvePlayFile(fx.root, BUILD, "game-link.json"))).toBe(
			"escape",
		);
	});

	it("refuses a build folder that is a symlink out of the allowed trees", async () => {
		await symlink(fx.outside, join(fx.root, ".cache/scratch/evil-dist"));
		await writeFile(join(fx.outside, "index.html"), "x");
		expect(
			await code(resolvePlayFile(fx.root, ".cache/scratch/evil-dist", "")),
		).toBe("escape");
		await mkdir(join(fx.root, ".cache/kits/other"), { recursive: true });
		await writeFile(join(fx.root, ".cache/kits/other/index.html"), "x");
		expect(await code(resolvePlayFile(fx.root, ".cache/kits/other", ""))).toBe(
			"escape",
		);
	});

	it("404s a missing file and refuses a directory", async () => {
		expect(await code(resolvePlayFile(fx.root, BUILD, "nope.js"))).toBe(
			"not-found",
		);
		expect(await code(resolvePlayFile(fx.root, BUILD, "assets"))).toBe(
			"not-file",
		);
	});
});

describe("headers", () => {
	const id = playId(BUILD);
	const origin = "http://192.0.2.10:3230";

	it("confines the build to its own folder and sandboxes it", () => {
		const csp = playCsp(id, origin);
		const own = `${origin}/api/play/b/${id}/`;
		expect(csp).toContain("default-src 'none'");
		expect(csp).toContain(`connect-src ${own} data: blob:`);
		expect(csp).toContain(`script-src ${own}`);
		expect(csp).toContain("sandbox allow-scripts allow-pointer-lock");
		expect(csp).not.toContain("allow-same-origin");
		expect(csp).toContain("frame-ancestors 'self'");
		expect(csp).toContain("object-src 'none'");
		expect(csp).toContain("form-action 'none'");
		// No broad network source anywhere.
		expect(csp).not.toMatch(/\bhttps?:(?!\/\/)/);
		expect(csp).not.toContain("*");
		expect(csp.match(/'self'/g)).toEqual(["'self'"]); // only frame-ancestors
	});

	it("falls back to 'self' when the host looks odd", () => {
		expect(requestOrigin(new Headers({ host: "a b" }), "http://x/")).toBeNull();
		expect(
			requestOrigin(new Headers({ host: "evil.example/x" }), "http://x/"),
		).toBeNull();
		expect(playCsp(id, null)).toContain("connect-src 'self'");
	});

	it("takes scheme from the forwarded proto and host from the request", () => {
		expect(
			requestOrigin(
				new Headers({ host: "Lan.Example:3230", "x-forwarded-proto": "https" }),
				"http://x/",
			),
		).toBe("https://lan.example:3230");
		expect(
			requestOrigin(new Headers({ host: "[::1]:3230" }), "http://x/"),
		).toBe("http://[::1]:3230");
	});

	it("has nosniff, no cookies and a typed body", () => {
		const headers = playHeaders({
			id,
			origin,
			contentType: "text/html; charset=utf-8",
			bytes: 3,
		});
		expect(headers["x-content-type-options"]).toBe("nosniff");
		expect(headers["referrer-policy"]).toBe("no-referrer");
		expect(Object.keys(headers).map((h) => h.toLowerCase())).not.toContain(
			"set-cookie",
		);
		expect(headers["access-control-allow-origin"]).toBe("*");
	});

	it("types wasm, models, audio and fonts", () => {
		expect(playContentType("a/b.wasm")).toBe("application/wasm");
		expect(playContentType("m.glb")).toBe("model/gltf-binary");
		expect(playContentType("s.ogg")).toBe("audio/ogg");
		expect(playContentType("s.mp3")).toBe("audio/mpeg");
		expect(playContentType("s.wav")).toBe("audio/wav");
		expect(playContentType("f.woff2")).toBe("font/woff2");
		expect(playContentType("x.unknown")).toBe("application/octet-stream");
		expect(playContentType("noext")).toBe("application/octet-stream");
	});
});

describe("range requests", () => {
	it("parses a single range and refuses nonsense", () => {
		expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
		expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
		expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
		expect(parseRange("bytes=0-999", 100)).toEqual({ start: 0, end: 99 });
		expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
		expect(parseRange("bytes=0-1,5-6", 100)).toBeNull();
		expect(parseRange(null, 100)).toBeNull();
	});
});

describe("the route handler", () => {
	const id = playId(BUILD);
	const get = (path: string, init: RequestInit = {}) =>
		handlePlay(
			new Request(`http://192.0.2.10:3230/api/play/${path}`, {
				headers: { host: "192.0.2.10:3230", ...(init.headers as object) },
				method: init.method ?? "GET",
			}),
			fx.root,
			path,
		);

	it("serves a build file with the sandbox CSP and no cookie", async () => {
		const response = await get(`b/${id}/index.html`);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-security-policy")).toContain(
			"sandbox allow-scripts allow-pointer-lock",
		);
		expect(response.headers.get("content-type")).toContain("text/html");
		expect(response.headers.has("set-cookie")).toBe(false);
		expect(await response.text()).toContain("<title>k</title>");
	});

	it("serves wasm with its type, and ranges", async () => {
		const wasm = await get(`b/${id}/assets/engine.wasm`);
		expect(wasm.headers.get("content-type")).toBe("application/wasm");
		const part = await get(`b/${id}/assets/app.js`, {
			headers: { range: "bytes=0-6" },
		});
		expect(part.status).toBe(206);
		expect(part.headers.get("content-range")).toBe("bytes 0-6/14");
		expect(await part.text()).toBe("console");
	});

	it("redirects the bare id and serves the index for a trailing slash", async () => {
		expect((await get(`b/${id}`)).status).toBe(308);
		expect((await get(`b/${id}/`)).status).toBe(200);
	});

	it("404s unknown ids and malformed ids, refuses escapes, and only allows GET/HEAD", async () => {
		expect((await get("b/0000000000000000/index.html")).status).toBe(404);
		expect((await get("b/../index.html")).status).toBe(404);
		expect((await get(`b/${id}/leak.txt`)).status).toBe(403);
		expect((await get(`b/${id}/../game.json`)).status).toBe(403);
		expect((await get(`b/${id}/index.html`, { method: "POST" })).status).toBe(
			405,
		);
		expect((await get(`b/${id}/index.html`, { method: "HEAD" })).status).toBe(
			200,
		);
		expect((await get("x/y")).status).toBe(404);
	});

	it("serves studio files only from the studio paths", async () => {
		const ok = await get(
			"f/.cache/scratch/phaser-selftest/run-a/captures/title.png",
		);
		expect(ok.status).toBe(200);
		expect(ok.headers.get("content-type")).toBe("image/png");
		expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
		expect((await get("f/.cache/kits/phaser/node/bin/node")).status).toBe(403);
		expect((await get("f/.cache/scratch/phaser-selftest/.env")).status).toBe(
			403,
		);
		expect((await get("f/.cache/scratch/link-out/secret.txt")).status).toBe(
			403,
		);
		expect(
			(
				await get(
					"f/.cache/scratch/gameboy-selftest/my games/pocket/build/out/pocket-gbc.gbc",
				)
			).status,
		).toBe(200);
		const rom = await get("f/games/crab-fix/dist/CrabFix.nes?download=1");
		expect(rom.status).toBe(404); // the query string is not part of the splat
		const download = await handlePlay(
			new Request(
				"http://192.0.2.10:3230/api/play/f/games/crab-fix/dist/CrabFix.nes?download=1",
			),
			fx.root,
			"f/games/crab-fix/dist/CrabFix.nes",
		);
		expect(download.headers.get("content-disposition")).toContain("attachment");
	});
});
