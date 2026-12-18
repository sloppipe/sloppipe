// Pure text operations behind the markdown editor's toolbar. Each takes the
// text and the selection and returns the new text and selection, so the
// editor never rewrites anything the owner did not touch.

export interface TextState {
	text: string;
	start: number;
	end: number;
}

export type FormatKind =
	| "bold"
	| "italic"
	| "code"
	| "link"
	| "heading"
	| "bullet"
	| "number"
	| "task"
	| "quote";

function wrap(
	state: TextState,
	before: string,
	after: string,
	placeholder: string,
): TextState {
	const selected = state.text.slice(state.start, state.end);
	const inner = selected || placeholder;
	const surrounded =
		state.text.slice(state.start - before.length, state.start) === before &&
		state.text.slice(state.end, state.end + after.length) === after;
	if (selected && surrounded)
		return {
			text:
				state.text.slice(0, state.start - before.length) +
				selected +
				state.text.slice(state.end + after.length),
			start: state.start - before.length,
			end: state.end - before.length,
		};
	const text =
		state.text.slice(0, state.start) +
		before +
		inner +
		after +
		state.text.slice(state.end);
	return {
		text,
		start: state.start + before.length,
		end: state.start + before.length + inner.length,
	};
}

/** Start and end offsets of the full lines the selection touches. */
function lineSpan(state: TextState): [number, number] {
	const start = state.text.lastIndexOf("\n", state.start - 1) + 1;
	const nl = state.text.indexOf(
		"\n",
		Math.max(state.end - (state.end > state.start ? 1 : 0), state.start),
	);
	return [start, nl === -1 ? state.text.length : nl];
}

const PREFIX: Record<string, RegExp> = {
	heading: /^#{1,6} /,
	bullet: /^[-*+] /,
	number: /^\d+\. /,
	task: /^[-*+] \[[ xX]\] /,
	quote: /^> ?/,
};

function prefixLines(state: TextState, kind: keyof typeof PREFIX): TextState {
	const [from, to] = lineSpan(state);
	const block = state.text.slice(from, to).split("\n");
	const pattern = PREFIX[kind] as RegExp;
	const all = block.every((line) => line === "" || pattern.test(line));
	const next = block.map((line, index) => {
		if (all) return line.replace(pattern, "");
		if (line === "" && block.length > 1) return line;
		const bare = line
			.replace(PREFIX.task as RegExp, "")
			.replace(/^([-*+] |\d+\. |#{1,6} |> ?)/, "");
		const lead =
			kind === "heading"
				? "## "
				: kind === "bullet"
					? "- "
					: kind === "number"
						? `${index + 1}. `
						: kind === "task"
							? "- [ ] "
							: "> ";
		return lead + bare;
	});
	const replaced = next.join("\n");
	const text = state.text.slice(0, from) + replaced + state.text.slice(to);
	return { text, start: from, end: from + replaced.length };
}

export function applyFormat(state: TextState, kind: FormatKind): TextState {
	switch (kind) {
		case "bold":
			return wrap(state, "**", "**", "bold");
		case "italic":
			return wrap(state, "_", "_", "italic");
		case "code":
			return state.text.slice(state.start, state.end).includes("\n")
				? wrap(state, "```\n", "\n```", "")
				: wrap(state, "`", "`", "code");
		case "link": {
			const selected = state.text.slice(state.start, state.end);
			const isUrl = /^https?:\/\/\S+$/.test(selected);
			const label = isUrl ? "link" : selected || "link";
			const url = isUrl ? selected : "https://";
			const insert = `[${label}](${url})`;
			const text =
				state.text.slice(0, state.start) + insert + state.text.slice(state.end);
			const urlStart = state.start + label.length + 3;
			return isUrl
				? { text, start: state.start + 1, end: state.start + 1 + label.length }
				: { text, start: urlStart, end: urlStart + url.length };
		}
		default:
			return prefixLines(state, kind);
	}
}

/** Continue a list on Enter: returns the new state, or null to let the textarea handle it. */
export function continueList(state: TextState): TextState | null {
	if (state.start !== state.end) return null;
	const lineStart = state.text.lastIndexOf("\n", state.start - 1) + 1;
	const line = state.text.slice(lineStart, state.start);
	const match = /^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)\. |> )/.exec(line);
	if (!match) return null;
	const [lead = "", indent = "", marker = "", number] = match;
	if (line === lead) {
		// Empty item: end the list.
		const text = state.text.slice(0, lineStart) + state.text.slice(state.start);
		return { text, start: lineStart, end: lineStart };
	}
	const nextMarker = number
		? `${Number(number) + 1}. `
		: marker.replace(/\[[xX]\]/, "[ ]");
	const insert = `\n${indent}${nextMarker}`;
	const text =
		state.text.slice(0, state.start) + insert + state.text.slice(state.end);
	const at = state.start + insert.length;
	return { text, start: at, end: at };
}
