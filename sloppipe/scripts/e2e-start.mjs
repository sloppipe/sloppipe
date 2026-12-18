// End-to-end proof of "idea to game" through the real UI in headless
// Chromium, with the real ./gametime CLI acting as the agent session, asserting
// on the files on disk (docs/sloppipe/CONTENT.md section 5, "Start request").
//
//   node scripts/e2e-start.mjs BASE_URL CONTENT_ROOT REQUEST_DIR [--shots DIR]
//
// The owner captures an idea, taps "Make it a game" with kit phaser and recipe
// platformer, lands on the new concept and sees the Start building card; then
// `./gametime brief` names the request, `./gametime new <slug>` (no flags)
// scaffolds games/<slug> with that kit and recipe, and after a reload the card
// is gone. With --shots it also captures the dialog and the card on a phone
// and a desktop, light and dark.
//
// Needs a scratch clone (marker `.sloppipe-e2e-scratch`, untracked, served by
// the app at BASE_URL) whose `.cache` links to the shared kit cache (the
// phaser starter and Chromium come from there). REQUEST_DIR is the app's
// COMMIT_REQUEST_DIR (the committer is not running, so requests accumulate).
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER = ".sloppipe-e2e-scratch";
const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shots = shotsAt >= 0 ? resolve(args.splice(shotsAt, 2)[1]) : null;
const [base, rootArg, requestArg] = args;
if (!base || !rootArg || !requestArg) {
	console.error(
		"usage: node scripts/e2e-start.mjs BASE_URL CONTENT_ROOT REQUEST_DIR [--shots DIR]",
	);
	process.exit(2);
}
const root = resolve(rootArg);
const requestDir = resolve(requestArg);
const fail = (message) => {
	console.error(`REFUSED: ${message}`);
	process.exit(2);
};
if (!existsSync(join(root, MARKER)))
	fail(`${root} has no ${MARKER}: only a scratch clone may be used`);
if (
	spawnSync("git", ["-C", root, "ls-files", "--error-unmatch", MARKER], {
		stdio: "ignore",
	}).status === 0
)
	fail(`${MARKER} is tracked by git`);
const nonce = randomBytes(16).toString("hex");
writeFileSync(join(root, MARKER), `scratch clone for SlopPipe e2e\n${nonce}\n`);
const echoed = await fetch(`${base}/api/file/${MARKER}`)
	.then((r) => (r.ok ? r.text() : ""))
	.catch(() => "");
if (!echoed.includes(nonce)) fail(`${base} does not serve ${root}`);

const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const kit = join(repoDir, ".cache/kits/phaser");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(kit, "ms-playwright");
const { chromium } = createRequire(import.meta.url)(
	process.env.SLOPPIPE_PLAYWRIGHT_CORE ??
		join(kit, "prime/platformer/node_modules/playwright-core"),
);

let current = "";
let passed = 0;
const check = (ok, what) => {
	if (!ok) throw new Error(`${current}: ${what}`);
	passed += 1;
	console.log(`PASS ${current}: ${what}`);
};
const read = (rel) => {
	try {
		return readFileSync(join(root, rel), "utf8");
	} catch {
		return null;
	}
};
const json = (rel) => {
	const text = read(rel);
	return text ? JSON.parse(text) : null;
};
async function until(what, test, ms = 20000) {
	const end = Date.now() + ms;
	for (;;) {
		const value = await test();
		if (value) return value;
		if (Date.now() > end) throw new Error(`${current}: timed out: ${what}`);
		await new Promise((done) => setTimeout(done, 150));
	}
}
function gametime(...cmd) {
	const out = spawnSync("./gametime", cmd, {
		cwd: root,
		encoding: "utf8",
		env: {
			...process.env,
			GAMETIME_AUTHOR: "agent:e2e",
			PYTHONDONTWRITEBYTECODE: "1",
		},
	});
	return { code: out.status, out: `${out.stdout}${out.stderr}` };
}
const requests = () => {
	const file = join(requestDir, "commit-request");
	if (!existsSync(file)) return { subjects: [], paths: [] };
	const data = JSON.parse(readFileSync(file, "utf8"));
	return {
		subjects: data.subjects ?? (data.subject ? [data.subject] : []),
		paths: data.paths ?? [],
	};
};

const run = Date.now().toString(36).slice(-5);
const slug = `reef-run-${run}`;
const viewports = {
	phone: { width: 390, height: 844, isMobile: true, hasTouch: true },
	desktop: { width: 1280, height: 860, isMobile: false, hasTouch: false },
};

const browser = await chromium.launch();
const errors = [];
const newPage = async (name, scheme) => {
	const vp = viewports[name];
	const context = await browser.newContext({
		viewport: { width: vp.width, height: vp.height },
		isMobile: vp.isMobile,
		hasTouch: vp.hasTouch,
		colorScheme: scheme,
		deviceScaleFactor: 1,
	});
	const page = await context.newPage();
	page.on("pageerror", (error) => errors.push(`${name}/${scheme}: ${error}`));
	return page;
};
const shot = async (page, name) => {
	if (!shots) return;
	await mkdir(shots, { recursive: true });
	await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
};
const dialog = (page) => page.locator("dialog[open]");

