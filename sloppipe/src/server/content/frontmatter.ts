// Front matter and JSON formats from docs/sloppipe/CONTENT.md section 2:
//   ---
//   key: <JSON value on one line>
//   ---
//   body (every byte after the closing line's newline)
// Keys match [a-z][a-z0-9_]*, each at most once. JSON files are 2-space
// indented with a trailing newline, keys in the documented order.

export interface FrontMatterDocument {
	data: Record<string, unknown>;
	body: string;
	/** True when the file had a well-formed front matter block. */
	hasFrontMatter: boolean;
	/** Lines that did not follow the contract (reported, not fatal). */
	problems: string[];
}

const KEY = /^[a-z][a-z0-9_]*$/;

export function parseFrontMatter(text: string): FrontMatterDocument {
	if (!text.startsWith("---\n"))
		return { data: {}, body: text, hasFrontMatter: false, problems: [] };
	const close = text.indexOf("\n---\n", 3);
	const closeAtEnd = text.endsWith("\n---") ? text.length - 4 : -1;
	const end = close !== -1 ? close : closeAtEnd;
	if (end === -1)
		return {
			data: {},
			body: text,
			hasFrontMatter: false,
			problems: ["no closing ---"],
		};
	const block = text.slice(4, end);
	const body = close !== -1 ? text.slice(close + 5) : "";
	const data: Record<string, unknown> = {};
	const problems: string[] = [];
	for (const line of block.split("\n")) {
		if (line.trim() === "") continue;
		const colon = line.indexOf(": ");
		const key = colon > 0 ? line.slice(0, colon) : "";
		if (!KEY.test(key)) {
			problems.push(`bad line: ${line.slice(0, 60)}`);
			continue;
		}
		if (key in data) problems.push(`duplicate key: ${key}`);
		const raw = line.slice(colon + 2);
		try {
			data[key] = JSON.parse(raw) as unknown;
		} catch {
			problems.push(`value of ${key} is not JSON`);
			data[key] = raw;
		}
	}
	return { data, body, hasFrontMatter: true, problems };
}

/** Inverse of parseFrontMatter, in the contract format. Keys keep insertion order. */
export function serialiseFrontMatter(
	data: Record<string, unknown>,
	body: string,
): string {
	const lines = Object.entries(data)
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => {
			if (!KEY.test(key)) throw new Error(`Invalid front matter key: ${key}`);
			return `${key}: ${JSON.stringify(value)}`;
		});
	return `---\n${lines.join("\n")}${lines.length ? "\n" : ""}---\n${body}`;
}

/** A content JSON file: 2-space indent, trailing newline, non-ASCII as-is. */
export function formatContentJson(value: unknown): string {
	return `${JSON.stringify(value, null, 2)}\n`;
}

/** First `# heading` of a markdown body, if any. */
export function firstHeading(body: string): string | null {
	const match = /^#\s+(.+?)\s*#*\s*$/m.exec(body);
	return match?.[1] ?? null;
}
