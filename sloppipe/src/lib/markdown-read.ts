// Read-view helper: HTML comments (template prompts, "Derived from ..." notes)
// are part of the file but not of the page. The viewer shows raw HTML as text,
// so they are removed from what it renders. Only the rendered copy changes:
// the editor and the file bytes are never touched.

const COMMENT = String.raw`<!--[\s\S]*?-->`;
// Alternatives, leftmost first: an inline code span (kept), a comment that
// fills its own line(s) (removed with its line break), any other comment.
const PATTERN = new RegExp(
	String.raw`(\x60+)[\s\S]*?\1|^[ \t]*${COMMENT}[ \t]*(?:\r?\n|$)|${COMMENT}`,
	"gm",
);
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

function stripOutsideCode(text: string): string {
	return text.replace(PATTERN, (match, ticks?: string) => (ticks ? match : ""));
}

/** Remove HTML comments from markdown, leaving fenced and inline code alone.
 *  A `<!--` with no closing `-->` stays visible. */
export function stripHtmlComments(markdown: string): string {
	if (!markdown.includes("<!--")) return markdown;
	const lines = markdown.split("\n");
	const out: string[] = [];
	let prose: string[] = [];
	let fence: string | null = null;
	const flush = () => {
		if (prose.length) out.push(stripOutsideCode(prose.join("\n")));
		prose = [];
	};
	for (const line of lines) {
		if (fence) {
			out.push(line);
			const close = FENCE.exec(line);
			if (
				close?.[1] &&
				close[1][0] === fence[0] &&
				close[1].length >= fence.length &&
				line.trim() === close[1]
			)
				fence = null;
			continue;
		}
		const open = FENCE.exec(line);
		if (open?.[1]) {
			flush();
			fence = open[1];
			out.push(line);
			continue;
		}
		prose.push(line);
	}
	flush();
	return out.join("\n");
}
