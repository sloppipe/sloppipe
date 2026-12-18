// Minimal path globbing over repo-relative POSIX paths.
//   `*`  any characters except `/`
//   `**` any number of whole segments, including none
//   `?`  one character except `/`
// No braces, no character classes, no negation: the allowlists stay readable.

const cache = new Map<string, RegExp>();

function escapeChar(char: string): string {
	return /[\\^$.|+()[\]{}]/.test(char) ? `\\${char}` : char;
}

export function globToRegExp(glob: string): RegExp {
	const cached = cache.get(glob);
	if (cached) return cached;
	if (glob.startsWith("/") || glob.includes("\\"))
		throw new Error(`Glob must be repo-relative POSIX: ${glob}`);
	const segments = glob.split("/");
	let source = "^";
	segments.forEach((segment, index) => {
		const last = index === segments.length - 1;
		if (segment === "**") {
			// `a/**` matches `a/x/y`; `a/**/b` matches `a/b` and `a/x/b`.
			source += last ? ".+" : "(?:[^/]+/)*";
			return;
		}
		if (segment.includes("**"))
			throw new Error(`'**' must be a whole segment: ${glob}`);
		let part = "";
		for (const char of segment) {
			if (char === "*") part += "[^/]*";
			else if (char === "?") part += "[^/]";
			else part += escapeChar(char);
		}
		source += part + (last ? "" : "/");
	});
	source += "$";
	const regexp = new RegExp(source);
	cache.set(glob, regexp);
	return regexp;
}

export function matchesGlob(path: string, glob: string): boolean {
	return globToRegExp(glob).test(path);
}

export function matchesAny(path: string, globs: readonly string[]): boolean {
	return globs.some((glob) => matchesGlob(path, glob));
}
