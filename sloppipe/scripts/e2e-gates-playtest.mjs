// End-to-end proof of milestone gates and the playtest loop through the real
// UI in headless Chromium, with the real ./gametime CLI acting as the agent,
// asserting on the files on disk (docs/sloppipe/CONTENT.md sections 5, 9b).
//
//   node scripts/e2e-gates-playtest.mjs BASE_URL CONTENT_ROOT REQUEST_DIR SLUG [--shots DIR]
//
// Needs a scratch clone (marker `.sloppipe-e2e-scratch`, untracked, served by
// the app at BASE_URL) holding a phaser game games/<SLUG> that was built and
// tested (`./gametime build SLUG && ./gametime test SLUG`) and no content
// entry for it yet. REQUEST_DIR is the app's COMMIT_REQUEST_DIR. Reuses the
// phaser kit's Playwright and Chromium, like scripts/screenshots.mjs.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	appendFileSync,
	existsSync,
	readdirSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MARKER = ".sloppipe-e2e-scratch";
const args = process.argv.slice(2);
const shotsAt = args.indexOf("--shots");
const shots = shotsAt >= 0 ? resolve(args.splice(shotsAt, 2)[1]) : null;
const [base, rootArg, requestArg, slug] = args;
if (!base || !rootArg || !requestArg || !slug) {
	console.error(
		"usage: node scripts/e2e-gates-playtest.mjs BASE_URL CONTENT_ROOT REQUEST_DIR SLUG [--shots DIR]",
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
if (existsSync(join(root, "content/games", slug)))
	fail(`content/games/${slug} exists already: start from a fresh clone`);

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
const gatesJson = () => JSON.parse(gametime("gates", slug, "--json").out);
const goalsPath = `content/games/${slug}/goals.json`;
const milestone = () =>
	JSON.parse(read(goalsPath) ?? "{}").milestones?.find((m) => m.id === "m1");
// The app coalesces pending commit requests into one file (subjects[] and
// paths[]); the committer is not running here, so they accumulate.
const requests = () => {
	const file = join(requestDir, "commit-request");
	if (!existsSync(file)) return { subjects: [], paths: [] };
	const data = JSON.parse(readFileSync(file, "utf8"));
	return {
		subjects: data.subjects ?? (data.subject ? [data.subject] : []),
		paths: data.paths ?? [],
	};
};
const shot = async (page, name) => {
	if (!shots) return;
	await mkdir(shots, { recursive: true });
	await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
};

const run = Date.now().toString(36).slice(-5);
const label = `friends, round ${run}`;
const resultRel = `.cache/scratch/phaser-test/${slug}/result.json`;
check(existsSync(join(root, resultRel)), `kit result ${resultRel} exists`);
const buildId = execFileSync(
	"python3",
	[
		"-c",
		"import importlib.machinery,importlib.util,sys\n" +
			"l=importlib.machinery.SourceFileLoader('gt',sys.argv[1]);s=importlib.util.spec_from_loader('gt',l);m=importlib.util.module_from_spec(s);l.exec_module(m)\n" +
			"print(m.build_id_for('phaser','web','games/'+sys.argv[2]))",
		join(root, "gametime"),
		slug,
	],
	{ encoding: "utf8" },
).trim();

const browser = await chromium.launch();
const errors = [];
try {
	const owner = await browser.newContext({
		viewport: { width: 1280, height: 900 },
	});
	const page = await owner.newPage();
	page.on("pageerror", (error) => errors.push(String(error)));
	page.on("dialog", (dialog) => dialog.accept());

	current = "entry";
	await page.goto(`${base}/games/${slug}`);
	await page.getByRole("button", { name: "Create entry" }).click();
	await until("entry written", () =>
		read(`content/games/${slug}/baseline.json`),
	);
	check(true, "the owner created the planning entry with a baseline");

	current = "milestone";
	await page.goto(`${base}/games/${slug}/goals`);
	await page.getByRole("button", { name: "Milestone", exact: true }).click();
	const form = page.locator("li").filter({ has: page.getByLabel("Gate") });
	await form.getByRole("textbox").first().fill("Playable loop");
	await form.getByLabel("Gate").selectOption("prototype");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await until("goals saved", () => milestone()?.gate === "prototype");
	check(
		milestone().title === "Playable loop",
		"milestone with gate prototype in goals.json",
	);

	current = "evidence";
	const early = gametime("milestone", slug, "m1", "--status", "done");
	check(
		early.code === 1 && /passing kit result/.test(early.out),
		"agent cannot mark done without proof",
	);
	const done = gametime(
		"milestone",
		slug,
		"m1",
		"--evidence",
		resultRel,
		"--status",
		"done",
	);
	check(
		done.code === 0,
		`agent records the kit result and marks done (${done.out.trim().split("\n").pop()})`,
	);
	const ev = milestone().evidence?.[0];
	check(
		ev?.kind === "result" && ev.ok === true && /^[0-9a-f]{64}$/.test(ev.source),
		"evidence is a recorded passing result with a source fingerprint",
	);

	current = "accept";
	await page.goto(`${base}/games/${slug}/goals`);
	await until("evidence chip", async () =>
		(await page.getByTestId("evidence-m1").first().textContent())?.includes(
			"passing",
		),
	);
	check(true, "goals screen shows the evidence passing");
	await page.getByTestId("proof-toggle-m1").first().click();
	const panel = page.getByTestId("proof-m1");
	await until("scenario counts", async () =>
		/scenarios · passing/.test((await panel.textContent()) ?? ""),
	);
	check(true, "accept panel shows the scenario counts");
	await shot(page, "goals-accept-panel");
	await panel.getByRole("button", { name: "Accept" }).click();
	await until("accepted on disk", () => milestone()?.accepted?.by === "owner");
	check(gatesJson().track[0].state === "passed", "CLI: gate prototype passed");
	await until(
		"track passed in UI",
		async () =>
			(await page
				.getByTestId("gate-track")
				.locator('[data-state="passed"]')
				.count()) === 1,
	);
	check(true, "goals screen gate track shows prototype passed");
	await page.goto(`${base}/games/${slug}`);
	check(
		(await page
			.getByTestId("gate-track")
			.locator('[data-state="passed"]')
			.count()) === 1,
		"overview shows the gate passed",
	);
	const accepted = gametime("milestone", slug, "m1", "--status", "active");
	check(
		accepted.code === 1 && /accepted by the owner/.test(accepted.out),
		"CLI refuses to reopen an accepted milestone",
	);

	current = "stale";
	const source = readdirSync(join(root, "games", slug, "src")).find((n) =>
		n.endsWith(".ts"),
	);
	appendFileSync(
		join(root, "games", slug, "src", source),
		"\n// e2e: a change after the evidence\n",
	);
	await page.goto(`${base}/games/${slug}/goals`);
	await until("stale chip", async () =>
		(await page.getByTestId("evidence-m1").first().textContent())?.includes(
			"stale",
		),
	);
	check(true, "evidence turns stale in the UI after the game source changed");
	check(
		gatesJson().track[0].state === "open",
		"CLI: gate prototype open again",
	);
	await shot(page, "goals-stale");

	current = "link";
	await page.goto(`${base}/studio/build/${buildId}`);
	await page.getByLabel("Link label").fill(label);
	await page.getByLabel("Max responses").fill("5");
	await page.getByRole("button", { name: "Create link" }).click();
	const open = page.getByRole("link", { name: `Open ${label}` });
	await open.waitFor();
	const linkPath = await open.getAttribute("href");
	check(
		/^\/api\/playtest\/~[0-9a-f]{16}\.[A-Za-z0-9_-]{43}\/$/.test(
			linkPath ?? "",
		),
		"playtest link created on the Studio build page",
	);
	await shot(page, "studio-build-links");

	current = "playtester";
	const before = requests().subjects.length;
	const stranger = await browser.newContext({
		viewport: { width: 390, height: 844 },
		isMobile: true,
		hasTouch: true,
	});
	const guest = await stranger.newPage();
	guest.on("pageerror", (error) => errors.push(`guest: ${error}`));
	await guest.goto(`${base}${linkPath}`);
	check(
		(await guest.title()).includes("playtest"),
		"fresh context opens the playtest page",
	);
	const frame = guest.frameLocator("iframe");
	await until(
		"game canvas in the frame",
		async () => (await frame.locator("canvas").count()) > 0,
		30000,
	);
	check(true, "the web build runs in the sandboxed frame");
	await shot(guest, "playtest-page-phone");
	await guest.getByLabel("Name (optional)").fill("Sam");
	await guest.locator('input[name="rating"][value="4"]').check();
	await guest
		.getByLabel("What did you think?")
		.fill("Jump feels floaty on the second level.\n<b>not html</b>");
	await guest.getByRole("button", { name: "Send feedback" }).click();
	await guest.waitForURL(/\?sent=1$/);
	check(
		(await guest.textContent("body"))?.includes("Thanks"),
		"submission thanked",
	);
	const dir = join(root, "content/games", slug, "feedback");
	const files = await until("feedback file", () => {
		const list = existsSync(dir)
			? readdirSync(dir).filter((n) => n.endsWith(".md"))
			: [];
		return list.length === 1 ? list : null;
	});
	const fid = files[0].slice(0, -3);
	const text = read(`content/games/${slug}/feedback/${files[0]}`);
	check(
		/source: "link"/.test(text) &&
			text.includes(`link: "${label}"`) &&
			text.includes(`build: "${buildId}"`),
		"entry on disk: source link, label, build",
	);
	const after = requests();
	const made = after.subjects.slice(before);
	check(
		made.length === 1 &&
			made[0].includes(fid) &&
			after.paths.includes(`content/games/${slug}/feedback/${fid}.md`),
		`exactly one commit request for it (${made.join(" | ")})`,
	);
	await shot(guest, "playtest-sent-phone");

	current = "triage";
	await page.goto(`${base}/games/${slug}/feedback`);
	await page
		.getByRole("checkbox", { name: /Select Jump feels floaty/ })
		.click();
	await page.getByLabel("Set status").selectOption("triaged");
	await until("triaged", () =>
		/status: "triaged"/.test(read(`content/games/${slug}/feedback/${fid}.md`)),
	);
	check(true, "bulk triage set the status on disk");
	await page.goto(`${base}/games/${slug}/feedback/${fid}`);
	check(
		(await page.getByTestId("feedback-text").textContent()).includes(
			"<b>not html</b>",
		),
		"text shown as text",
	);
	await shot(page, "feedback-entry");

	current = "resolve";
	const resolved = gametime(
		"feedback",
		slug,
		"resolve",
		fid,
		"--note",
		"Lowered gravity 10%",
	);
	check(
		resolved.code === 0 &&
			/status: "addressed"/.test(
				read(`content/games/${slug}/feedback/${fid}.md`),
			),
		"agent resolved it from the CLI",
	);
	await page.reload();
	await page.getByRole("button", { name: "closed", exact: true }).click();
	await until("closed", () =>
		/status: "closed"/.test(read(`content/games/${slug}/feedback/${fid}.md`)),
	);
	check(true, "owner closed it in the app");
	const again = gametime("feedback", slug, "resolve", fid, "--note", "x");
	check(again.code === 1, "CLI refuses to touch a closed entry");

	current = "revoke";
	await page.goto(`${base}/studio/build/${buildId}`);
	await page.getByRole("button", { name: `Turn off ${label}` }).click();
	await page.getByRole("button", { name: "Turn off", exact: true }).click();
	await until(
		"revoked",
		async () => (await guest.goto(`${base}${linkPath}`))?.status() === 410,
	);
	check(true, "the revoked link answers 410");
	const post = await fetch(`${base}${linkPath}feedback`, {
		method: "POST",
		headers: {
			origin: base,
			"content-type": "application/x-www-form-urlencoded",
		},
		body: "text=after+revoke",
	});
	check(post.status === 410, "feedback POST refused after revoking");
	const tampered = await fetch(`${base}${linkPath.replace(/.\/$/, "A/")}`);
	check(
		tampered.status === 404 || tampered.status === 410,
		"a tampered token serves nothing",
	);
	await stranger.close();
	check(errors.length === 0, `no page errors (${errors.join(" | ")})`);
	await owner.close();
} finally {
	await browser.close();
}
console.log(`e2e gates and playtest: ${passed} checks passed`);
