// Headless screenshots of every main route (or the routes given): phone and
// desktop, light and dark. Fails on page errors, console errors, non-2xx
// responses and sideways overflow. Reuses the phaser kit's Playwright and
// Chromium (nothing is downloaded):
//
//   node scripts/screenshots.mjs BASE_URL [OUT_DIR] [ROUTE...]
//
// Env: SLOPPIPE_PLAYWRIGHT_CORE  playwright-core package dir
//      PLAYWRIGHT_BROWSERS_PATH  the kit's ms-playwright dir
// Defaults point at the kit cache of the repo checkout this file lives in.
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const kit = join(repo, ".cache/kits/phaser");
const base = process.argv[2];
const out = resolve(process.argv[3] ?? "screenshots-out");
if (!base) {
	console.error("usage: node scripts/screenshots.mjs BASE_URL [OUT_DIR]");
	process.exit(2);
}
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(kit, "ms-playwright");
const coreDir =
	process.env.SLOPPIPE_PLAYWRIGHT_CORE ??
	join(kit, "prime/platformer/node_modules/playwright-core");
const { chromium } = createRequire(import.meta.url)(coreDir);

const given = process.argv.slice(4);
const routes = given.length
	? given
	: ["inbox", "games", "studio", "changes", "settings"];
const fileFor = (route) =>
	route.replace(/^\/+/, "").replace(/[^A-Za-z0-9._-]+/g, "_") || "root";
const viewports = {
	phone: {
		width: 390,
		height: 844,
		isMobile: true,
		hasTouch: true,
		deviceScaleFactor: 2,
	},
	desktop: {
		width: 1280,
		height: 800,
		isMobile: false,
		hasTouch: false,
		deviceScaleFactor: 1,
	},
};

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true });
const problems = [];
try {
	for (const [name, vp] of Object.entries(viewports)) {
		for (const scheme of ["light", "dark"]) {
			const context = await browser.newContext({
				viewport: { width: vp.width, height: vp.height },
				isMobile: vp.isMobile,
				hasTouch: vp.hasTouch,
				deviceScaleFactor: vp.deviceScaleFactor,
				colorScheme: scheme,
			});
			const page = await context.newPage();
			page.on("pageerror", (error) =>
				problems.push(`${name}/${scheme}: ${error.message}`),
			);
			page.on("console", (msg) => {
				if (msg.type() === "error")
					problems.push(`${name}/${scheme} console: ${msg.text()}`);
			});
			for (const route of routes) {
				const response = await page.goto(
					`${base}/${route.replace(/^\/+/, "")}`,
					{ waitUntil: "networkidle" },
				);
				if (!response?.ok())
					problems.push(`${route}: HTTP ${response?.status()}`);
				const overflow = await page.evaluate(
					() =>
						document.documentElement.scrollWidth -
						document.documentElement.clientWidth,
				);
				if (overflow > 1)
					problems.push(
						`${name}/${scheme} ${route}: ${overflow}px sideways overflow`,
					);
				const file = join(out, `${fileFor(route)}-${name}-${scheme}.png`);
				await page.screenshot({ path: file, fullPage: true });
				console.log(file);
			}
			await context.close();
		}
	}
} finally {
	await browser.close();
}
if (problems.length) {
	console.error(problems.join("\n"));
	process.exit(1);
}
