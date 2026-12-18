import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { listGames, listKits } from "../content/builds";

// What the owner may pick when asking for a game to be started (the "Make it
// a game" dialog and the concept's "Start building" card): every kit whose
// kit.json offers `new`, with its targets and recipes. Read-only, like the
// rest of the Studio. The CLI checks the same against kit.json
// (`./gametime validate`, `owner start`).

export interface KitChoice {
	kit: string;
	/** kit.json title: the kit's one-line description. */
	title: string;
	targets: { id: string; title: string | null }[];
	/** Recipe ids with the first heading of recipes/<id>.md when there is one. */
	recipes: { id: string; title: string | null }[];
	defaultTarget: string | null;
	defaultRecipe: string | null;
}

const RECIPE_ID = /^[a-z0-9][a-z0-9-]{0,40}$/;

async function recipeTitle(root: string, id: string): Promise<string | null> {
	if (!RECIPE_ID.test(id)) return null;
	try {
		const text = await readFile(join(root, "recipes", `${id}.md`), "utf8");
		const line = text.split("\n").find((l) => l.startsWith("#"));
		return line ? line.replace(/^#+\s*/, "").trim() || null : null;
	} catch {
		return null;
	}
}

export async function kitChoices(root: string): Promise<KitChoice[]> {
	const kits = await listKits(root);
	const titles = new Map<string, string | null>();
	const out: KitChoice[] = [];
	for (const kit of kits) {
		if (kit.error || !kit.capabilities.includes("new")) continue;
		if (!kit.targets.length) continue;
		const recipes = [];
		for (const id of kit.recipes) {
			if (!titles.has(id)) titles.set(id, await recipeTitle(root, id));
			recipes.push({ id, title: titles.get(id) ?? null });
		}
		let defaultRecipe: string | null = kit.recipes[0] ?? null;
		try {
			const raw = JSON.parse(
				await readFile(join(root, "platforms", kit.kit, "kit.json"), "utf8"),
			) as { default_recipe?: unknown };
			if (
				typeof raw.default_recipe === "string" &&
				kit.recipes.includes(raw.default_recipe)
			)
				defaultRecipe = raw.default_recipe;
		} catch {
			// listKits read it already; keep the first recipe
		}
		out.push({
			kit: kit.kit,
			title: kit.title,
			targets: kit.targets.map((t) => ({ id: t.id, title: t.title })),
			recipes,
			defaultTarget: kit.defaultTarget ?? kit.targets[0]?.id ?? null,
			defaultRecipe,
		});
	}
	return out;
}

/** Why a start request cannot be recorded as asked (null when the kits offer it). */
export function startProblem(
	choices: readonly KitChoice[],
	start: { kit: string; target: string | null; recipe: string | null },
): string | null {
	const kit = choices.find((choice) => choice.kit === start.kit);
	if (!kit) return `Unknown kit ${start.kit}`;
	if (start.target !== null && !kit.targets.some((t) => t.id === start.target))
		return `Kit ${kit.kit} has no target ${start.target}`;
	if (start.recipe !== null && !kit.recipes.some((r) => r.id === start.recipe))
		return `Kit ${kit.kit} has no recipe ${start.recipe}`;
	return null;
}

/** True when games/<slug> is a kit game already (a start request is then done). */
export async function isKitGame(root: string, slug: string): Promise<boolean> {
	return (await listGames(root)).some((game) => game.slug === slug);
}
