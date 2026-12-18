import { describe, expect, it } from "vitest";
import {
	type CaptureDeps,
	type CaptureDraft,
	captureIdea,
	captureText,
	parseLinks,
} from "./capture-flow";

const file = (name: string) => new File(["x"], name);
const draft = (patch: Partial<CaptureDraft> = {}): CaptureDraft => ({
	text: "A crab",
	title: "",
	tags: [],
	links: [],
	files: [],
	...patch,
});

function deps(overrides: Partial<CaptureDeps> = {}) {
	const calls: string[] = [];
	const value: CaptureDeps = {
		create: async (input) => {
			calls.push(`create:${input.text}${input.deferCommit ? ":deferred" : ""}`);
			return { ok: true, id: "20261217-a-crab" };
		},
		upload: async (id, f) => {
			calls.push(`upload:${id}:${f.name}`);
			return { file: `content/inbox/files/${id}/${f.name}` };
		},
		attach: async (id, files) => {
			calls.push(`attach:${id}:${files.length}`);
			return { ok: true };
		},
		...overrides,
	};
	return { value, calls };
}

describe("captureIdea", () => {
	it("creates, uploads each file to the new idea, then attaches them", async () => {
		const { value, calls } = deps();
		const result = await captureIdea(
			value,
			draft({ files: [file("a.png"), file("b.jpg")] }),
		);
		expect(result).toMatchObject({
			ok: true,
			id: "20261217-a-crab",
			failed: [],
		});
		expect(calls).toEqual([
			"create:A crab:deferred",
			"upload:20261217-a-crab:a.png",
			"upload:20261217-a-crab:b.jpg",
			"attach:20261217-a-crab:2",
		]);
	});
	it("text only: no upload, no attach", async () => {
		const { value, calls } = deps();
		await captureIdea(value, draft());
		expect(calls).toEqual(["create:A crab"]);
	});
	it("a refused upload is reported per file and the idea is still saved", async () => {
		const { value, calls } = deps({
			upload: async (id, f) => {
				if (f.name === "bad.svg") throw new Error("SVG is not accepted");
				return { file: `content/inbox/files/${id}/${f.name}` };
			},
		});
		const result = await captureIdea(
			value,
			draft({ files: [file("bad.svg"), file("ok.png")] }),
		);
		expect(result).toMatchObject({
			ok: true,
			attached: ["content/inbox/files/20261217-a-crab/ok.png"],
			failed: [{ name: "bad.svg", error: "SVG is not accepted" }],
		});
		expect(calls.at(-1)).toBe("attach:20261217-a-crab:1");
	});
	it("an attach failure still asks for the idea's commit once, with no files", async () => {
		const { value, calls } = deps({
			attach: async (id, files) => {
				calls.push(`attach:${id}:${files.length}`);
				return files.length
					? { ok: false, error: "changed on disk" }
					: { ok: true };
			},
		});
		await captureIdea(value, draft({ files: [file("a.png")] }));
		expect(calls.slice(-2)).toEqual([
			"attach:20261217-a-crab:1",
			"attach:20261217-a-crab:0",
		]);
	});
	it("when every upload fails nothing is attached", async () => {
		const { value, calls } = deps({
			upload: async () => {
				throw new Error("Network error");
			},
		});
		const result = await captureIdea(value, draft({ files: [file("a.png")] }));
		expect(result).toMatchObject({
			ok: true,
			attached: [],
			failed: [{ name: "a.png" }],
		});
		// The deferred idea still gets its one commit request.
		expect(calls.at(-1)).toBe("attach:20261217-a-crab:0");
	});
	it("an attach failure is reported, not thrown", async () => {
		const { value } = deps({
			attach: async () => ({ ok: false, error: "changed on disk" }),
		});
		const result = await captureIdea(value, draft({ files: [file("a.png")] }));
		expect(result).toMatchObject({ ok: true, attachError: "changed on disk" });
	});
	it("a refused create stops before any upload", async () => {
		const { value, calls } = deps({
			create: async () => ({ ok: false, error: "The idea text is empty" }),
		});
		const result = await captureIdea(value, draft({ files: [file("a.png")] }));
		expect(result).toEqual({ ok: false, error: "The idea text is empty" });
		expect(calls).toEqual([]);
	});
	it("nothing to save is refused up front", async () => {
		const { value, calls } = deps();
		expect(await captureIdea(value, draft({ text: "  " }))).toMatchObject({
			ok: false,
		});
		expect(calls).toEqual([]);
	});
});

describe("captureText and parseLinks", () => {
	it("falls back to the title, then the first file name", () => {
		expect(captureText(draft({ text: "", title: "Hook" }))).toBe("Hook");
		expect(
			captureText(draft({ text: "", files: [file("IMG_0042.jpg")] })),
		).toBe("IMG_0042");
		expect(captureText(draft({ text: "", files: [] }))).toBe("");
	});
	it("accepts http(s) links split on spaces, commas and lines; reports the rest", () => {
		expect(
			parseLinks("https://a.example/x, http://b.example\nhttps://a.example/x"),
		).toEqual({
			links: ["https://a.example/x", "http://b.example"],
			invalid: [],
		});
		expect(
			parseLinks("javascript:alert(1) ftp://x nope https://ok.example"),
		).toEqual({
			links: ["https://ok.example"],
			invalid: ["javascript:alert(1)", "ftp://x", "nope"],
		});
	});
});
