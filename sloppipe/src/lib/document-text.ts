// Split a content file into its raw front-matter block and its body without
// touching a byte, so an editor can edit the body and put the file back
// together exactly (CONTENT.md section 2: the body is every byte after the
// closing `---` line's newline).

export interface DocumentText {
	/** `---\n...\n---\n` exactly as on disk, or "" when the file has no front matter. */
	head: string;
	body: string;
}

export function splitDocument(text: string): DocumentText {
	if (!text.startsWith("---\n")) return { head: "", body: text };
	let pos = 4;
	for (;;) {
		const nl = text.indexOf("\n", pos);
		const line = nl < 0 ? text.slice(pos) : text.slice(pos, nl);
		const next = nl < 0 ? text.length : nl + 1;
		if (line === "---")
			return { head: text.slice(0, next), body: text.slice(next) };
		if (nl < 0) return { head: "", body: text };
		pos = next;
	}
}

export function joinDocument(parts: DocumentText): string {
	return parts.head + parts.body;
}
