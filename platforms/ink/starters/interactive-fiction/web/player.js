/* Web player for an ink story built by platforms/ink. Plain script, no modules and no network:
 * it runs from file://, from any static folder and inside a sandboxed frame with no storage.
 *
 * Reads window.inkjs (ink.js) and window.STORY (story.js, generated from story/*.ink).
 * Tags it understands (see README.md):
 *   global:  # title: T   # byline: B   # stat: <variable> / <Label>
 *   line:    # scene: Heading (new page)   # clear   # class: name
 *   end:     # ending: id   # ending-title: Title
 * Text: _italic_ and **bold**.
 * Read-only test hook: window.__INK_STATE__ (a frozen snapshot, replaced after every change).
 */
(function () {
	"use strict";

	var STORY = window.STORY;
	var meta = STORY.meta;
	var KEY = "ink:" + meta.slug;
	var $ = function (id) { return document.getElementById(id); };
	var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	// ------------------------------------------------------------ storage (with a memory fallback)
	// A sandboxed frame without allow-same-origin throws on any localStorage access, and private
	// modes can refuse writes: fall back to memory and say so with a quiet header icon.
	var memory = {};
	var store = (function () {
		try {
			var ls = window.localStorage;
			var probe = KEY + ":probe";
			ls.setItem(probe, "1");
			ls.removeItem(probe);
			return { kind: "local", ls: ls };
		} catch (e) {
			return { kind: "memory", ls: null };
		}
	})();
	function sget(k) {
		if (store.ls) { try { return store.ls.getItem(k); } catch (e) { /* fall through */ } }
		return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null;
	}
	function sset(k, v) {
		memory[k] = v;
		if (!store.ls) return false;
		try { store.ls.setItem(k, v); return true; } catch (e) { store.kind = "memory"; store.ls = null; showStorageNote(); return false; }
	}
	function sdel(k) {
		delete memory[k];
		if (store.ls) { try { store.ls.removeItem(k); } catch (e) { /* ignore */ } }
	}
	function sjson(k, fallback) {
		try { var v = sget(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
	}

	// ------------------------------------------------------------ settings
	var settings = sjson(KEY + ":settings", {});
	settings.theme = settings.theme || "auto";
	settings.speed = settings.speed || (reduceMotion ? "instant" : "gentle");
	settings.size = settings.size || "m";
	var darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

	function applySettings() {
		var dark = settings.theme === "dark" || (settings.theme === "auto" && darkQuery && darkQuery.matches);
		document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
		document.documentElement.setAttribute("data-size", settings.size);
		document.documentElement.setAttribute("data-speed", settings.speed);
		var tc = document.querySelector('meta[name="theme-color"]');
		if (tc) tc.setAttribute("content", dark ? "#13171b" : "#f3eee4");
		var segs = document.querySelectorAll(".seg");
		for (var i = 0; i < segs.length; i++) {
			var name = segs[i].getAttribute("data-setting");
			var btns = segs[i].querySelectorAll("button");
			for (var j = 0; j < btns.length; j++) {
				var on = btns[j].getAttribute("data-value") === settings[name];
				btns[j].setAttribute("aria-pressed", on ? "true" : "false");
			}
		}
	}
	if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener("change", applySettings);

	// ------------------------------------------------------------ story
	var story = null;
	var turn = 0;
	var busy = false;
	var finishReveal = null;
	var ended = false;
	var ending = null;
	var resumed = false;
	var lastSaved = false;
	var errors = [];
	var log = []; // the current page: [{t: text, c: class, k: kind}] (kind: "p", "scene", "chosen")
	var screen = "title";
	var stats = [];

	function tagValue(tags, key) {
		var re = new RegExp("^" + key + "\\s*:\\s*(.*)$", "i");
		for (var i = 0; i < (tags || []).length; i++) {
			var m = re.exec(String(tags[i]).trim());
			if (m) return m[1].trim();
		}
		return null;
	}
	function tagsNamed(tags, key) {
		var out = [];
		var re = new RegExp("^" + key + "\\s*:\\s*(.*)$", "i");
		for (var i = 0; i < (tags || []).length; i++) {
			var m = re.exec(String(tags[i]).trim());
			if (m) out.push(m[1].trim());
		}
		return out;
	}

	function newStory() {
		var s = new inkjs.Story(STORY.ink);
		s.onError = function (message, type) {
			errors.push(String(message));
			if (type === 2 || type === undefined) console.error("ink: " + message);
			else console.warn("ink: " + message);
		};
		return s;
	}

	var globalTags = (function () { try { return newStory().globalTags || []; } catch (e) { return []; } })();
	var title = tagValue(globalTags, "title") || meta.title || meta.slug;
	var byline = tagValue(globalTags, "byline") || meta.byline || "";
	stats = tagsNamed(globalTags, "stat").map(function (v) {
		var parts = v.split("/");
		return { name: parts[0].trim(), label: (parts[1] || parts[0]).trim() };
	});

	// ------------------------------------------------------------ text
	function escapeHtml(s) {
		return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
	}
	/** Straight quotes to curly ones: write "plain" quotes in ink, the player sets them. */
	function smart(s) {
		return s
			.replace(/(^|[\s([{\u2014-])"/g, "$1\u201c")
			.replace(/"/g, "\u201d")
			.replace(/(^|[\s([{\u2014-])'(?=\w)/g, "$1\u2018")
			.replace(/'/g, "\u2019");
	}
	function inline(s) {
		return escapeHtml(smart(s))
			.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
			.replace(/(^|[\s(\u201c"'\u2018-])_(.+?)_(?=$|[\s.,;:!?)\u201d"'\u2019-])/g, "$1<em>$2</em>");
	}
	function valueText(v) {
		if (v && typeof v === "object" && v.orderedItems) {
			return v.orderedItems.map(function (kv) { return kv.Key.itemName.replace(/_/g, " "); }).join(", ") || "\u2014";
		}
		if (typeof v === "boolean") return v ? "yes" : "no";
		return v === null || v === undefined ? "" : String(v);
	}

	// ------------------------------------------------------------ rendering
	var storyEl = $("story");
	var choicesEl = $("choices");

	function paragraph(item, delay) {
		var el;
		if (item.k === "scene") {
			el = document.createElement("h2");
			el.className = "scene";
			el.textContent = item.t;
		} else {
			el = document.createElement("p");
			el.className = (item.k === "chosen" ? "chosen" : "") + (item.c ? " " + item.c : "");
			el.innerHTML = inline(item.t);
		}
		if (delay !== null && delay !== undefined) {
			el.classList.add("enter");
			el.style.animationDelay = delay + "ms";
		}
		storyEl.appendChild(el);
		return el;
	}

	function clearPage() {
		storyEl.innerHTML = "";
		log = [];
	}

	function renderStats() {
		var box = $("stats");
		box.innerHTML = "";
		if (!story || screen === "title") return;
		stats.forEach(function (st) {
			var v;
			try { v = story.variablesState.$(st.name); } catch (e) { v = undefined; }
			if (v === undefined || v === null) return;
			var chip = document.createElement("span");
			chip.className = "stat";
			chip.title = st.label;
			chip.innerHTML = '<span class="stat-label">' + escapeHtml(st.label) + '</span> <span class="stat-value">' + escapeHtml(valueText(v)) + "</span>";
			box.appendChild(chip);
		});
	}

	function foundEndings() {
		var list = sjson(KEY + ":endings", []);
		return Array.isArray(list) ? list : [];
	}
	function renderFound(el) {
		var all = meta.endings || [];
		var found = foundEndings();
		if (!all.length || !found.length) { el.innerHTML = ""; el.hidden = true; return; }
		el.hidden = false;
		var have = all.filter(function (e) { return found.indexOf(e.id) >= 0; });
		var dots = all.map(function (e) {
			var on = found.indexOf(e.id) >= 0;
			return '<span class="dot' + (on ? " on" : "") + '" title="' + escapeHtml(on ? e.title : "Not found yet") + '"></span>';
		}).join("");
		el.innerHTML = '<span class="dots" aria-hidden="true">' + dots + '</span><span class="found-count" title="' +
			escapeHtml(have.map(function (e) { return e.title; }).join(" \u00b7 ")) + '">' + have.length + " of " + all.length + " endings</span>";
	}

	function setScreen(name) {
		screen = name;
		$("app").setAttribute("data-screen", name);
		$("title-screen").hidden = name !== "title";
		storyEl.hidden = name === "title";
		choicesEl.hidden = name === "title";
		$("ending-card").hidden = name !== "ending";
		renderStats();
	}

	// ------------------------------------------------------------ flow
	function lines() {
		var out = [];
		var guard = 0;
		while (story.canContinue && guard++ < 2000) {
			var text;
			try { text = story.Continue(); } catch (e) { errors.push(String(e && e.message || e)); console.error("ink: " + (e && e.message || e)); break; }
			out.push({ text: text.trim(), tags: (story.currentTags || []).map(function (t) { return String(t).trim(); }) });
		}
		return out;
	}

	/** Append story output, animate it, then show choices or the ending. */
	function show(out, chosenText) {
		var items = [];
		if (chosenText) items.push({ t: chosenText, k: "chosen" });
		out.forEach(function (l) {
			var scene = tagValue(l.tags, "scene");
			if (scene !== null || l.tags.indexOf("clear") >= 0) {
				items = items.filter(function (x) { return x.k !== "chosen"; });
				items.push({ clear: true });
				if (scene) items.push({ t: scene, k: "scene" });
			}
			var end = tagValue(l.tags, "ending");
			if (end) ending = end;
			if (l.text) items.push({ t: l.text, c: (tagValue(l.tags, "class") || "").replace(/[^a-z0-9 _-]/gi, ""), k: "p" });
		});
		var acc = 0;
		var firstNew = null;
		var hadClear = false;
		items.forEach(function (it, idx) {
			if (it.clear) { clearPage(); hadClear = true; acc = 0; return; }
			var delay = null;
			if (settings.speed === "quick") delay = idx * 70;
			else if (settings.speed === "gentle") { delay = acc; acc += Math.min(900, 220 + it.t.length * 5); }
			var el = paragraph(it, delay);
			log.push({ t: it.t, c: it.c || "", k: it.k });
			if (!firstNew) firstNew = el;
		});
		if (log.length > 120) log = log.slice(-120);
		choicesEl.innerHTML = "";
		ended = !story.canContinue && story.currentChoices.length === 0;
		renderStats();
		if (hadClear) window.scrollTo(0, 0);
		else if (firstNew) firstNew.scrollIntoView({ block: "start", behavior: settings.speed === "instant" ? "auto" : "smooth" });
		var total = settings.speed === "gentle" ? acc + 500 : settings.speed === "quick" ? items.length * 70 + 260 : 0;
		busy = total > 0;
		publish();
		var done = function () {
			if (!busy) return;
			busy = false;
			finishReveal = null;
			var entering = storyEl.querySelectorAll(".enter");
			for (var i = 0; i < entering.length; i++) entering[i].classList.add("shown");
			afterReveal();
		};
		if (busy) {
			finishReveal = done;
			setTimeout(done, total);
		} else afterReveal();
	}

	function afterReveal() {
		if (ended) return showEnding();
		renderChoices();
		save();
		publish();
	}

	function renderChoices() {
		choicesEl.innerHTML = "";
		story.currentChoices.forEach(function (c, i) {
			var b = document.createElement("button");
			b.type = "button";
			b.className = "choice";
			b.setAttribute("data-index", String(i));
			b.innerHTML = (i < 9 ? '<span class="num" aria-hidden="true">' + (i + 1) + "</span>" : "") + '<span class="txt">' + inline(c.text) + "</span>";
			if (i < 9) b.title = "Press " + (i + 1);
			b.addEventListener("click", function () { choose(i); });
			choicesEl.appendChild(b);
		});
	}

	function choose(i) {
		if (busy || ended || !story || i < 0 || i >= story.currentChoices.length) return;
		var text = story.currentChoices[i].text;
		story.ChooseChoiceIndex(i);
		turn++;
		show(lines(), text);
	}

	function showEnding() {
		var info = (meta.endings || []).filter(function (e) { return e.id === ending; })[0];
		$("ending-title").textContent = info ? info.title : ending ? ending : "The End";
		if (ending) {
			var list = foundEndings();
			if (list.indexOf(ending) < 0) list.push(ending);
			sset(KEY + ":endings", JSON.stringify(list));
		}
		sdel(KEY + ":save");
		renderFound($("found-end"));
		renderFound($("found-menu"));
		setScreen("ending");
		$("ending-card").scrollIntoView({ block: "nearest", behavior: settings.speed === "instant" ? "auto" : "smooth" });
		publish();
	}

	function save() {
		if (!story || ended) return;
		lastSaved = sset(KEY + ":save", JSON.stringify({ hash: meta.hash, turn: turn, state: story.state.ToJson(), log: log }));
	}

	function begin() {
		story = newStory();
		turn = 0;
		ended = false;
		ending = null;
		resumed = false;
		errors = [];
		clearPage();
		sdel(KEY + ":save");
		setScreen("story");
		show(lines(), null);
	}

	function resume() {
		var data = sjson(KEY + ":save", null);
		if (!data) return begin();
		try {
			story = newStory();
			story.state.LoadJson(data.state);
		} catch (e) {
			sdel(KEY + ":save");
			return begin();
		}
		turn = data.turn || 0;
		ended = false;
		ending = null;
		resumed = true;
		clearPage();
		setScreen("story");
		(data.log || []).forEach(function (it) { paragraph(it, null); log.push(it); });
		renderChoices();
		renderStats();
		var last = storyEl.lastElementChild;
		if (last) last.scrollIntoView({ block: "end" });
		publish();
	}

	function hasSave() {
		var data = sjson(KEY + ":save", null);
		return !!(data && data.state);
	}

	function showTitle(focusFirst) {
		closeMenu();
		setScreen("title");
		var actions = $("title-actions");
		actions.innerHTML = "";
		var mk = function (label, cls, fn, tip) {
			var b = document.createElement("button");
			b.type = "button";
			b.className = "btn " + cls;
			b.textContent = label;
			if (tip) b.title = tip;
			b.addEventListener("click", fn);
			actions.appendChild(b);
			return b;
		};
		if (hasSave()) {
			mk("Continue", "primary", resume, "Pick up where you left off");
			var fresh = mk("New story", "", function () {
				fresh.hidden = true;
				var box = document.createElement("div");
				box.className = "confirm";
				box.innerHTML = "<span>Lose your place?</span>";
				var yes = document.createElement("button");
				yes.type = "button";
				yes.className = "btn danger";
				yes.textContent = "Start over";
				yes.addEventListener("click", begin);
				var no = document.createElement("button");
				no.type = "button";
				no.className = "btn";
				no.textContent = "Cancel";
				no.addEventListener("click", function () { box.remove(); fresh.hidden = false; fresh.focus(); });
				box.appendChild(yes);
				box.appendChild(no);
				actions.appendChild(box);
				no.focus();
			}, "Start again from the beginning");
		} else {
			mk("Begin", "primary", begin);
		}
		renderFound($("found-title"));
		window.scrollTo(0, 0);
		publish();
		// Focus only after a user action: sandboxed frames refuse focus without one (and log it).
		var first = actions.querySelector("button");
		if (focusFirst === true && first && !matchMedia("(pointer: coarse)").matches) first.focus({ preventScroll: true });
	}

	// ------------------------------------------------------------ menu
	var menuReturn = null;
	function openMenu() {
		menuReturn = document.activeElement;
		$("menu").hidden = false;
		$("menu-scrim").hidden = false;
		$("menu-btn").setAttribute("aria-expanded", "true");
		renderFound($("found-menu"));
		$("restart-row").querySelector(".confirm").hidden = true;
		$("restart").hidden = false;
		$("restart").disabled = screen === "title";
		var on = $("menu").querySelector('[aria-pressed="true"]');
		if (on) on.focus({ preventScroll: true });
		publish();
	}
	function closeMenu() {
		if ($("menu").hidden) return;
		$("menu").hidden = true;
		$("menu-scrim").hidden = true;
		$("menu-btn").setAttribute("aria-expanded", "false");
		if (document.activeElement && $("menu").contains(document.activeElement)) document.activeElement.blur();
		if (menuReturn && menuReturn !== document.body && menuReturn.offsetParent !== null) menuReturn.focus({ preventScroll: true });
		menuReturn = null;
		publish();
	}
	$("menu-btn").addEventListener("click", function () { if ($("menu").hidden) openMenu(); else closeMenu(); });
	$("menu-scrim").addEventListener("click", closeMenu);
	Array.prototype.forEach.call(document.querySelectorAll(".seg button"), function (b) {
		b.addEventListener("click", function () {
			settings[b.parentNode.getAttribute("data-setting")] = b.getAttribute("data-value");
			sset(KEY + ":settings", JSON.stringify(settings));
			applySettings();
			publish();
		});
	});
	$("restart").addEventListener("click", function () {
		$("restart").hidden = true;
		$("restart-row").querySelector(".confirm").hidden = false;
		$("restart-no").focus();
	});
	$("restart-no").addEventListener("click", function () {
		$("restart-row").querySelector(".confirm").hidden = true;
		$("restart").hidden = false;
		$("restart").focus();
	});
	$("restart-yes").addEventListener("click", function () { closeMenu(); begin(); });
	$("again").addEventListener("click", begin);
	$("to-title").addEventListener("click", function () { showTitle(true); });
	$("home").addEventListener("click", function () { save(); showTitle(true); });

	// ------------------------------------------------------------ input
	function skip() {
		if (busy && finishReveal) {
			var entering = storyEl.querySelectorAll(".enter");
			for (var i = 0; i < entering.length; i++) entering[i].style.animationDelay = "0ms";
			finishReveal();
			return true;
		}
		return false;
	}
	storyEl.addEventListener("click", skip);
	document.addEventListener("keydown", function (e) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.key === "Escape") {
			e.preventDefault();
			if ($("menu").hidden) openMenu(); else closeMenu();
			return;
		}
		if (!$("menu").hidden) return;
		var active = document.activeElement;
		if (screen === "title" && e.key === "Enter" && !(active && active.tagName === "BUTTON" && active.offsetParent !== null)) {
			var primary = $("title-actions").querySelector(".btn.primary");
			if (primary) { e.preventDefault(); primary.click(); }
			return;
		}
		if (screen !== "story") return;
		if (e.key === " " || e.key === "Enter") {
			if (skip()) { e.preventDefault(); return; }
			var focused = document.activeElement && document.activeElement.classList.contains("choice");
			if (e.key === "Enter" && !focused) {
				var first = choicesEl.querySelector(".choice");
				if (first) { e.preventDefault(); first.focus(); }
			}
			return;
		}
		if (/^[1-9]$/.test(e.key)) {
			e.preventDefault();
			choose(Number(e.key) - 1);
			return;
		}
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			var list = Array.prototype.slice.call(choicesEl.querySelectorAll(".choice"));
			if (!list.length) return;
			e.preventDefault();
			var at = list.indexOf(document.activeElement);
			var next = e.key === "ArrowDown" ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1);
			list[next].focus();
		}
	});

	// ------------------------------------------------------------ test hook (read-only)
	function publish() {
		var vars = {};
		if (story) {
			var vs = story.variablesState;
			var names = vs._globalVariables ? Array.from(vs._globalVariables.keys()) : stats.map(function (s) { return s.name; });
			names.forEach(function (n) {
				var v = vs.$(n);
				vars[n] = v && typeof v === "object" && v.orderedItems ? v.orderedItems.map(function (kv) { return kv.Key.itemName; }).sort() : v;
			});
		}
		var lastP = storyEl.querySelector("p:last-of-type");
		window.__INK_STATE__ = Object.freeze({
			ready: true,
			screen: screen,
			title: title,
			turn: turn,
			busy: busy,
			menu: !$("menu").hidden,
			choices: story && screen === "story" && !busy ? story.currentChoices.map(function (c) { return c.text; }) : [],
			ended: ended,
			ending: ended ? ending : null,
			endingTitle: ended ? $("ending-title").textContent : null,
			storage: store.kind,
			saved: lastSaved,
			resumed: resumed,
			hasSave: hasSave(),
			paragraphs: storyEl.querySelectorAll("p").length,
			lastText: lastP ? lastP.textContent : "",
			settings: { theme: settings.theme, speed: settings.speed, size: settings.size },
			vars: vars,
			errors: errors.slice(),
		});
	}

	function showStorageNote() { $("storage-note").hidden = store.kind !== "memory"; }

	// ------------------------------------------------------------ start
	document.title = title;
	$("story-title").textContent = title;
	$("home").textContent = title;
	$("byline").textContent = byline;
	$("byline").hidden = !byline;
	applySettings();
	showStorageNote();
	showTitle(false);
	requestAnimationFrame(function () { requestAnimationFrame(function () { document.documentElement.classList.add("ready"); }); });
})();
