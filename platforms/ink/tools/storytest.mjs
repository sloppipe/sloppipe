// Story-level tests for a built ink game: scripted choice paths plus a coverage walk.
//
//   node storytest.mjs --game <dir> [--paths tests/paths.json] [--json out.json]
//                      [--max-states N] [--max-depth N] [--no-walk]
//
// Plays dist/story.js with the same inkjs runtime the web player ships. Read-only: it only
// chooses choices and reads text, tags and variables, never sets state.
//
// paths.json: {"walk": {"maxStates": 40000, "maxDepth": 400},
//              "paths": [{"name", "seed"?, "choose": ["substring" | 1-based index, ...],
//                         "expect": {"ending"?, "vars"?, "text"?, "notText"?, "tags"?, "visited"?,
//                                    "choices"?, "notChoices"?},
//                         "browser"?: "desktop" | "phone" | "both"}]}
// Exit: 0 all passed, 1 something failed, 2 usage.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inkRequire, loadBundle, parseArgs } from "./common.mjs";

const args = parseArgs(process.argv.slice(2));
if (!args.game) {
	console.error("usage: storytest.mjs --game <dir> [--paths file] [--json file]");
	process.exit(2);
}
const game = path.resolve(args.game);
const bundle = loadBundle(path.join(game, "dist", "story.js"));
const { Story, InkList } = inkRequire("inkjs");
const pathsFile = path.resolve(game, args.paths || "tests/paths.json");
let spec = { paths: [] };
try {
	spec = JSON.parse(fs.readFileSync(pathsFile, "utf8"));
} catch (err) {
	console.error(`cannot read ${pathsFile}: ${err.message}`);
	process.exit(2);
}
const MARKER = /\b(TODO|TBD|FIXME|XXX)\b|\[\[[^\]]*\]\]|\{\{[^}]*\}\}/;
const ENDING_TAG = /^ending:\s*([a-z0-9][a-z0-9-]*)/i;
const MAX_LINES = 5000;
const GENERATED = /^(c-\d+|g-\d+|s|\d+|\$r\d*|b)$/;

function newStory(seed) {
	const s = new Story(bundle.ink);
	const problems = [];
	s.onError = (message, type) => problems.push({ level: type === 2 ? "error" : "warning", message });
	if (seed !== undefined) s.state.storySeed = seed;
	return { s, problems };
}

/** Continue until a choice point or the end. Returns the lines seen. */
function collect(s, problems) {
	const lines = [];
	let n = 0;
	while (s.canContinue) {
		if (++n > MAX_LINES) {
			problems.push({ level: "error", message: `more than ${MAX_LINES} lines without a choice (runaway loop?)` });
			break;
		}
		let text;
		try {
			text = s.Continue();
		} catch (err) {
			problems.push({ level: "error", message: String(err?.message || err) });
			break;
		}
		lines.push({ text: text.trim(), tags: (s.currentTags || []).map((t) => t.trim()) });
	}
	return lines;
}

function endingOf(lines) {
	for (let i = lines.length - 1; i >= 0; i--) {
		for (const t of lines[i].tags) {
			const m = ENDING_TAG.exec(t);
			if (m) return m[1];
		}
	}
	return null;
}

function valueOf(v) {
	if (v instanceof InkList || (v && typeof v === "object" && typeof v.orderedItems !== "undefined")) {
		return v.orderedItems.map((kv) => kv.Key.itemName).sort();
	}
	return v;
}

function globals(s) {
	const out = {};
	const vs = s.variablesState;
	const names = vs._globalVariables ? [...vs._globalVariables.keys()] : [];
	for (const n of names.sort()) out[n] = valueOf(vs.$(n));
	return out;
}

function same(a, b) {
	if (Array.isArray(b)) return Array.isArray(a) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
	return a === b;
}

