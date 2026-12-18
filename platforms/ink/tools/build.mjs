// Compile a game's ink story and bundle the static web player into dist/.
//
//   node build.mjs --game <dir> [--out <dir>] [--json <report.json>]
//
// Reads <game>/story/main.ink (and every file it INCLUDEs, only inside story/), prints every
// compiler message as `story/<file>.ink:<line>: <level>: <message>`, and on success writes
// <out> (default <game>/dist) atomically: web/ copied verbatim, ink.js (the pinned inkjs
// runtime), story.js (compiled story + metadata) and LICENSES.txt. No timestamps or absolute
// paths go into the bundle, so the same sources give the same bytes.
// Exit: 0 built (warnings allowed), 1 compile or bundle errors, 2 usage.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inkDir, inkRequire, inkRuntimePath, inkVersion, parseArgs, walk } from "./common.mjs";

const args = parseArgs(process.argv.slice(2));
if (!args.game) {
	console.error("usage: build.mjs --game <dir> [--out <dir>] [--json <file>]");
	process.exit(2);
}
const game = path.resolve(args.game);
const storyDir = path.join(game, "story");
const webDir = path.join(game, "web");
const out = path.resolve(args.out || path.join(game, "dist"));
const entry = path.join(storyDir, "main.ink");

const report = {
	ok: false,
	errors: [],
	warnings: [],
	todos: [],
	files: [],
	unincluded: [],
	endings: [],
	words: 0,
	bundle: null,
	problems: [],
};

function finish(code) {
	if (args.json) fs.writeFileSync(args.json, `${JSON.stringify(report, null, 2)}\n`);
	process.exit(code);
}

function relGame(p) {
	return path.relative(game, p).split(path.sep).join("/");
}

if (!fs.existsSync(entry)) {
	report.problems.push("story/main.ink is missing (the entry point every story starts from)");
	console.error("error: story/main.ink is missing");
	finish(1);
}
if (!fs.existsSync(path.join(webDir, "index.html"))) {
	report.problems.push("web/index.html is missing");
	console.error("error: web/index.html is missing");
	finish(1);
}

