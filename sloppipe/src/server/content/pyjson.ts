// Byte-compatible writers for the formats the reference CLI (`./gametime`,
// stdlib Python) produces, so a file the app writes is identical to the one
// the CLI would write for the same data:
//   - JSON files:   json.dumps(data, indent=2, ensure_ascii=False) + "\n"
//   - front matter: "key: " + json.dumps(value, ensure_ascii=False) per line
//     (compact form with ", " and ": " separators, unlike JSON.stringify)
// Use a Map where key order matters and keys could look like integers (JS
// objects move integer-like keys to the front; Python dicts never do).

export type JsonLike = unknown;

function scalar(value: unknown): string | undefined {
	if (value === null) return "null";
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "number") {
		if (!Number.isFinite(value))
			throw new Error("JSON cannot hold NaN or Infinity");
		return String(value);
	}
	// JSON.stringify escapes exactly what Python escapes with ensure_ascii=False:
	// ", \, and control characters below U+0020 (same short forms, lowercase hex).
	if (typeof value === "string") return JSON.stringify(value);
	return undefined;
}

function entriesOf(value: object): [string, unknown][] {
	if (value instanceof Map) return [...value.entries()] as [string, unknown][];
	return Object.entries(value).filter(([, v]) => v !== undefined);
}

/** Python `json.dumps(value, ensure_ascii=False)`: one line, ", " and ": ". */
export function pyDumps(value: JsonLike): string {
	const simple = scalar(value);
	if (simple !== undefined) return simple;
	if (Array.isArray(value))
		return `[${value.map((item) => pyDumps(item ?? null)).join(", ")}]`;
	if (value && typeof value === "object")
		return `{${entriesOf(value)
			.map(([key, item]) => `${JSON.stringify(key)}: ${pyDumps(item)}`)
			.join(", ")}}`;
	throw new Error(`Cannot serialise ${typeof value}`);
}

function indented(value: JsonLike, depth: number): string {
	const simple = scalar(value);
	if (simple !== undefined) return simple;
	const pad = "  ".repeat(depth + 1);
	const close = "  ".repeat(depth);
	if (Array.isArray(value)) {
		if (value.length === 0) return "[]";
		return `[\n${value.map((item) => pad + indented(item ?? null, depth + 1)).join(",\n")}\n${close}]`;
	}
	if (value && typeof value === "object") {
		const entries = entriesOf(value);
		if (entries.length === 0) return "{}";
		return `{\n${entries
			.map(
				([key, item]) =>
					`${pad}${JSON.stringify(key)}: ${indented(item, depth + 1)}`,
			)
			.join(",\n")}\n${close}}`;
	}
	throw new Error(`Cannot serialise ${typeof value}`);
}

/** The CLI's `dump_json`: 2-space indent, trailing newline, non-ASCII as-is. */
export function dumpContentJson(value: JsonLike): string {
	return `${indented(value, 0)}\n`;
}

const FM_LINE = /^([a-z][a-z0-9_]*): (.*)$/;

export type FrontMatter = Map<string, unknown>;

export type ParsedDocument =
	| { ok: true; meta: FrontMatter; body: string; frontMatterEnd: number }
	| { ok: false; error: string };

/**
 * The CLI's `parse_fm`, exactly: `---\n`, then `key: <JSON>` lines (blank
 * lines allowed), then a `---` line. The body is every byte after it.
 */
export function parseDocument(text: string): ParsedDocument {
	if (!text.startsWith("---\n"))
		return { ok: false, error: "must start with a '---' front-matter line" };
	const meta: FrontMatter = new Map();
	let pos = 4;
	for (;;) {
		const nl = text.indexOf("\n", pos);
		const line = nl < 0 ? text.slice(pos) : text.slice(pos, nl);
		const next = nl < 0 ? text.length : nl + 1;
		if (line === "---")
			return { ok: true, meta, body: text.slice(next), frontMatterEnd: next };
		if (nl < 0)
			return {
				ok: false,
				error: "front matter is not closed with a '---' line",
			};
		pos = next;
		if (!line.trim()) continue;
		const match = FM_LINE.exec(line);
		if (!match)
			return {
				ok: false,
				error: `bad front-matter line ${JSON.stringify(line.slice(0, 60))}`,
			};
		const [, key = "", raw = ""] = match;
		let value: unknown;
		try {
			value = JSON.parse(raw);
		} catch {
			return { ok: false, error: `front-matter ${key}: value is not JSON` };
		}
		if (meta.has(key))
			return { ok: false, error: `front-matter key ${key} appears twice` };
		meta.set(key, value);
	}
}

/** The CLI's `render_fm`. */
export function renderDocument(
	meta: FrontMatter | Record<string, unknown>,
	body: string,
): string {
	const entries =
		meta instanceof Map ? [...meta.entries()] : Object.entries(meta);
	const lines = entries
		.filter(([, value]) => value !== undefined)
		.map(([key, value]) => {
			if (!FM_LINE.test(`${key}: x`))
				throw new Error(`Invalid front matter key: ${key}`);
			return `${key}: ${pyDumps(value)}\n`;
		})
		.join("");
	return `---\n${lines}---\n${body}`;
}

function sameJson(a: unknown, b: unknown): boolean {
	return pyDumps(a ?? null) === pyDumps(b ?? null);
}

/**
 * Set or remove front-matter keys (undefined removes) and optionally replace
 * the body. Returns the original text, byte for byte, when nothing changes;
 * otherwise re-renders the whole block the way the CLI does (existing keys
 * keep their position, new keys go last).
 */
export function patchDocument(
	text: string,
	patch: Record<string, unknown>,
	body?: string,
): string {
	const parsed = parseDocument(text);
	if (!parsed.ok) throw new Error(parsed.error);
	const meta = new Map(parsed.meta);
	let changed = body !== undefined && body !== parsed.body;
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) {
			if (meta.has(key)) {
				meta.delete(key);
				changed = true;
			}
		} else if (!meta.has(key) || !sameJson(meta.get(key), value)) {
			meta.set(key, value);
			changed = true;
		}
	}
	if (!changed) return text;
	return renderDocument(meta, body ?? parsed.body);
}

/** Python `str.splitlines()` separators. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are the separators Python splits on
const LINE_BREAK = /\r\n|[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/;

/** CLI rule for a default title: first line of the stripped text, 80 code points. */
export function defaultTitle(text: string): string {
	const first = text.trim().split(LINE_BREAK)[0] ?? "";
	return Array.from(first).slice(0, 80).join("").trim();
}

/** Python `s.strip("\n")`. */
export function stripNewlines(text: string): string {
	return text.replace(/^\n+|\n+$/g, "");
}

/** ISO 8601 UTC, seconds precision, Z suffix (CONTENT.md section 2). */
export function isoSeconds(date: Date): string {
	return `${date.toISOString().slice(0, 19)}Z`;
}

/** UTC YYYYMMDD. */
export function compactDate(date: Date): string {
	return date.toISOString().slice(0, 10).replace(/-/g, "");
}
