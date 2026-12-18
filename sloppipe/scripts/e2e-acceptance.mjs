// End-to-end acceptance checks 2-5 through the real
// UI in headless Chromium, with the real ./gametime CLI acting as the agent,
// asserting on the files on disk.
//
//   node scripts/e2e-acceptance.mjs BASE_URL CONTENT_ROOT [--committer PATH] [--shots DIR] [--play]
//
// After checks 2-5 a deploy section (6) uploads a mood-board file, rebuilds
// the index from Settings and opens the Studio; with --play it also opens a
// playable build in the Studio's play frame (the clone needs one under
// .cache/scratch). scripts/ro-mount-proof.sh runs all of it against the app
// container with the deployed mounts (checkout read-only, content/ read-write).
//
// SAFE BY CONSTRUCTION: it refuses to run unless CONTENT_ROOT holds the
// untracked marker file `.sloppipe-e2e-scratch` (create it only in a scratch
// clone, never in the real tree), and unless the server at BASE_URL serves
// that same CONTENT_ROOT (it writes a fresh nonce into the marker and reads it
// back through /api/file). With --committer it also requires every remote of
// the scratch clone to be a local path, then runs that committer script after
// each owner save and checks the signed owner commit reached the remote.
//
// Reuses the phaser kit's Playwright and Chromium, like scripts/screenshots.mjs
// (SLOPPIPE_PLAYWRIGHT_CORE / PLAYWRIGHT_BROWSERS_PATH override the defaults).
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const MARKER = ".sloppipe-e2e-scratch";
const OWNER_TRAILER_KEY = "SlopPipe-Saved";

// ------------------------------------------------------------------ arguments
const args = process.argv.slice(2);
const flag = (name) => {
	const at = args.indexOf(name);
	if (at < 0) return null;
	const value = args[at + 1];
	args.splice(at, 2);
	return value ?? null;
};
const committer = flag("--committer");
const shots = flag("--shots");
const playIndex = args.indexOf("--play");
const wantPlay = playIndex >= 0;
if (wantPlay) args.splice(playIndex, 1);
const [base, rootArg] = args;
if (!base || !rootArg) {
	console.error(
		"usage: node scripts/e2e-acceptance.mjs BASE_URL CONTENT_ROOT [--committer PATH] [--shots DIR] [--play]",
	);
	process.exit(2);
}
const root = resolve(rootArg);
const fail = (message) => {
	console.error(`REFUSED: ${message}`);
	process.exit(2);
};

// ------------------------------------------------------------------ safety
const git = (...cmd) =>
	execFileSync("git", ["-C", root, ...cmd], { encoding: "utf8" }).trim();
if (!existsSync(join(root, MARKER)))
	fail(`${root} has no ${MARKER}: only a scratch clone may be used`);
if (
	spawnSync("git", ["-C", root, "ls-files", "--error-unmatch", MARKER], {
		stdio: "ignore",
	}).status === 0
)
	fail(`${MARKER} is tracked by git: the marker must stay untracked`);
const nonce = randomBytes(16).toString("hex");
writeFileSync(join(root, MARKER), `scratch clone for SlopPipe e2e\n${nonce}\n`);
const echoed = await fetch(`${base}/api/file/${MARKER}`)
	.then((r) => (r.ok ? r.text() : ""))
	.catch(() => "");
if (!echoed.includes(nonce))
	fail(`${base} does not serve ${root} (marker nonce not echoed)`);
if (committer) {
	for (const line of git("remote", "-v").split("\n").filter(Boolean)) {
		const url = line.split(/\s+/)[1] ?? "";
		if (!url.startsWith("/") || url.includes(":"))
			fail(`remote ${url} is not a local scratch path`);
	}
	if (git("symbolic-ref", "--short", "HEAD") !== "main")
		fail("the scratch clone must be on main for the committer");
}

// ------------------------------------------------------------------ helpers
const repoDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const kit = join(repoDir, ".cache/kits/phaser");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(kit, "ms-playwright");
const coreDir =
	process.env.SLOPPIPE_PLAYWRIGHT_CORE ??
	join(kit, "prime/platformer/node_modules/playwright-core");
const { chromium } = createRequire(import.meta.url)(coreDir);