// ---------------------------------------------------------------- compile
const { Compiler, CompilerOptions, Story } = inkRequire("inkjs/full");
const loaded = new Set([path.resolve(entry)]);
const realStory = fs.realpathSync(storyDir);
const fileHandler = {
	ResolveInkFilename(name) {
		return path.resolve(storyDir, name);
	},
	LoadInkFileContents(full) {
		const real = fs.realpathSync(full);
		if (real !== realStory && !real.startsWith(realStory + path.sep))
			throw new Error(`INCLUDE outside story/: ${full}`);
		loaded.add(path.resolve(full));
		return fs.readFileSync(full, "utf8");
	},
};
// Messages name other files by absolute path ("on line 22 of /abs/story/main.ink"): make them
// relative to the game so logs carry no host paths.
const tidy = (text) => text.split(storyDir + path.sep).join("story/").replace(/"$/, "").trim();
const MSG = /^(ERROR|WARNING|TODO|RUNTIME ERROR|RUNTIME WARNING): '(.+?)' line (\d+): ([\s\S]*)$/;
function onMessage(message, type) {
	const m = MSG.exec(message);
	const level = type === 2 ? "error" : type === 1 ? "warning" : "todo";
	const item = m
		? { file: relGame(path.resolve(storyDir, m[2])), line: Number(m[3]), message: tidy(m[4]) }
		: { file: "story/main.ink", line: 0, message: tidy(message) };
	(level === "error" ? report.errors : level === "warning" ? report.warnings : report.todos).push(item);
}
const options = new CompilerOptions(entry, [], true, onMessage, fileHandler);
let compiled = null;
try {
	compiled = new Compiler(fs.readFileSync(entry, "utf8"), options).Compile();
} catch (err) {
	if (!report.errors.length)
		report.errors.push({ file: "story/main.ink", line: 0, message: String(err?.message || err) });
}
report.files = [...loaded].map(relGame).sort();
for (const f of walk(storyDir).filter((f) => f.endsWith(".ink"))) {
	if (!loaded.has(path.resolve(storyDir, f))) report.unincluded.push(`story/${f}`);
}
for (const [level, list] of [["error", report.errors], ["warning", report.warnings], ["todo", report.todos]]) {
	for (const d of list) console.error(`${d.file}:${d.line}: ${level}: ${d.message}`);
}
for (const f of report.unincluded) console.error(`${f}:1: warning: not INCLUDEd from story/main.ink, so it is not part of the story`);
if (report.errors.length || !compiled) {
	console.error(`compile failed: ${report.errors.length} error(s), ${report.warnings.length} warning(s)`);
	finish(1);
}
const json = compiled.ToJson();

// ---------------------------------------------------------------- metadata from the sources
// Endings: `# ending: <id> # ending-title: <Title>` on the ending's last line. Word count: prose only, an
// estimate (logic, diverts, tags and comments stripped).
const sources = report.files.map((f) => ({ f, text: fs.readFileSync(path.join(game, f), "utf8") }));
const endings = new Map();
const ENDING = /#\s*ending:\s*([a-z0-9][a-z0-9-]*)\s*(?=#|$)/m;
const ENDING_TITLE = /#\s*ending-title:\s*([^#]*?)\s*(?=#|$)/m;
let words = 0;
for (const { f, text } of sources) {
	const noBlock = text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
	noBlock.split("\n").forEach((raw, i) => {
		const line = raw.replace(/\/\/.*$/, "");
		const m = ENDING.exec(line);
		if (m && !endings.has(m[1])) endings.set(m[1], { id: m[1], title: ENDING_TITLE.exec(line)?.[1] || m[1], file: f, line: i + 1 });
		const t = line.trim();
		if (!t || /^(~|=|INCLUDE\b|VAR\b|CONST\b|LIST\b|EXTERNAL\b|TODO\b|#)/.test(t)) return;
		const prose = t
			.replace(/#.*$/, "")
			.replace(/->\s*[\w.]*/g, " ")
			.replace(/<-\s*[\w.]*/g, " ")
			.replace(/^[*+\-\s]+(\([\w]+\))?/, " ")
			.replace(/\{[^{}|:]*:/g, " ")
			.replace(/[{}|[\]<>]/g, " ");
		words += prose.split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;
	});
}
report.endings = [...endings.values()];
report.words = words;

const story = new Story(json);
const globalTags = story.globalTags || [];
const tagValue = (key) => {
	const re = new RegExp(`^${key}\\s*:\\s*(.+)$`, "i");
	for (const t of globalTags) {
		const m = re.exec(t.trim());
		if (m) return m[1].trim();
	}
	return null;
};
let slug = path.basename(game);
try {
	slug = JSON.parse(fs.readFileSync(path.join(game, "game.json"), "utf8")).slug || slug;
} catch {}
const inkFormat = JSON.parse(json).inkVersion;
const meta = {
	slug,
	title: tagValue("title") || slug,
	byline: tagValue("byline") || "",
	hash: createHash("sha256").update(json).digest("hex").slice(0, 16),
	endings: report.endings.map(({ id, title }) => ({ id, title })),
	words,
	inkFormat,
	runtime: { inkjs: inkVersion },
};

// ---------------------------------------------------------------- bundle
const tmp = `${out}.tmp`;
fs.rmSync(tmp, { recursive: true, force: true });
fs.mkdirSync(tmp, { recursive: true });
for (const f of walk(webDir)) {
	if (f.split("/").some((s) => s.startsWith("."))) continue;
	const dst = path.join(tmp, f);
	fs.mkdirSync(path.dirname(dst), { recursive: true });
	fs.copyFileSync(path.join(webDir, f), dst);
}
for (const reserved of ["ink.js", "story.js", "LICENSES.txt"]) {
	if (fs.existsSync(path.join(webDir, reserved))) report.problems.push(`web/${reserved} would be overwritten by the build; rename it`);
}
const runtime = fs.readFileSync(inkRuntimePath(), "utf8").replace(/\n\/\/# sourceMappingURL=\S+\s*$/, "\n");
fs.writeFileSync(path.join(tmp, "ink.js"), runtime);
fs.writeFileSync(
	path.join(tmp, "story.js"),
	`/* Generated by platforms/ink build from story/*.ink. Do not edit; edit the .ink files. */\nwindow.STORY = ${JSON.stringify({ meta, ink: JSON.parse(json) })};\n`,
);
const licence = fs.readFileSync(path.join(inkDir, "LICENSE.md"), "utf8");
fs.writeFileSync(
	path.join(tmp, "LICENSES.txt"),
	`ink.js is the inkjs runtime ${meta.runtime.inkjs} (https://github.com/y-lohse/inkjs), MIT licence:\n\n${licence.trim()}\n`,
);

// Self-contained: every src/href in HTML and url() in CSS is relative and exists; no file we
// wrote ourselves names an absolute URL. (LICENSES.txt is text for humans, not loaded.)
const files = walk(tmp);
for (const f of files) {
	if (!/\.(html?|css|js|mjs|json|svg)$/.test(f) || f === "ink.js") continue;
	const text = fs.readFileSync(path.join(tmp, f), "utf8");
	const refs = [];
	if (/\.html?$/.test(f)) for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/gi)) refs.push(m[1]);
	if (/\.(css|html?|svg)$/.test(f)) for (const m of text.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) refs.push(m[1]);
	for (const r of refs) {
		if (/^(data:|#|blob:)/i.test(r)) continue;
		if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(r)) {
			report.problems.push(`${f}: absolute reference ${r} (the bundle must work from any folder, offline)`);
			continue;
		}
		const target = path.normalize(path.join(path.dirname(path.join(tmp, f)), r.split(/[?#]/)[0]));
		if (!fs.existsSync(target)) report.problems.push(`${f}: references missing file ${r}`);
	}
	if (f !== "story.js") {
		const abs = text.match(/\b(?:https?|wss?):\/\/[^\s"'`)<>]+/i);
		if (abs) report.problems.push(`${f}: absolute URL ${abs[0]} (no network at runtime)`);
	}
}
const index = fs.readFileSync(path.join(tmp, "index.html"), "utf8");
for (const need of ["ink.js", "story.js"]) {
	if (!new RegExp(`src=["']\\.?/?${need.replace(".", "\\.")}["']`).test(index))
		report.problems.push(`index.html must load ${need} with a relative <script src="${need}">`);
}
if (/type\s*=\s*["']module["']/i.test(index))
	report.problems.push("index.html uses a module script: use classic scripts so dist/ works from file:// and in sandboxed frames");
if (report.problems.length) {
	for (const p of report.problems) console.error(`bundle: ${p}`);
	fs.rmSync(tmp, { recursive: true, force: true });
	finish(1);
}
fs.rmSync(out, { recursive: true, force: true });
fs.renameSync(tmp, out);
const manifest = files.sort().map((f) => `${f} ${createHash("sha256").update(fs.readFileSync(path.join(out, f))).digest("hex")}\n`).join("");
report.bundle = {
	dir: out,
	files: files.length,
	bytes: files.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0),
	sha256: createHash("sha256").update(manifest).digest("hex"),
};
report.meta = meta;
report.ok = true;
console.error(
	`built ${relGame(out) || "."}: ${files.length} files, ${report.bundle.bytes} bytes; ` +
		`${report.files.length} ink file(s), ~${words} words, ${report.endings.length} ending(s), ` +
		`${report.warnings.length} warning(s), ${report.todos.length} TODO(s)`,
);
finish(0);