// ---------------------------------------------------------------- scripted paths
function runPath(p) {
	const { s, problems } = newStory(p.seed ?? 1);
	const transcript = [];
	const fails = [];
	const tagsSeen = new Set();
	const push = (lines) => {
		for (const l of lines) {
			transcript.push(l.text);
			for (const t of l.tags) tagsSeen.add(t);
		}
	};
	push(collect(s, problems));
	let lastLines = [];
	(p.choose || []).forEach((step, k) => {
		if (fails.length) return;
		const choices = s.currentChoices;
		let pick = -1;
		if (typeof step === "number") pick = step - 1 < choices.length ? step - 1 : -1;
		else {
			const want = String(step).toLowerCase();
			const hits = choices.filter((c) => c.text.toLowerCase().includes(want));
			if (hits.length > 1) {
				const exact = hits.filter((c) => c.text.toLowerCase() === want);
				if (exact.length === 1) pick = exact[0].index;
				else {
					fails.push(`step ${k + 1}: "${step}" matches ${hits.length} choices: ${hits.map((c) => JSON.stringify(c.text)).join(", ")}`);
					return;
				}
			} else if (hits.length === 1) pick = hits[0].index;
		}
		if (pick < 0) {
			fails.push(`step ${k + 1}: no choice matching ${JSON.stringify(step)}; choices were ${choices.map((c) => JSON.stringify(c.text)).join(", ") || "none (story ended)"}`);
			return;
		}
		transcript.push(`> ${choices[pick].text}`);
		s.ChooseChoiceIndex(pick);
		lastLines = collect(s, problems);
		push(lastLines);
	});
	const ended = !s.canContinue && s.currentChoices.length === 0;
	const ending = ended ? endingOf(lastLines.length ? lastLines : []) : null;
	const e = p.expect || {};
	if (!fails.length) {
		if (e.ending !== undefined) {
			if (!ended) fails.push(`expected ending "${e.ending}" but the story is still at a choice: ${s.currentChoices.map((c) => JSON.stringify(c.text)).join(", ")}`);
			else if (ending !== e.ending) fails.push(`expected ending "${e.ending}", got ${ending ? `"${ending}"` : "an end with no ending tag"}`);
		}
		const vars = globals(s);
		for (const [k, v] of Object.entries(e.vars || {})) {
			if (!(k in vars)) fails.push(`variable ${k} does not exist`);
			else if (!same(vars[k], v)) fails.push(`${k} = ${JSON.stringify(vars[k])}, expected ${JSON.stringify(v)}`);
		}
		const all = transcript.join("\n");
		for (const t of e.text || []) if (!all.includes(t)) fails.push(`text not shown: ${JSON.stringify(t)}`);
		for (const t of e.notText || []) if (all.includes(t)) fails.push(`text shown but should not be: ${JSON.stringify(t)}`);
		for (const t of e.tags || []) if (!tagsSeen.has(t)) fails.push(`tag never seen: #${t}`);
		const offered = s.currentChoices.map((c) => c.text.toLowerCase());
		for (const t of e.choices || []) if (!offered.some((c) => c.includes(t.toLowerCase()))) fails.push(`choice not offered at the end of the path: ${JSON.stringify(t)} (offered: ${offered.join(" | ") || "none"})`);
		for (const t of e.notChoices || []) if (offered.some((c) => c.includes(t.toLowerCase()))) fails.push(`choice offered but should not be: ${JSON.stringify(t)}`);
		for (const k of e.visited || []) {
			let n = 0;
			try {
				n = s.state.VisitCountAtPathString(k);
			} catch {}
			if (!(n > 0)) fails.push(`never visited: ${k}`);
		}
	}
	for (const pr of problems) fails.push(`runtime ${pr.level}: ${pr.message}`);
	const words = transcript.filter((t) => !t.startsWith("> ")).join(" ").split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;
	const choicesMade = (p.choose || []).length;
	return {
		name: p.name,
		ok: fails.length === 0,
		fails,
		ending,
		choices: choicesMade,
		words,
		// Reading at 200 words a minute plus about four seconds per decision.
		minutes: Math.round((words / 200 + (choicesMade * 4) / 60) * 10) / 10,
		vars: globals(s),
		transcript,
	};
}