try {
	const page = await newPage("phone", "light");

	current = "capture";
	await page.goto(`${base}/inbox`, { waitUntil: "networkidle" });
	const capture = page.locator('section[aria-label="Capture an idea"]');
	await capture
		.getByLabel("Idea", { exact: true })
		.fill(`Reef run ${run}: a crab sprints along a reef at low tide`);
	await capture.getByLabel("Title", { exact: true }).fill(`Reef Run ${run}`);
	await capture.getByRole("button", { name: "Save", exact: true }).click();
	const ideaFile = await until("idea file", () =>
		(existsSync(join(root, "content/inbox"))
			? readdirSync(join(root, "content/inbox"))
			: []
		).find(
			(name) =>
				name.endsWith(".md") &&
				read(`content/inbox/${name}`)?.includes(`Reef Run ${run}`),
		),
	);
	const ideaId = ideaFile.replace(/\.md$/, "");
	check(true, `idea ${ideaId} captured`);

	current = "make it a game";
	await page.goto(`${base}/inbox/${ideaId}`, { waitUntil: "networkidle" });
	await page.getByRole("button", { name: "Make it a game" }).click();
	const sheet = dialog(page);
	await sheet.getByLabel("Slug", { exact: true }).fill(slug);
	await sheet.getByTestId("kit-phaser").click();
	check(
		(await sheet.getByTestId("kit-description").textContent())?.includes(
			"Phaser",
		) === true,
		"the picker shows the kit's one-line description",
	);
	await sheet.getByTestId("recipe-platformer").click();
	const before = requests().subjects.length;
	await sheet
		.getByRole("button", { name: "Make it a game", exact: true })
		.click();
	await page.waitForURL(`${base}/games/${slug}`);
	const settings = await until("settings with start", () =>
		json(`content/games/${slug}/settings.json`),
	);
	check(
		settings.start?.kit === "phaser" &&
			settings.start.recipe === "platformer" &&
			settings.start.target === null &&
			/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(settings.start.requested),
		"settings.json records the start request (phaser, platformer)",
	);
	check(
		read(`content/inbox/${ideaFile}`)?.includes(`concept: "${slug}"`) === true,
		"the idea is promoted to the concept",
	);
	check(
		json(`content/games/${slug}/baseline.json`)?.docs?.settings !== undefined,
		"the owner baseline records settings",
	);
	const added = requests().subjects.slice(before);
	check(
		added.length === 1 &&
			added[0] ===
				`docs(${slug}): add concept from idea ${ideaId}, start phaser/platformer`,
		`one commit request for the whole action (${added.join(" | ")})`,
	);
	check(gametime("validate").code === 0, "./gametime validate passes");
	check(gametime("plancheck", slug).code === 0, "./gametime plancheck passes");

	current = "card";
	const card = page.getByTestId("start-card");
	await card.waitFor();
	check(
		(await card.getByTestId("start-requested").count()) === 1,
		"the overview shows the Start building card with the request",
	);
	const cardText = (await card.textContent()) ?? "";
	check(
		cardText.includes(`./gametime new ${slug}`) &&
			cardText.includes(`start building ${slug}`),
		"the card shows the command and the sentence for an agent",
	);
	await page.goto(`${base}/games`, { waitUntil: "networkidle" });
	check(
		(
			await page
				.locator("article")
				.filter({ hasText: `Reef Run ${run}` })
				.getByTestId("card-start")
				.textContent()
		)?.includes("phaser") === true,
		"the Games list marks the concept as requested (phaser)",
	);
	await page.context().close();

	if (shots) {
		current = "screenshots";
		const other = gametime(
			"idea",
			`Tide pool ${run}: a hermit crab trades shells`,
			"--title",
			`Tide Pool ${run}`,
			"--author",
			"owner",
			"--json",
		);
		const otherId = JSON.parse(other.out).id;
		for (const name of Object.keys(viewports))
			for (const scheme of ["light", "dark"]) {
				const p = await newPage(name, scheme);
				await p.goto(`${base}/inbox/${otherId}`, { waitUntil: "networkidle" });
				await p.getByRole("button", { name: "Make it a game" }).click();
				const d = dialog(p);
				await d.getByTestId("kit-phaser").click();
				await d.getByTestId("recipe-platformer").click();
				await shot(p, `dialog-${name}-${scheme}`);
				await d.getByRole("button", { name: "Cancel", exact: true }).click();
				await p.goto(`${base}/games/${slug}`, { waitUntil: "networkidle" });
				await p.getByTestId("start-card").waitFor();
				await shot(p, `card-${name}-${scheme}`);
				await p.goto(`${base}/games`, { waitUntil: "networkidle" });
				await shot(p, `games-${name}-${scheme}`);
				await p.context().close();
			}
		check(true, "dialog, card and games list captured");
	}

	current = "agent";
	const brief = gametime("brief");
	check(
		brief.code === 0 &&
			brief.out.includes(
				`Start requests from the owner: ${slug} -> kit phaser, recipe platformer`,
			),
		"./gametime brief names the start request",
	);
	const made = gametime("new", slug);
	check(
		made.code === 0 &&
			made.out.includes("using the owner's start request (kit phaser"),
		`./gametime new ${slug} used the request (${made.out.trim().split("\n").at(-1)})`,
	);
	const game = json(`games/${slug}/game.json`);
	check(
		game?.kit === "phaser" &&
			game.recipe === "platformer" &&
			game.target === "web",
		"games/<slug> scaffolded with phaser/web, recipe platformer",
	);
	check(
		!gametime("brief").out.includes(`${slug} -> kit`),
		"the brief no longer lists it",
	);

	current = "after";
	const after = await newPage("phone", "light");
	await after.goto(`${base}/games/${slug}`, { waitUntil: "networkidle" });
	await after.getByTestId("overview-facts").waitFor();
	check(
		(await after.getByTestId("start-card").count()) === 0,
		"the card is gone once the kit game exists",
	);
	check(
		((await after.getByTestId("overview-facts").textContent()) ?? "").includes(
			"game",
		),
		"the overview shows stage game",
	);
	await shot(after, "after-new-phone-light");
	await after.context().close();
	check(errors.length === 0, `no page errors (${errors.join("; ")})`);
} finally {
	await browser.close();
}
console.log(`e2e-start: ${passed} checks passed (slug ${slug})`);
