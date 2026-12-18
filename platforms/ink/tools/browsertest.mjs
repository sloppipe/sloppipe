// Play a built ink game's real web player in headless Chromium.
//
//   node browsertest.mjs --game <dir> --out <dir> [--json <file>]
//
// Serves <game>/dist on 127.0.0.1 (in this process; closed at the end) and plays the scripted
// paths from tests/paths.json marked "browser": "desktop" | "phone" | "both" (default: the first
// path with an ending, on both). Input is real: keyboard on desktop, CDP touch taps on the phone
// viewport. State is observed read-only through window.__INK_STATE__. Also checks reload and
// resume, restart confirmation, the SlopPipe Studio sandbox (iframe sandbox + the same CSP, no
// storage), opening dist/index.html from file://, console errors, outside requests, tap target
// size and sideways scroll. Captures go to <out>/captures/.
// Exit: 0 all passed, 1 something failed, 2 usage.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inkRequire, loadBundle, parseArgs } from "./common.mjs";

const args = parseArgs(process.argv.slice(2));
if (!args.game || !args.out) {
	console.error("usage: browsertest.mjs --game <dir> --out <dir> [--json <file>]");
	process.exit(2);
}
const game = path.resolve(args.game);
const dist = fs.realpathSync(path.join(game, "dist"));
const out = path.resolve(args.out);
const caps = path.join(out, "captures");
fs.mkdirSync(caps, { recursive: true });
const meta = loadBundle(path.join(dist, "story.js")).meta;
const spec = JSON.parse(fs.readFileSync(path.join(game, "tests", "paths.json"), "utf8"));
const { chromium } = inkRequire("playwright-core");

const withEnding = (spec.paths || []).filter((p) => p.expect && p.expect.ending);
const pick = (kind) =>
	(spec.paths || []).find((p) => p.browser === kind || p.browser === "both") || withEnding[0] || (spec.paths || [])[0];
const desktopPath = pick("desktop");
const phonePath = pick("phone");

const scenarios = [];
const summary = { title: meta.title };
const record = (name, ok, detail, frame) => {
	scenarios.push({ name, ok: !!ok, detail: detail || "", last_good_frame: frame || "" });
	console.error(`${ok ? "PASS" : "FAIL"}  ${name}  ${detail || ""}`);
};

// ---------------------------------------------------------------- server
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".woff2": "font/woff2" };
let origin = "";
// The Studio's play CSP (sloppipe/src/server/studio/play.ts), scoped to the /s/ copy of dist.
const studioCsp = (own) =>
	[
		"default-src 'none'",
		`script-src ${own} 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:`,
		`style-src ${own} 'unsafe-inline'`,
		`img-src ${own} data: blob:`,
		`media-src ${own} data: blob:`,
		`font-src ${own} data:`,
		`connect-src ${own} data: blob:`,
		`worker-src ${own} blob:`,
		"frame-src 'none'",
		"manifest-src 'none'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors 'self'",
		"sandbox allow-scripts allow-pointer-lock",
	].join("; ");
