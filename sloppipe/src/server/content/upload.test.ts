import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { gateRequest } from "../access/gate";
import { MAX_REFERENCE_BYTES } from "./allowlist";
import { parseRange } from "./range";
import { makeScratch, removeScratch } from "./testing/scratch";
import {
	handleUpload,
	readLimitedFormData,
	sanitiseFileName,
	storeUpload,
	UploadError,
} from "./upload";

// Uploads write into the content tree from the network, so: caps, a type
// allowlist checked against the bytes, sanitised names that cannot leave the
// target folder, and the access gate's exact-origin rule (security invariant).

const PNG = Uint8Array.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
	0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89,
]);
const IDEA = "20261217-crab";

let root = "";
afterAll(() => removeScratch(root));

async function setup() {
	if (root) return root;
	root = await makeScratch("upload");
	await mkdir(join(root, "content/inbox"), { recursive: true });
	await writeFile(
		join(root, `content/inbox/${IDEA}.md`),
		'---\ntitle: "Crab"\n---\nx\n',
	);
	await mkdir(join(root, "content/games/crab"), { recursive: true });
	await writeFile(join(root, "content/games/crab/settings.json"), "{}\n");
	return root;
}

async function refusal(promise: Promise<unknown>) {
	const error = await promise.then(
		() => null,
		(caught: unknown) => caught,
	);
	expect(error).toBeInstanceOf(UploadError);
	return (error as UploadError).status;
}

describe("file names", () => {
	it("keeps only the base name and safe characters (CONTENT.md section 3)", () => {
		expect(sanitiseFileName("../../etc/passwd")).toBe("passwd");
		expect(sanitiseFileName("C:\\Users\\x\\sketch.png")).toBe("sketch.png");
		expect(sanitiseFileName("My Photo (1).JPG")).toBe("My-Photo-1-.JPG");
		expect(sanitiseFileName(".hidden.png")).toBe("hidden.png");
		expect(sanitiseFileName("-..-x.png")).toBe("x.png");
		expect(sanitiseFileName("ü.png")).toBe("png");
		expect(sanitiseFileName("")).toBe("file");
		expect(sanitiseFileName("..")).toBe("file");
		expect(sanitiseFileName(`${"a".repeat(200)}.png`)).toHaveLength(120);
	});
});

describe("storeUpload", () => {
	it("stores under the target's files/ folder with sha256 and a unique name", async () => {
		const at = await setup();
		const first = await storeUpload(at, {
			target: { kind: "idea", id: IDEA },
			filename: "Sketch 1.png",
			bytes: PNG,
		});
		expect(first).toMatchObject({
			file: `content/inbox/files/${IDEA}/Sketch-1.png`,
			bytes: PNG.byteLength,
			media_type: "image/png",
		});
		expect(first.sha256).toMatch(/^[0-9a-f]{64}$/);
		const second = await storeUpload(at, {
			target: { kind: "idea", id: IDEA },
			filename: "Sketch 1.png",
			bytes: PNG,
		});
		expect(second.file).toBe(`content/inbox/files/${IDEA}/Sketch-1-2.png`);
		const board = await storeUpload(at, {
			target: { kind: "moodboard", slug: "crab" },
			filename: "notes.txt",
			bytes: new TextEncoder().encode("plain text\n"),
		});
		expect(board.file).toBe("content/games/crab/moodboard/files/notes.txt");
		expect(await readFile(join(at, board.file), "utf8")).toBe("plain text\n");
	});

	it("refuses traversal, unknown targets and bad ids", async () => {
		const at = await setup();
		const bytes = PNG;
		expect(
			await refusal(
				storeUpload(at, {
					target: { kind: "idea", id: "../x" },
					filename: "a.png",
					bytes,
				}),
			),
		).toBe(400);
		expect(
			await refusal(
				storeUpload(at, {
					target: { kind: "moodboard", slug: "../../etc" },
					filename: "a.png",
					bytes,
				}),
			),
		).toBe(400);
		expect(
			await refusal(
				storeUpload(at, {
					target: { kind: "idea", id: "20261217-nope" },
					filename: "a.png",
					bytes,
				}),
			),
		).toBe(404);
		expect(
			await refusal(
				storeUpload(at, {
					target: { kind: "moodboard", slug: "nope" },
					filename: "a.png",
					bytes,
				}),
			),
		).toBe(404);
		const stored = await storeUpload(at, {
			target: { kind: "idea", id: IDEA },
			filename: "../../../gametime.png",
			bytes,
		});
		expect(stored.file).toBe(`content/inbox/files/${IDEA}/gametime.png`);
	});

	it("allows only listed types, and the bytes must not contradict the extension", async () => {
		const at = await setup();
		const target = { kind: "idea" as const, id: IDEA };
		for (const name of ["x.exe", "x.svg", "x.html", "x.js", "x", "x.sh"])
			expect(
				await refusal(
					storeUpload(at, {
						target,
						filename: name,
						bytes: new TextEncoder().encode("hi"),
					}),
				),
			).toBe(415);
		expect(
			await refusal(storeUpload(at, { target, filename: "x.txt", bytes: PNG })),
		).toBe(415);
		expect(
			await refusal(storeUpload(at, { target, filename: "x.pdf", bytes: PNG })),
		).toBe(415);
		expect(
			(
				await storeUpload(at, {
					target,
					filename: "x.jpg",
					bytes: Uint8Array.from([
						0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0,
					]),
				})
			).media_type,
		).toBe("image/jpeg");
		expect(
			await refusal(
				storeUpload(at, { target, filename: "x.png", bytes: new Uint8Array() }),
			),
		).toBe(400);
	});

	it("caps the size (allowlist MAX_REFERENCE_BYTES)", async () => {
		const at = await setup();
		const big = new Uint8Array(MAX_REFERENCE_BYTES + 1);
		expect(
			await refusal(
				storeUpload(at, {
					target: { kind: "idea", id: IDEA },
					filename: "big.txt",
					bytes: big,
				}),
			),
		).toBe(413);
		const files = await readdir(join(at, `content/inbox/files/${IDEA}`));
		expect(files).not.toContain("big.txt");
	});
});