const run = Date.now().toString(36).slice(-5);
const results = [];
let current = "";
const pass = (what) => {
	results.push({ ok: true, what: `${current}: ${what}` });
	console.log(`PASS ${current}: ${what}`);
};
const check = (ok, what) => {
	if (!ok) throw new Error(`${current}: ${what}`);
	pass(what);
};
const read = (rel) => {
	try {
		return readFileSync(join(root, rel), "utf8");
	} catch {
		return null;
	}
};
const exists = (rel) => existsSync(join(root, rel));
async function until(what, test, ms = 15000) {
	const end = Date.now() + ms;
	for (;;) {
		const value = await test();
		if (value) return value;
		if (Date.now() > end) throw new Error(`${current}: timed out: ${what}`);
		await new Promise((done) => setTimeout(done, 150));
	}
}
function gametime(cmd, input) {
	const out = spawnSync("./gametime", cmd, {
		cwd: root,
		encoding: "utf8",
		input,
		env: {
			...process.env,
			GAMETIME_AUTHOR: "agent:e2e",
			PYTHONDONTWRITEBYTECODE: "1",
		},
	});
	return { code: out.status, out: `${out.stdout}${out.stderr}` };
}
function agentCommit(path, subject) {
	git("add", "--", path);
	git(
		"commit",
		"-q",
		"-m",
		subject,
		"-m",
		"Edited by agent:e2e in the checkout.",
		"--",
		path,
	);
	return git("rev-parse", "HEAD");
}
function runCommitter(expectPath) {
	if (!committer) return;
	const before = git("rev-parse", "HEAD");
	// Scratch lock and state: never the live committer's ($XDG_RUNTIME_DIR lock).
	const out = spawnSync(
		committer,
		[
			"--repo",
			root,
			"--request-dir",
			requestDir,
			"--state-dir",
			join(committerScratch, "state"),
			"--lock",
			join(committerScratch, "committer.lock"),
			"--remote",
			"origin",
		],
		{ encoding: "utf8", env: { ...process.env, SLOPPIPE_NOTIFY_CMD: "" } },
	);
	check(
		out.status === 0,
		`committer exit 0 (${out.stderr.trim().split("\n").pop()})`,
	);
	const log = git("log", "--format=%H", `${before}..HEAD`)
		.split("\n")
		.filter(Boolean);
	const owner = log.find(
		(sha) =>
			git(
				"log",
				"-1",
				`--format=%(trailers:key=${OWNER_TRAILER_KEY},valueonly)`,
				sha,
			) === "owner",
	);
	check(owner !== undefined, "committer made an owner commit");
	check(
		git("show", "--name-only", "--format=", owner)
			.split("\n")
			.includes(expectPath),
		`owner commit contains ${expectPath}`,
	);
	check(
		git("cat-file", "commit", owner).includes("gpgsig"),
		"owner commit is signed",
	);
	check(
		git("rev-parse", "origin/main") === git("rev-parse", "HEAD"),
		"pushed to the scratch remote",
	);
}
const requestDir = process.env.SLOPPIPE_REQUEST_DIR ?? "";
const committerScratch = await mkdtemp(
	join(tmpdir(), "sloppipe-e2e-committer-"),
);
if (committer && !requestDir)
	fail(
		"--committer needs SLOPPIPE_REQUEST_DIR (the server's COMMIT_REQUEST_DIR)",
	);

function png(path) {
	const crc = (buf) => {
		let c = -1;
		for (const byte of buf) {
			c ^= byte;
			for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
		}
		return (c ^ -1) >>> 0;
	};
	const chunk = (type, data) => {
		const head = Buffer.alloc(4);
		head.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type), data]);
		const tail = Buffer.alloc(4);
		tail.writeUInt32BE(crc(body));
		return Buffer.concat([head, body, tail]);
	};
	const size = 32;
	const rows = [];
	for (let y = 0; y < size; y++) {
		rows.push(0);
		for (let x = 0; x < size; x++) rows.push(x * 8, y * 8, (x ^ y) * 8);
	}
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(size, 0);
	ihdr.writeUInt32BE(size, 4);
	ihdr.set([8, 2, 0, 0, 0], 8);
	writeFileSync(
		path,
		Buffer.concat([
			Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
			chunk("IHDR", ihdr),
			chunk("IDAT", deflateSync(Buffer.from(rows))),
			chunk("IEND", Buffer.alloc(0)),
		]),
	);
}

