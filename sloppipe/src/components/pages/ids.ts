// Page id helpers for the add-page form (CONTENT.md section 2: ids are
// lowercase letters, digits and dashes, at most 41 characters).

export const PAGE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,40}$/;
const RESERVED = new Set([
	"settings",
	"goals",
	"moodboard",
	"notes",
	"proposals",
	"baseline",
	"pages",
	"files",
]);

export function slugifyId(text: string): string {
	const trim = (value: string) => value.replace(/^-+|-+$/g, "");
	return trim(
		trim(text.toLowerCase().replace(/[^a-z0-9]+/g, "-")).slice(0, 40),
	);
}

/** The id a new page gets: an explicit one, else the template id when free, else from the title. */
export function suggestPageId(
	template: string,
	title: string,
	taken: ReadonlySet<string>,
): string {
	if (template !== "free" && !taken.has(template)) return template;
	const base = slugifyId(title) || (template === "free" ? "" : template);
	if (!base) return "";
	let candidate = base;
	for (let n = 2; taken.has(candidate) && n < 100; n += 1)
		candidate = `${base.slice(0, 38)}-${n}`;
	return candidate;
}

export function pageIdError(
	id: string,
	taken: ReadonlySet<string>,
): string | null {
	if (!PAGE_ID_PATTERN.test(id))
		return "Use lowercase letters, digits and dashes";
	if (RESERVED.has(id)) return "That id is reserved";
	if (taken.has(id)) return "A page with that id exists";
	return null;
}