const SANDBOX_PAGE = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>sandbox</title>
<style>html,body{margin:0;height:100%;background:#888}iframe{border:0;width:100%;height:100%;display:block}</style>
<iframe sandbox="allow-scripts allow-pointer-lock" src="/s/index.html"></iframe>`;
const server = http.createServer((req, res) => {
	let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
	if (p === "/__sandbox.html") {
		res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
		res.end(SANDBOX_PAGE);
		return;
	}
	const headers = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
	if (p.startsWith("/s/")) {
		headers["content-security-policy"] = studioCsp(`${origin}/s/`);
		p = p.slice(2);
	}
	if (p.endsWith("/")) p += "index.html";
	const file = path.join(dist, path.normalize(p));
	let real = null;
	try {
		real = fs.realpathSync(file);
	} catch {}
	if (!real || !real.startsWith(dist + path.sep) || !fs.statSync(real).isFile()) {
		res.writeHead(404, { "content-type": "text/plain" });
		res.end("not found");
		return;
	}
	headers["content-type"] = TYPES[path.extname(real)] || "application/octet-stream";
	res.writeHead(200, headers);
	fs.createReadStream(real).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
origin = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- helpers
const consoleErrors = [];
const outside = [];
const failed = [];
function watch(page, label, allowFile = false) {
	page.on("console", (m) => {
		if (m.type() === "error") consoleErrors.push(`${label}: ${m.text()}`);
	});
	page.on("pageerror", (e) => consoleErrors.push(`${label}: ${e.message}`));
	page.on("request", (r) => {
		const u = r.url();
		if (u.startsWith(`${origin}/`) || /^(data|blob|about):/.test(u) || (allowFile && u.startsWith(pathToFileURL(dist).href))) return;
		outside.push(`${label}: ${u}`);
	});
	page.on("response", (r) => {
		if (r.status() >= 400) failed.push(`${label}: ${r.status()} ${r.url()}`);
	});
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function state(target) {
	return target.evaluate(() => window.__INK_STATE__ || null);
}
async function waitFor(target, test, what, timeout = 20000) {
	const until = Date.now() + timeout;
	let last = null;
	while (Date.now() < until) {
		last = await state(target).catch(() => null);
		if (last && test(last)) return last;
		await sleep(40);
	}
	throw new Error(`timed out waiting for ${what}; last state: ${JSON.stringify(last && { screen: last.screen, turn: last.turn, busy: last.busy, choices: last.choices, ended: last.ended })}`);
}
const atChoice = (s) => s.screen === "story" && !s.busy && s.choices.length > 0;
function matchChoice(choices, step) {
	if (typeof step === "number") return step - 1 < choices.length ? step - 1 : -1;
	const want = String(step).toLowerCase();
	const hits = choices.map((c, i) => [c.toLowerCase(), i]).filter(([c]) => c.includes(want));
	if (hits.length === 1) return hits[0][1];
	const exact = hits.filter(([c]) => c === want);
	return exact.length === 1 ? exact[0][1] : -1;
}
async function shot(page, name) {
	const file = path.join(caps, name);
	await page.screenshot({ path: file });
	return file;
}
function relOut(file) {
	return path.relative(out, file).split(path.sep).join("/");
}
function checkVars(have, want) {
	const bad = [];
	for (const [k, v] of Object.entries(want || {})) {
		const got = have[k];
		const same = Array.isArray(v) ? Array.isArray(got) && JSON.stringify([...got].sort()) === JSON.stringify([...v].sort()) : got === v;
		if (!same) bad.push(`${k}=${JSON.stringify(got)} (want ${JSON.stringify(v)})`);
	}
	return bad;
}

const browser = await chromium.launch();
summary.chromium = browser.version();
let lastFrame = "";

// ---------------------------------------------------------------- desktop: keyboard
async function desktop() {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" });
	const page = await ctx.newPage();
	watch(page, "desktop");
	const p = desktopPath;
	const name = `browser desktop 1280x800, keyboard: ${p.name}`;
	try {
		await page.goto(`${origin}/`);
		let s = await waitFor(page, (x) => x.ready && x.screen === "title", "the title screen");
		const h1 = (await page.textContent("#story-title")).trim();
		if (h1 !== meta.title) throw new Error(`title screen shows ${JSON.stringify(h1)}, story title is ${JSON.stringify(meta.title)}`);
		lastFrame = await shot(page, "desktop-title.png");
		// Settings through the real menu: Esc opens it, Instant text, Esc closes it.
		await page.keyboard.press("Escape");
		await waitFor(page, (x) => x.menu, "the menu to open");
		await page.click('[data-setting="speed"] [data-value="instant"]');
		await page.keyboard.press("Escape");
		s = await waitFor(page, (x) => !x.menu && x.settings.speed === "instant", "instant text and the menu closed");
		await page.keyboard.press("Enter");
		s = await waitFor(page, atChoice, "the first choice after Enter on Begin");
		let k = 0;
		for (const step of p.choose) {
			s = await waitFor(page, atChoice, `choices before step ${k + 1}`);
			const i = matchChoice(s.choices, step);
			if (i < 0) throw new Error(`step ${k + 1}: no choice matching ${JSON.stringify(step)} in ${JSON.stringify(s.choices)}`);
			if (i > 8) throw new Error(`step ${k + 1}: choice ${i + 1} has no number key`);
			if (k === 3) {
				// Enter focuses the first choice, arrows move, Enter picks: exercise it once.
				await page.keyboard.press("Enter");
				for (let n = 0; n < i; n++) await page.keyboard.press("ArrowDown");
				const focused = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-index"));
				if (focused !== String(i)) throw new Error(`arrow keys focused choice ${focused}, wanted ${i}`);
				await page.keyboard.press("Enter");
			} else await page.keyboard.press(String(i + 1));
			await waitFor(page, (x) => x.turn === s.turn + 1, `turn ${s.turn + 1}`);
			k++;
			if (k === Math.min(6, p.choose.length - 1)) lastFrame = await shot(page, "desktop-story.png");
		}
		s = await waitFor(page, (x) => x.ended || atChoice(x), "the end of the path");
		const want = p.expect || {};
		const problems = [];
		if (want.ending && (!s.ended || s.ending !== want.ending)) problems.push(`ending ${s.ending} (want ${want.ending})`);
		problems.push(...checkVars(s.vars, want.vars));
		if (s.ended) {
			await page.waitForSelector("#ending-card:not([hidden])");
			await sleep(900);
			const found = await page.textContent("#found-end");
			if (!/1 of \d+ endings/.test(found)) problems.push(`ending card says ${JSON.stringify(found)}`);
			await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
			await sleep(200);
			lastFrame = await shot(page, "desktop-ending.png");
		}
		if (problems.length) throw new Error(problems.join("; "));
		summary.desktop = { path: p.name, ending: s.ending, turns: s.turn, title: s.endingTitle };
		record(name, true, `${s.turn} choices by number keys (one by Enter + arrows), ending "${s.endingTitle}"`, relOut(lastFrame));
	} catch (err) {
		record(name, false, String(err.message || err), relOut(lastFrame));
		await shot(page, "desktop-failure.png").catch(() => {});
		await ctx.close();
		return;
	}
	// Restart: Play again starts over; the menu's Restart asks first and Cancel keeps the place.
	const rname = "browser: Play again starts over; Restart asks first";
	try {
		await page.click("#again");
		let s = await waitFor(page, (x) => atChoice(x) && x.turn === 0, "a fresh story");
		await page.keyboard.press("1");
		s = await waitFor(page, (x) => atChoice(x) && x.turn === 1, "turn 1");
		await page.click("#menu-btn");
		await page.click("#restart");
		if (!(await page.isVisible("#restart-yes"))) throw new Error("Restart did not ask first");
		lastFrame = await shot(page, "desktop-confirm.png");
		await page.click("#restart-no");
		s = await state(page);
		if (s.turn !== 1) throw new Error(`Keep playing lost the place (turn ${s.turn})`);
		await page.click("#restart");
		await page.click("#restart-yes");
		s = await waitFor(page, (x) => atChoice(x) && x.turn === 0 && !x.menu, "turn 0 after confirming");
		record(rname, true, "confirm shown; cancel kept turn 1; confirm went back to turn 0", relOut(lastFrame));
	} catch (err) {
		record(rname, false, String(err.message || err), relOut(lastFrame));
	}
	await ctx.close();
}

// ---------------------------------------------------------------- phone: touch, gentle text, resume
async function phone() {
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: "dark" });
	const page = await ctx.newPage();
	watch(page, "phone");
	const p = phonePath;
	const name = `browser phone 390x844, touch, dark: ${p.name}`;
	const resumeName = "browser: reload mid-story and resume from storage";
	let resumeDone = false;
	try {
		await page.goto(`${origin}/`);
		let s = await waitFor(page, (x) => x.ready && x.screen === "title", "the title screen");
		if (s.storage !== "local") throw new Error(`storage is ${s.storage}, expected localStorage on a normal page`);
		lastFrame = await shot(page, "phone-title-dark.png");
		await page.tap(".title-actions .btn.primary");
		const half = Math.floor(p.choose.length / 2);
		let k = 0;
		let tapMin = Infinity;
		for (const step of p.choose) {
			s = await waitFor(page, atChoice, `choices before step ${k + 1}`, 30000);
			const boxes = await page.$$eval(".choice", (els) => els.map((e) => e.getBoundingClientRect().height));
			tapMin = Math.min(tapMin, ...boxes);
			const i = matchChoice(s.choices, step);
			if (i < 0) throw new Error(`step ${k + 1}: no choice matching ${JSON.stringify(step)} in ${JSON.stringify(s.choices)}`);
			if (k === 2) lastFrame = await shot(page, "phone-story-dark.png");
			if (k === half && !resumeDone) {
				// Reload: the title offers Continue, and Continue restores the same place.
				const before = s;
				await page.reload();
				const t = await waitFor(page, (x) => x.ready && x.screen === "title", "the title after reload");
				if (!t.hasSave) throw new Error("no save after reload");
				lastFrame = await shot(page, "phone-resume-title-dark.png");
				await page.tap(".title-actions .btn.primary");
				s = await waitFor(page, atChoice, "choices after Continue");
				const same = s.turn === before.turn && s.lastText === before.lastText && JSON.stringify(s.choices) === JSON.stringify(before.choices) && JSON.stringify(s.vars) === JSON.stringify(before.vars);
				if (!same) throw new Error(`resumed at turn ${s.turn} "${s.lastText.slice(0, 40)}", was turn ${before.turn} "${before.lastText.slice(0, 40)}"`);
				record(resumeName, s.resumed, `reloaded at turn ${before.turn}; Continue restored the text, choices and variables`, relOut(lastFrame));
				resumeDone = true;
				// The menu, and the light theme for one capture, then back to following the device.
				await page.tap("#menu-btn");
				await waitFor(page, (x) => x.menu, "the menu");
				lastFrame = await shot(page, "phone-menu-dark.png");
				await page.tap('[data-setting="theme"] [data-value="light"]');
				await page.tap("#menu-scrim", { position: { x: 20, y: 700 } });
				await waitFor(page, (x) => !x.menu && x.settings.theme === "light", "light theme, menu closed");
				await sleep(400);
				lastFrame = await shot(page, "phone-story-light.png");
				const bgLight = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
				await page.tap("#menu-btn");
				await page.tap('[data-setting="theme"] [data-value="auto"]');
				await page.tap("#menu-scrim", { position: { x: 20, y: 700 } });
				await waitFor(page, (x) => !x.menu && x.settings.theme === "auto", "auto theme");
				await sleep(300);
				const bgDark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
				record("browser: light and dark themes", bgLight !== bgDark, `light ${bgLight}, dark (device) ${bgDark}`, relOut(lastFrame));
			}
			// Gentle text: tap the story to skip the reveal on two turns in three, like an impatient reader;
			// every third turn plays the full reveal.
			await page.tap(`.choice[data-index="${i}"]`);
			await waitFor(page, (x) => x.turn === s.turn + 1, `turn ${s.turn + 1}`);
			if (k % 3 !== 1) {
				const now = await state(page);
				if (now.busy) await page.tap("#story", { position: { x: 30, y: 30 } }).catch(() => {});
			}
			k++;
		}
		s = await waitFor(page, (x) => x.ended || atChoice(x), "the end of the path", 30000);
		const want = p.expect || {};
		const problems = [];
		if (want.ending && (!s.ended || s.ending !== want.ending)) problems.push(`ending ${s.ending} (want ${want.ending})`);
		problems.push(...checkVars(s.vars, want.vars));
		if (s.ended) {
			await page.waitForSelector("#ending-card:not([hidden])");
			await sleep(1000);
			await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
			await sleep(300);
			lastFrame = await shot(page, "phone-ending-dark.png");
		}
		const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		if (problems.length) throw new Error(problems.join("; "));
		summary.phone = { path: p.name, ending: s.ending, turns: s.turn, smallestChoice: Math.round(tapMin) };
		record(name, true, `${s.turn} taps, ending "${s.endingTitle}"`, relOut(lastFrame));
		record("browser: phone tap targets >= 44px and no sideways scroll", tapMin >= 44 && sideways <= 0, `smallest choice ${Math.round(tapMin)}px tall; page ${sideways > 0 ? `${sideways}px too wide` : "fits the width"}`, relOut(lastFrame));
	} catch (err) {
		record(name, false, String(err.message || err), relOut(lastFrame));
		if (!resumeDone) record(resumeName, false, "not reached");
		await shot(page, "phone-failure.png").catch(() => {});
	}
	await ctx.close();
}

// ---------------------------------------------------------------- Studio sandbox: no storage
async function sandbox() {
	const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 }, colorScheme: "light" });
	const page = await ctx.newPage();
	watch(page, "sandbox");
	const name = "browser: SlopPipe Studio sandbox (iframe sandbox + play CSP, storage blocked)";
	try {
		await page.goto(`${origin}/__sandbox.html`);
		let frame = null;
		for (let n = 0; n < 100 && !frame; n++) {
			frame = page.frames().find((f) => f.url().endsWith("/s/index.html"));
			if (!frame) await sleep(50);
		}
		if (!frame) throw new Error("the frame did not load");
		let s = await waitFor(frame, (x) => x.ready && x.screen === "title", "the title in the frame");
		const blocked = await frame.evaluate(() => {
			try {
				return window.localStorage ? "available" : "none";
			} catch {
				return "blocked";
			}
		});
		if (blocked !== "blocked") throw new Error(`localStorage is ${blocked} inside the sandbox; the test frame is not sandboxed like the Studio`);
		if (s.storage !== "memory") throw new Error(`player reports storage ${s.storage}, expected the memory fallback`);
		if (!(await frame.isVisible("#storage-note"))) throw new Error("no 'progress not saved' indicator");
		await frame.click(".title-actions .btn.primary");
		const steps = desktopPath.choose.slice(0, 4);
		for (const step of steps) {
			s = await waitFor(frame, atChoice, "choices in the frame", 30000);
			const i = matchChoice(s.choices, step);
			if (i < 0) throw new Error(`no choice matching ${JSON.stringify(step)}`);
			await frame.click(`.choice[data-index="${i}"]`);
			await waitFor(frame, (x) => x.turn === s.turn + 1, "the next turn");
		}
		s = await waitFor(frame, atChoice, "choices after 4 steps", 30000);
		await frame.click("#menu-btn");
		await frame.click('[data-setting="speed"] [data-value="quick"]');
		const sp = await state(frame);
		await frame.click("#menu-btn");
		lastFrame = await shot(page, "sandbox-frame.png");
		if (sp.settings.speed !== "quick") throw new Error("settings did not change in memory");
		record(name, true, `4 choices played in memory (storage ${s.storage}, saved ${s.saved}); settings work; indicator shown`, relOut(lastFrame));
	} catch (err) {
		record(name, false, String(err.message || err), relOut(lastFrame));
		await shot(page, "sandbox-failure.png").catch(() => {});
	}
	await ctx.close();
}

// ---------------------------------------------------------------- file://
async function fileUrl() {
	const ctx = await browser.newContext({ viewport: { width: 800, height: 700 } });
	const page = await ctx.newPage();
	watch(page, "file", true);
	const name = "browser: dist/index.html opens straight from file://";
	try {
		await page.goto(pathToFileURL(path.join(dist, "index.html")).href);
		await waitFor(page, (x) => x.ready && x.screen === "title", "the title");
		await page.click(".title-actions .btn.primary");
		const s = await waitFor(page, atChoice, "the first choice", 30000);
		record(name, true, `title, Begin and ${s.choices.length} choices from a plain folder`);
	} catch (err) {
		record(name, false, String(err.message || err));
	}
	await ctx.close();
}

try {
	await desktop();
	await phone();
	await sandbox();
	await fileUrl();
} finally {
	await browser.close();
	server.close();
}
record("browser: no console errors or page errors", consoleErrors.length === 0, consoleErrors.length ? consoleErrors.slice(0, 3).join(" | ") : "0 across all runs");
record("browser: no requests outside dist/ and no failed loads", outside.length + failed.length === 0, outside.length + failed.length ? [...outside, ...failed].slice(0, 3).join(" | ") : "every request went to the local dist/ server");
const ok = scenarios.every((s) => s.ok);
if (args.json) fs.writeFileSync(args.json, `${JSON.stringify({ ok, scenarios, summary }, null, 2)}\n`);
process.exit(ok ? 0 : 1);