// ---------------------------------------------------------------- coverage walk
function namedContainers(json) {
	const out = [];
	const internal = /^(c-\d+|g-\d+|s|global decl|\$.*|#.*)$/;
	const named = (arr) => {
		const last = Array.isArray(arr) ? arr[arr.length - 1] : null;
		return last && typeof last === "object" && !Array.isArray(last) ? last : {};
	};
	for (const [knot, body] of Object.entries(named(json.root))) {
		if (internal.test(knot) || !Array.isArray(body)) continue;
		out.push(knot);
		for (const [stitch, sb] of Object.entries(named(body))) {
			if (internal.test(stitch) || !Array.isArray(sb)) continue;
			out.push(`${knot}.${stitch}`);
		}
	}
	return out;
}

function walkStory(bounds) {
	const maxStates = bounds.maxStates ?? 40000;
	const maxDepth = bounds.maxDepth ?? 400;
	const seen = new Map();
	const endings = {};
	const deadEnds = [];
	const errors = [];
	const warnings = [];
	const markers = [];
	const visited = new Set();
	const paragraphs = new Set();
	const knots = namedContainers(bundle.ink);
	let states = 0;
	let truncated = false;
	let depthCut = 0;

	const { s, problems } = newStory(1);
	const note = (lines, trail) => {
		for (const l of lines) {
			if (l.text) paragraphs.add(l.text);
			const hit = MARKER.exec(l.text) || l.tags.map((t) => MARKER.exec(t)).find(Boolean);
			if (hit && markers.length < 50) markers.push({ text: l.text || l.tags.join(" "), path: trail });
		}
		for (const pr of problems.splice(0)) {
			const list = pr.level === "error" ? errors : warnings;
			if (list.length < 50) list.push({ message: pr.message, path: trail });
		}
	};
	const authoredCache = new Map();
	/** Record visits and return the dedupe key for the current choice point (no serialisation). */
	const visitAndKey = () => {
		const counts = s.state.visitCounts instanceof Map ? s.state.visitCounts : new Map(Object.entries(JSON.parse(s.state.ToJson()).visitCounts || {}));
		const vc = [];
		for (const [k, n] of counts) {
			if (!(n > 0)) continue;
			visited.add(k);
			// Visited knots, stitches and labels only: generated choice/gather containers would make
			// every path unique, and two paths that saw the same places in the same state play alike.
			let authored = authoredCache.get(k);
			if (authored === undefined) authoredCache.set(k, (authored = !k.split(".").some((c) => GENERATED.test(c))));
			if (authored) vc.push(k);
		}
		vc.sort();
		const vars = Object.entries(globals(s)).map(([k, v]) => `${k}=${JSON.stringify(v)}`);
		const ch = s.currentChoices.map((c) => `${c.text}\u0000${c.pathStringOnChoice}`);
		return createHash("sha1").update(JSON.stringify([vars, vc, ch])).digest("hex");
	};

	// Depth-first, so the first child of every choice point is explored straight from the live
	// state; only the other children restore a saved copy. A state is skipped when it was already
	// seen, unless it was cut at the depth bound and is now reached sooner.
	const explore = (lines, trail) => {
		const key = visitAndKey();
		if (s.currentChoices.length === 0) {
			const end = endingOf(lines);
			if (end) {
				if (!endings[end] || endings[end].path.length > trail.length) endings[end] = { path: trail };
			} else if (deadEnds.length < 50) {
				deadEnds.push({ path: trail, last: lines.map((l) => l.text).filter(Boolean).slice(-2) });
			}
			return;
		}
		const before = seen.get(key);
		if (before !== undefined && (before < maxDepth || trail.length >= before)) return;
		seen.set(key, trail.length);
		if (trail.length >= maxDepth) {
			depthCut++;
			return;
		}
		if (states >= maxStates) {
			truncated = true;
			return;
		}
		states++;
		const choices = s.currentChoices.map((c) => c.text);
		const saved = choices.length > 1 ? s.state.ToJson() : null;
		for (let i = 0; i < choices.length; i++) {
			if (i > 0) s.state.LoadJson(saved);
			const next = [...trail, choices[i]];
			try {
				s.ChooseChoiceIndex(i);
			} catch (err) {
				errors.push({ message: String(err?.message || err), path: next });
				continue;
			}
			const out = collect(s, problems);
			note(out, next);
			explore(out, next);
		}
	};
	const first = collect(s, problems);
	note(first, []);
	explore(first, []);
	const declared = (bundle.meta.endings || []).map((e) => e.id);
	const reached = Object.keys(endings).sort();
	const words = [...paragraphs].join(" ").split(/\s+/).filter((w) => /[A-Za-z]/.test(w)).length;
	return {
		states,
		truncated,
		depthCut,
		bounds: { maxStates, maxDepth },
		complete: !truncated && depthCut === 0,
		declaredEndings: declared,
		endings,
		reached,
		unreached: declared.filter((d) => !endings[d]),
		undeclared: reached.filter((r) => !declared.includes(r)),
		deadEnds,
		errors,
		warnings,
		markers,
		knots: { total: knots.length, visited: knots.filter((k) => visited.has(k)).length, unvisited: knots.filter((k) => !visited.has(k)) },
		reachableWords: words,
	};
}

// ---------------------------------------------------------------- report
const results = (spec.paths || []).map(runPath);
const walk = args["no-walk"] ? null : walkStory({ ...(spec.walk || {}), ...(args["max-states"] ? { maxStates: Number(args["max-states"]) } : {}), ...(args["max-depth"] ? { maxDepth: Number(args["max-depth"]) } : {}) });
const scenarios = results.map((r) => ({
	name: `path: ${r.name}`,
	ok: r.ok,
	detail: r.ok
		? `${r.choices} choices, ${r.words} words (~${r.minutes} min), ending ${r.ending ?? "-"}`
		: r.fails.slice(0, 3).join("; "),
}));
if (!results.length) scenarios.push({ name: "paths", ok: false, detail: `no paths in ${path.relative(game, pathsFile)}` });
if (walk) {
	const trail = (p) => (p.length > 6 ? `${p.slice(0, 2).join(" > ")} > ... > ${p.slice(-3).join(" > ")}` : p.join(" > ")) || "(start)";
	const scope = `${walk.states} states${walk.truncated ? ` (TRUNCATED at ${walk.bounds.maxStates})` : ""}${walk.depthCut ? `, ${walk.depthCut} cut at depth ${walk.bounds.maxDepth}` : ""}`;
	scenarios.push(
		{ name: "coverage: walk finished inside its bounds", ok: walk.complete, detail: scope },
		{ name: "coverage: no dead ends (every end carries an ending tag)", ok: walk.deadEnds.length === 0, detail: walk.deadEnds.length ? `${walk.deadEnds.length} dead end(s), e.g. ${trail(walk.deadEnds[0].path)}` : scope },
		{ name: "coverage: no runtime errors or warnings", ok: walk.errors.length + walk.warnings.length === 0, detail: walk.errors.length + walk.warnings.length ? `${walk.errors[0]?.message || walk.warnings[0]?.message} after ${trail((walk.errors[0] || walk.warnings[0]).path)}` : "0 errors, 0 warnings" },
		{ name: "coverage: every declared ending is reachable", ok: walk.unreached.length === 0 && walk.declaredEndings.length > 0 && walk.undeclared.length === 0, detail: `${walk.reached.length}/${walk.declaredEndings.length} reached${walk.unreached.length ? `; unreached: ${walk.unreached.join(", ")}` : ""}${walk.undeclared.length ? `; ending tags the build did not find: ${walk.undeclared.join(", ")}` : ""}` },
		{ name: "coverage: every knot and stitch is reached", ok: walk.knots.unvisited.length === 0, detail: `${walk.knots.visited}/${walk.knots.total}${walk.knots.unvisited.length ? `; never reached: ${walk.knots.unvisited.slice(0, 8).join(", ")}` : ""}` },
		{ name: "coverage: no missing-content markers in reachable text", ok: walk.markers.length === 0, detail: walk.markers.length ? `${JSON.stringify(walk.markers[0].text.slice(0, 80))} after ${trail(walk.markers[0].path)}` : "none (TODO, TBD, FIXME, XXX, [[...]], {{...}})" },
	);
}
const ok = scenarios.every((x) => x.ok);
for (const sc of scenarios) console.error(`${sc.ok ? "PASS" : "FAIL"}  ${sc.name}  ${sc.detail}`);
if (args.json) {
	fs.writeFileSync(args.json, `${JSON.stringify({ ok, scenarios, paths: results, walk }, null, 2)}\n`);
}
process.exit(ok ? 0 : 1);
