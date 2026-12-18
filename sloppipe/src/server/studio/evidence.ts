import { ContentPathError } from "../content/paths";
import { discover, resolveRunPath } from "./discover";
import { resolveStudioFile } from "./paths";

// Evidence links: a goal can point at a `result.json` or a capture. This maps
// such a repo-relative path to the studio build page that shows it, so other
// areas can link to evidence without knowing how builds are grouped. Read only;
// the same studio path rules as everything else the studio serves.

const IMAGE = /\.(png|gif|jpe?g|webp)$/i;

export const buildPageUrl = (id: string): string => `/studio/build/${id}`;

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting them is the point
const FORBIDDEN = /[\u0000-\u001f\u007f\\]/;

function cleanInput(value: unknown): string | null {
	if (typeof value !== "string") return null;
	if (value.length === 0 || value.length > 1024 || FORBIDDEN.test(value))
		return null;
	const rel = value.replace(/^\.\//, "");
	if (rel.startsWith("/")) return null;
	if (rel.split("/").some((s) => s === "" || s === "." || s === ".."))
		return null;
	return rel;
}

const under = (path: string, dir: string) =>
	dir !== "" && path.startsWith(`${dir}/`);

/**
 * `/studio/build/<id>` for the build whose run or captures hold `path`
 * (a `result.json`, or a capture image listed by a run or stored under a run
 * or game folder), or null when the path is unsafe, not served by the studio,
 * missing on disk, or belongs to no build.
 */
export async function evidenceBuildUrl(
	root: string,
	path: unknown,
): Promise<string | null> {
	const rel = cleanInput(path);
	if (!rel) return null;
	const isResult = rel.endsWith("/result.json");
	if (!isResult && !IMAGE.test(rel)) return null;
	try {
		await resolveStudioFile(root, rel);
	} catch (error) {
		if (error instanceof ContentPathError) return null;
		throw error;
	}
	const found = await discover(root);
	let best: { id: string; score: number } | null = null;
	const offer = (id: string, score: number) => {
		if (!best || score > best.score) best = { id, score };
	};
	for (const group of found.groups.values()) {
		for (const run of group.runs) {
			if (run.path === rel) return buildPageUrl(group.id);
			if (isResult) continue;
			if (Array.isArray(run.data.captures)) {
				for (const listed of run.data.captures) {
					const hit = await resolveRunPath(root, run, listed);
					if (hit?.rel === rel) return buildPageUrl(group.id);
				}
			}
			if (under(rel, run.dir)) offer(group.id, run.dir.length);
		}
		if (!isResult && under(rel, group.gameDir))
			offer(group.id, group.gameDir.length);
	}
	const match = best as { id: string; score: number } | null;
	return match ? buildPageUrl(match.id) : null;
}
