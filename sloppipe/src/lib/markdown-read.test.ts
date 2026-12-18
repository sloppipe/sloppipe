import { describe, expect, it } from "vitest";
import { stripHtmlComments } from "./markdown-read";

describe("stripHtmlComments", () => {
	it("leaves text without comments untouched", () => {
		const text = "# Title\n\nBody with <b>tags</b>.\n";
		expect(stripHtmlComments(text)).toBe(text);
	});

	it("removes a comment that fills its own line, with the line", () => {
		expect(
			stripHtmlComments("<!-- Derived from docs/x.md -->\n# Title\n\nText\n"),
		).toBe("# Title\n\nText\n");
	});

	it("removes multi-line and inline comments", () => {
		expect(
			stripHtmlComments("a <!-- hidden --> b\n\n<!--\nprompt\nmore\n-->\nc\n"),
		).toBe("a  b\n\nc\n");
	});

	it("keeps comments inside fenced and inline code", () => {
		const text =
			"```html\n<!-- keep -->\n```\n\n~~~\n<!-- keep too -->\n~~~\n\n`<!-- inline -->` and <!-- gone -->\n";
		expect(stripHtmlComments(text)).toBe(
			"```html\n<!-- keep -->\n```\n\n~~~\n<!-- keep too -->\n~~~\n\n`<!-- inline -->` and \n",
		);
	});

	it("keeps an unclosed comment visible", () => {
		const text = "text <!-- never closed\nmore\n";
		expect(stripHtmlComments(text)).toBe(text);
	});

	it("resumes stripping after the fence closes", () => {
		expect(
			stripHtmlComments("````\n```\n<!-- k -->\n````\n<!-- x -->\nend\n"),
		).toBe("````\n```\n<!-- k -->\n````\nend\n");
	});
});