describe("multipart request handling", () => {
	it("refuses a declared length over the cap before reading the body", async () => {
		let pulled = false;
		const body = new ReadableStream(
			{
				pull() {
					pulled = true;
				},
			},
			{ highWaterMark: 0 },
		);
		const request = new Request("http://x/api/upload", {
			method: "POST",
			headers: {
				"content-type": "multipart/form-data; boundary=x",
				"content-length": "2000",
			},
			body,
			duplex: "half",
		} as RequestInit & { duplex: "half" });
		expect(await refusal(readLimitedFormData(request, 1000))).toBe(413);
		expect(pulled).toBe(false);
	});

	it("stops reading a body without a length once it passes the cap", async () => {
		const chunk = new Uint8Array(400);
		let sent = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				sent += 1;
				if (sent > 100) controller.close();
				else controller.enqueue(chunk);
			},
		});
		const request = new Request("http://x/api/upload", {
			method: "POST",
			headers: { "content-type": "multipart/form-data; boundary=x" },
			body,
			duplex: "half",
		} as RequestInit & { duplex: "half" });
		expect(await refusal(readLimitedFormData(request, 1000))).toBe(413);
		expect(sent).toBeLessThan(10);
	});

	it("stores a posted file and answers with its metadata", async () => {
		const at = await setup();
		const form = new FormData();
		form.set("target", "moodboard");
		form.set("id", "crab");
		form.set("file", new File([PNG], "dusk.png", { type: "image/png" }));
		const stored: string[] = [];
		const response = await handleUpload(
			new Request("http://x/api/upload", { method: "POST", body: form }),
			{ root: at, afterStore: async (upload) => void stored.push(upload.file) },
		);
		expect(response.status).toBe(201);
		const body = (await response.json()) as { upload: { file: string } };
		expect(body.upload.file).toBe(
			"content/games/crab/moodboard/files/dusk.png",
		);
		expect(stored).toEqual([body.upload.file]);

		const bad = new FormData();
		bad.set("target", "elsewhere");
		bad.set("id", "crab");
		bad.set("file", new File([PNG], "a.png"));
		expect(
			(
				await handleUpload(
					new Request("http://x/api/upload", { method: "POST", body: bad }),
					{ root: at },
				)
			).status,
		).toBe(400);
		expect(
			(
				await handleUpload(
					new Request("http://x/api/upload", {
						method: "POST",
						body: "x",
						headers: { "content-type": "text/plain" },
					}),
					{ root: at },
				)
			).status,
		).toBe(415);
	});
});

describe("the access gate covers uploads", () => {
	const LAN = "http://192.168.1.50:3230";
	const deps = (authEnabled: boolean) => ({
		settings: async () => ({ authEnabled, lanOrigins: [LAN] }),
		hasSession: async () => false,
		publicOrigin: "https://sloppipe.example.test",
	});
	const post = (headers: Record<string, string>) =>
		new Request("http://internal/api/upload", {
			method: "POST",
			headers: { host: "192.168.1.50:3230", ...headers },
		});

	it("refuses cross-origin, origin-less and public-host uploads with auth off", async () => {
		expect(
			(await gateRequest(post({ origin: "http://evil.example" }), deps(false)))
				?.status,
		).toBe(403);
		expect((await gateRequest(post({}), deps(false)))?.status).toBe(403);
		expect(
			(await gateRequest(post({ origin: `${LAN}.evil.example` }), deps(false)))
				?.status,
		).toBe(403);
		expect(
			(
				await gateRequest(
					post({
						host: "sloppipe.example.test",
						origin: "https://sloppipe.example.test",
					}),
					deps(false),
				)
			)?.status,
		).toBe(403);
	});

	it("lets an exact allowed origin through, and needs a session when auth is on", async () => {
		expect(await gateRequest(post({ origin: LAN }), deps(false))).toBeNull();
		expect((await gateRequest(post({ origin: LAN }), deps(true)))?.status).toBe(
			401,
		);
	});
});

describe("byte ranges for /api/file", () => {
	it("parses single ranges and refuses unsatisfiable ones", () => {
		expect(parseRange(null, 100)).toEqual({ kind: "full" });
		expect(parseRange("bytes=0-9", 100)).toEqual({
			kind: "partial",
			start: 0,
			end: 9,
		});
		expect(parseRange("bytes=90-", 100)).toEqual({
			kind: "partial",
			start: 90,
			end: 99,
		});
		expect(parseRange("bytes=-10", 100)).toEqual({
			kind: "partial",
			start: 90,
			end: 99,
		});
		expect(parseRange("bytes=50-500", 100)).toEqual({
			kind: "partial",
			start: 50,
			end: 99,
		});
		expect(parseRange("bytes=100-", 100)).toEqual({ kind: "unsatisfiable" });
		expect(parseRange("bytes=0-1,5-6", 100)).toEqual({ kind: "full" });
		expect(parseRange("items=0-1", 100)).toEqual({ kind: "full" });
		expect(parseRange("bytes=-0", 100)).toEqual({ kind: "unsatisfiable" });
	});
});
