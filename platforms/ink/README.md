# ink kit: interactive fiction for the web

Text-driven branching stories written in [ink](https://github.com/inkle/ink) script, compiled
with the pinned inkjs compiler and shipped as a static `dist/` folder with its own player:
phone first, light and dark, keyboard and touch, save and resume, no network at runtime. It
opens from a plain folder (`file://`), from any static host, and in the SlopPipe Studio frame.

| | |
|---|---|
| Target | `web` (static bundle; the artifact is the `dist/` folder) |
| Recipe | `interactive-fiction` (starter: _The Tide That Stayed Out_, ~5,000 words, 5 endings, 10-15 min) |
| Toolchain | Node 24.21.0, inkjs 2.4.0 (compiler + runtime), playwright-core 1.66.0, Chromium headless shell 1259; see `VERSIONS.md` |
| Evidence | `status.json` (last selftest) |

## Start a story
```
./gametime setup --kit ink                       # once per host (reuses Node and phaser's Chromium)
./gametime new <slug> --kit ink                  # copies starters/interactive-fiction to games/<slug>
# put the owner's brief in games/<slug>/docs/brief.md, then rewrite games/<slug>/story/*.ink
./gametime build <slug>                          # story/file.ink:LINE: error|warning|todo: message
./gametime test <slug>                           # the gate (story + browser), result.json + screenshots
./gametime play <slug>                           # how to open it
./gametime release <slug>                        # gate, then dist/ -> games/<slug>/release/
```
While iterating, `platforms/ink/kit test games/<slug> --quick` skips the coverage walk (it is
not the gate). `platforms/ink/kit serve games/<slug>` serves `dist/` on 127.0.0.1:4173.

How to write the story, the tags the player understands, the `tests/paths.json` format and the
ink gotchas are in the starter's `README.md` (copied into every game). Read it first.

## Commands (`platforms/ink/kit`)
| Command | What it does |
|---|---|
| `setup` | Links Node 24.21.0 (phaser kit's, `~/.local/opt`, or PATH; else downloads it with a sha256 check), `npm ci` of `tools/package-lock.json` into `.cache/kits/ink/prime` (sha512 integrity), hard-links the phaser kit's Chromium build when it matches, launch probe. Idempotent. |
| `doctor [--json]` | Versions and what is missing (exit 4 when something is). |
| `new <dest> --slug S` | Copies the starter, writes `game.json`. |
| `build <game>` | `tools/build.mjs`: compiles `story/main.ink` (and its `INCLUDE`s, only inside `story/`), prints every message as `file:line`, then writes `dist/` atomically: `web/` verbatim, `ink.js` (runtime, source-map comment removed), `story.js` (compiled story + metadata), `LICENSES.txt`. Refuses absolute URLs, missing refs and module scripts. No timestamps: same sources, same bytes. |
| `test <game> [--out D] [--quick]` | The gate, below. Writes `D/result.json` (default `.cache/scratch/ink-test/<slug>/`) and `D/captures/*.png`. |
| `preview <game>` | Test, then copy the main captures to `<game>/preview/`. |
| `release <game>` | Test, then copy the exact gated `dist/` to `<game>/release/` with `RELEASE.json` (hashes, word and ending counts). A failed gate leaves the old release alone. |
| `play <game>` | Prints how to open it. Never blocks. |
| `serve <game> [--port N]` | Blocking 127.0.0.1 server for a human. |
| `selftest [--scratch D]` | Scratch game from the starter, full gate, rebuild checks, a story edit, six negative cases; writes `status.json`. |

## The gate (`test`, and so `release`)
1. Compile with no errors, warnings or `TODO:`; no `.ink` file outside the `INCLUDE` tree.
2. Bundle self-contained (relative refs only, no `http(s)://` in our files, classic scripts).
3. Deterministic: a second build into a temp folder has the same manifest hash.
4. Every scripted path in `tests/paths.json` (`tools/storytest.mjs`): choices by text, then
   ending, variables, text, tags, visits and offered choices. Reports words and minutes per path.
5. Coverage walk: depth-first over every choice; a state is variables + visited knots,
   stitches and labels + the offered choices, so paths that reach the same state are explored
   once. Fails on: hitting the bound (`walk.maxStates`, `walk.maxDepth` in `paths.json`), an
   end without an `ending` tag, runtime errors or warnings, a declared ending never reached,
   a knot or stitch never reached, or `TODO`/`TBD`/`FIXME`/`XXX`/`[[...]]`/`{{...}}` in text.
6. Browser (`tools/browsertest.mjs`, headless Chromium): desktop 1280x800 with the keyboard
   (menu by Esc, number keys, Enter and arrows), phone 390x844 with CDP touch in dark mode
   (gentle text, reload mid-story and Continue restores text, choices and variables; menu; light
   theme), restart confirmation, the Studio sandbox (iframe `sandbox` + the Studio's play CSP,
   storage blocked, memory fallback), `file://`, no console errors, no requests outside `dist/`,
   tap targets at least 44px, no sideways scroll.

`result.json` adds a `story` block: words (prose estimate from the source), endings, walk
states, endings reached, knots, and per-path choices, words and minutes.

## Studio
Discovery finds `result.json` under `.cache/scratch`, `games` and `examples`; a `web` target
with `dist/index.html` (or `release/`) is playable in the Studio frame. The player needs only
`allow-scripts`: it falls back to in-memory saves when storage is blocked, focuses nothing
without a user action, and loads nothing but its own files.

## Gotchas
- Kit tools live in `.cache/kits/ink/prime` (inkjs, playwright-core); games have no
  `node_modules`. A game built today and rebuilt after an inkjs upgrade may differ in
  `ink.js`/`story.js` bytes; the story format is versioned in `story.js` (`inkFormat`).
- The coverage walk is exhaustive up to its bound. Big state spaces (many independent
  variables, free revisits) grow it fast: the starter explores about 63,000 states in about a
  minute. Gate revisits on state (as the starter's hub does) rather than raising the bound.
- The player and the tests read endings from `# ending: <id> # ending-title: <Title>` on the
  last line before `-> END`; nothing else counts as an ending.
- Reading time is estimated at 200 words a minute plus four seconds per choice.
- Touch is CDP emulation in headless Chromium; no real phone has been used.

## Reinstall
```
rm -rf .cache/kits/ink && ./gametime setup --kit ink
```