// ------------------------------------------------------------------ browser
const work = await mkdtemp(join(tmpdir(), "sloppipe-e2e-"));
const image = join(work, `e2e-${run}.png`);
png(image);
if (shots) await mkdir(shots, { recursive: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
	viewport: { width: 390, height: 844 },
	isMobile: true,
	hasTouch: true,
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const go = async (path) => {
	const response = await page.goto(`${base}${path}`, {
		waitUntil: "networkidle",
	});
	if (!response?.ok())
		throw new Error(`${current}: GET ${path} -> ${response?.status()}`);
};
const shot = async (name) => {
	if (shots)
		await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
};
const confirmDialog = async (action) =>
	page
		.locator("dialog[open]")
		.getByRole("button", { name: action, exact: true })
		.click();

const open = `e2e-${run}-open`;
const guided = `e2e-${run}-guided`;
const strict = `e2e-${run}-strict`;
let failed = null;
try {
	// ---------------------------------------------------- 2. owner flows in the UI
	current = "check 2";
	await go("/inbox");
	const capture = page.locator('section[aria-label="Capture an idea"]');
	await capture
		.getByLabel("Idea", { exact: true })
		.fill(`E2E idea ${run}: a crab that repairs cables`);
	await capture.getByLabel("Title", { exact: true }).fill(`E2E idea ${run}`);
	await page.getByTestId("capture-files").setInputFiles(image);
	await capture.getByRole("button", { name: "Save", exact: true }).click();
	const ideaFile = await until("idea file with its attachment", () => {
		const listed = existsSync(join(root, "content/inbox"))
			? readdirSync(join(root, "content/inbox"))
			: [];
		const name = listed.find((f) => f.endsWith(`-e2e-idea-${run}.md`));
		const text = name ? read(`content/inbox/${name}`) : null;
		return text?.includes(`e2e-${run}.png`) ? name : null;
	});
	const ideaId = ideaFile.slice(0, -3);
	check(
		exists(`content/inbox/files/${ideaId}/e2e-${run}.png`),
		`idea ${ideaId} captured with its image on disk`,
	);
	await shot("2a-idea");
	runCommitter(`content/inbox/${ideaFile}`);

	await go(`/inbox/${ideaId}`);
	await page.getByRole("button", { name: "Promote to concept" }).click();
	await page.getByLabel("Slug", { exact: true }).fill(open);
	await page.getByRole("button", { name: "Promote", exact: true }).click();
	await until("concept settings and baseline", () =>
		exists(`content/games/${open}/baseline.json`),
	);
	check(
		read(`content/inbox/${ideaFile}`)?.includes(`concept: "${open}"`) === true,
		`idea promoted to ${open}`,
	);
	runCommitter(`content/games/${open}/settings.json`);

	await go(`/games/${open}`);
	check(
		(await page.getByTestId("review-banner").count()) === 0,
		"a promoted concept never shows needs-review",
	);
	const pitch = `content/games/${open}/pages/pitch.md`;
	await go(`/games/${open}/pages/pitch?view=edit`);
	const body = `E2E pitch ${run}: every repaired cable lights a part of the reef.`;
	await page.getByLabel("Page body", { exact: true }).fill(body);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await until("pitch saved", () => read(pitch)?.includes(body));
	pass("design page edited");
	await shot("2c-page");
	runCommitter(pitch);

	await go(`/games/${open}/moodboard`);
	await page.getByRole("button", { name: "Add", exact: true }).click();
	const modal = page.locator("dialog[open]");
	await modal.getByRole("button", { name: "Link", exact: true }).click();
	await modal
		.getByLabel("URL", { exact: true })
		.fill("https://example.org/reef");
	await modal.getByLabel("Title", { exact: true }).fill(`E2E reef ${run}`);
	await modal.getByLabel("Source", { exact: true }).fill("Test link");
	await modal
		.getByLabel("What to take", { exact: true })
		.fill("Colour of the water");
	await modal.getByLabel("Note", { exact: true }).fill(`E2E note ${run}`);
	await modal.getByRole("button", { name: "Add to board" }).click();
	const board = `content/games/${open}/moodboard/board.json`;
	await until("reference with note", () =>
		read(board)?.includes(`E2E note ${run}`),
	);
	pass("mood-board reference with a note added");
	runCommitter(board);

	await go(`/games/${open}/goals`);
	const addMilestone = page.getByRole("button", {
		name: "Milestone",
		exact: true,
	});
	if ((await addMilestone.count()) === 0)
		await page.getByRole("button", { name: "Goal", exact: true }).click();
	await addMilestone.first().click();
	await page
		.getByLabel("Title", { exact: true })
		.last()
		.fill(`E2E milestone ${run}`);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	const goals = `content/games/${open}/goals.json`;
	await until("milestone saved", () =>
		read(goals)?.includes(`E2E milestone ${run}`),
	);
	pass("milestone added");
	await shot("2e-goals");
	runCommitter(goals);

	// ---------------------------------------------------- 3. open-mode agent edit, feed, revert
	current = "check 3";
	const context3 = gametime(["context", open]);
	check(
		context3.code === 0 &&
			/open/i.test(context3.out) &&
			context3.out.includes(body),
		"agent reads the context pack (mode open, current pitch)",
	);
	const ownerPitch = read(pitch);
	writeFileSync(join(root, pitch), `${ownerPitch}\nAgent line ${run}.\n`);
	const agentSubject = `docs(${open}): agent:e2e sharpens the pitch ${run}`;
	agentCommit(pitch, agentSubject);
	check(
		gametime(["plancheck", open]).code === 0,
		"open mode allows the agent edit",
	);
	await go("/changes");
	const commit = page.locator("li").filter({ hasText: agentSubject });
	await commit.first().waitFor();
	pass("the agent commit shows in the change feed");
	await shot("3-feed");
	await commit
		.first()
		.getByRole("button", { name: "Revert", exact: true })
		.click();
	await confirmDialog("Revert");
	await until("pitch reverted", () => read(pitch) === ownerPitch);
	pass("revert from the feed restored the owner's version");
	runCommitter(pitch);

	// ---------------------------------------------------- 4. guided: accept and reject
	current = "check 4";
	await go("/games");
	await page.getByRole("button", { name: "New concept" }).click();
	const create = page.locator("dialog[open]");
	await create.getByLabel("Title", { exact: true }).fill(`E2E guided ${run}`);
	await create.getByLabel("Slug", { exact: true }).fill(guided);
	await create.getByRole("button", { name: "Guided", exact: true }).click();
	await create.getByRole("button", { name: "Create", exact: true }).click();
	await until("guided concept with baseline", () =>
		exists(`content/games/${guided}/baseline.json`),
	);
	const gpitch = `content/games/${guided}/pages/pitch.md`;
	const proposed = `${read(gpitch)}\nProposed by agent:e2e ${run}.\n`;
	const p1 = gametime(
		["propose", guided, "pitch", "--summary", `E2E accept ${run}`],
		proposed,
	);
	check(p1.code === 0, "agent proposal written in guided mode");
	await go(`/games/${guided}/proposals`);
	await page.getByRole("link", { name: `E2E accept ${run}` }).click();
	await page.getByRole("button", { name: "Accept", exact: true }).click();
	await confirmDialog("Accept");
	await until("proposal accepted", () => read(gpitch) === proposed);
	check(
		readdirSync(join(root, `content/games/${guided}/proposals`)).every(
			(f) => !f.endsWith(".md"),
		),
		"accept wrote the page and removed the proposal",
	);
	await shot("4-accepted");
	runCommitter(gpitch);
	const p2 = gametime(
		["propose", guided, "pitch", "--summary", `E2E reject ${run}`],
		`${proposed}\nRejected line.\n`,
	);
	check(p2.code === 0, "second proposal written");
	await go(`/games/${guided}/proposals`);
	await page.getByRole("link", { name: `E2E reject ${run}` }).click();
	await page.getByRole("button", { name: "Reject", exact: true }).click();
	await confirmDialog("Reject");
	await until("proposal rejected", () =>
		readdirSync(join(root, `content/games/${guided}/proposals`)).every(
			(f) => !f.endsWith(".md"),
		),
	);
	check(read(gpitch) === proposed, "reject left the page untouched");
	// The proposal file goes before the log line is appended: wait for both.
	await until("decision log records the reject", () =>
		(read(`content/games/${guided}/proposals/decisions.jsonl`) ?? "").includes(
			'"decision": "rejected"',
		),
	);
	pass("decision log records the reject");

	// ---------------------------------------------------- 5. strict and locked pages
	current = "check 5";
	await go("/games");
	await page.getByRole("button", { name: "New concept" }).click();
	const create5 = page.locator("dialog[open]");
	await create5.getByLabel("Title", { exact: true }).fill(`E2E strict ${run}`);
	await create5.getByLabel("Slug", { exact: true }).fill(strict);
	await create5.getByRole("button", { name: "Strict", exact: true }).click();
	await create5.getByRole("button", { name: "Create", exact: true }).click();
	await until("strict concept with baseline", () =>
		exists(`content/games/${strict}/baseline.json`),
	);
	const spitch = `content/games/${strict}/pages/pitch.md`;
	writeFileSync(
		join(root, spitch),
		`${read(spitch)}\nStrict-mode agent edit.\n`,
	);
	const c5 = gametime(["plancheck", strict]);
	check(
		c5.code === 1 && c5.out.includes(spitch),
		`strict: plancheck fails naming ${spitch}`,
	);

	await go(`/games/${open}/settings`);
	await page.getByRole("button", { name: "Lock Pitch", exact: true }).click();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await until("pitch locked", () =>
		read(`content/games/${open}/settings.json`)?.includes('"pitch"'),
	);
	pass("pitch locked from the UI");
	writeFileSync(join(root, pitch), `${read(pitch)}\nLocked-page agent edit.\n`);
	const l5 = gametime(["plancheck", open]);
	check(
		l5.code === 1 && /locked/.test(l5.out) && l5.out.includes(pitch),
		`locked: plancheck fails naming ${pitch}`,
	);
	await go(`/games/${open}/settings`);
	await page.getByText(pitch).first().waitFor();
	pass("settings plan check names the locked page");
	await shot("5-plancheck");

	// ---------------------------------------------------- 6. deploy: upload, index, studio, play
	current = "check 6";
	await go(`/games/${open}/moodboard`);
	await page.getByRole("button", { name: "Add", exact: true }).click();
	const add6 = page.locator("dialog[open]");
	const boardImage = join(work, `e2e-${run}-board.png`);
	png(boardImage);
	await add6
		.locator('input[type="file"]:not([capture])')
		.setInputFiles(boardImage);
	await add6.getByLabel("Source", { exact: true }).last().fill("E2E upload");
	await add6.getByRole("button", { name: "Add to board" }).click();
	const boardFile = await until("uploaded file recorded on the board", () => {
		const text = read(board);
		const match = text?.match(
			new RegExp(`"(content/games/${open}/moodboard/files/[^"]*board[^"]*)"`),
		);
		return match && exists(match[1]) ? match[1] : null;
	});
	pass(`mood-board file uploaded and recorded (${boardFile})`);
	check(
		!exists("content/.sloppipe-tmp"),
		"no temp dir left in content/ after the writes",
	);
	runCommitter(board);

	await go("/settings");
	await page.getByRole("button", { name: "Rebuild index" }).click();
	await page.getByText("Index rebuilt").first().waitFor({ timeout: 30000 });
	pass("index rebuilt from Settings");
	await page.locator("#commit-service").waitFor();
	pass("Settings shows the commit service block");
	await shot("6-settings");

	await go("/studio");
	await page.getByRole("heading", { name: "Studio" }).waitFor();
	pass("Studio opens");
	if (wantPlay) {
		const hrefs = [
			...new Set(
				await page
					.locator('a[href^="/studio/build/"]')
					.evaluateAll((links) => links.map((a) => a.getAttribute("href"))),
			),
		].filter(Boolean);
		check(hrefs.length > 0, `Studio lists ${hrefs.length} build(s)`);
		let playable = null;
		for (const href of hrefs.slice(0, 30)) {
			await go(href);
			if (
				(await page
					.getByRole("button", { name: "Play", exact: true })
					.count()) > 0
			) {
				playable = href;
				break;
			}
		}
		check(playable !== null, `a playable build: ${playable}`);
		await page.getByRole("button", { name: "Play", exact: true }).click();
		const frame = page.locator("iframe");
		await frame.first().waitFor({ timeout: 15000 });
		const src = await frame.first().getAttribute("src");
		check(Boolean(src?.includes("/api/play/")), `play frame loads ${src}`);
		const played = await fetch(new URL(src ?? "", base));
		check(played.ok, `play build served (${played.status})`);
		await page.waitForTimeout(1500);
		await shot("6-play");
	}
	if (errors.length) throw new Error(`page errors: ${errors.join("; ")}`);
} catch (error) {
	failed = error;
	await shot("failure").catch(() => {});
} finally {
	await browser.close();
}
console.log(
	`\n${results.length} passed${failed ? ", 1 failed" : ""} (run ${run}; concepts ${open}, ${guided}, ${strict})`,
);
if (failed) {
	console.error(`FAIL ${failed.message}`);
	process.exit(1);
}
