# Phaser kit (Web 2D)

Browser games with Phaser 4.3, strict TypeScript 7, Vite 8, Vitest 5 and Playwright 1.66 driving
a kit-local headless Chromium. One target, `web`: a static bundle in the game's `dist/` that
runs from any static host or folder (relative paths).

**Agents writing Phaser code: read `skills/phaser4-core/SKILL.md` first.** `skills/` holds
Phaser's own agent skills for 4.3.0 (33 topics: scenes, input, tilemaps, arcade physics, audio,
scale, particles, ...; index in `skills/README.md`). Most model knowledge is Phaser 3; v4 removed
or renamed a lot (`setTintFill`, `preFX`, `Geom.Point`, `Mesh`, ...).

## Quickstart
```
./gametime setup --kit phaser                 # once: Node 24.21, npm cache, Chromium (idempotent)
./gametime new my-game --kit phaser           # copies starters/platformer into games/my-game
./gametime new my-song --kit phaser --recipe rhythm       # or management / roguelite / deckbuilder / idle
./gametime build my-game                      # typecheck + level check + vite build -> dist/
./gametime play my-game                       # prints the serve command and URL
./gametime test my-game                       # logic tests + desktop and phone browser runs
./gametime selftest --kit phaser              # fresh scratch project through everything
```
Play locally: `platforms/phaser/kit serve games/my-game` serves `dist/` on
http://127.0.0.1:4173/ (Ctrl-C stops it). From another machine:
`ssh -L 4173:127.0.0.1:4173 <host>` and open the same URL. Chromium refuses ES modules over
`file://` unless started with `--allow-file-access-from-files`; the game then plays (no install).

## Kit commands (`platforms/phaser/kit`, also via `./gametime`)
| Command | What it does |
|---|---|
| `setup` | Links or downloads Node 24.21.0 (sha256-checked), primes `.cache/kits/phaser/npm-cache` from each starter's lockfile, installs Chromium headless shell into `.cache/kits/phaser/ms-playwright`, probes a launch and records `setup.json`. A second run reuses everything. |
| `doctor [--json]` | Node, npm, primed cache, Chromium, Playwright. Exit 4 when something is missing. |
| `new DEST --slug S` | Copies `starters/<recipe>/` (no `node_modules`/`dist`), sets the package name, writes `game.json` with the starter's git revision. |
| `build GAME` | `npm ci --offline` if the lockfile changed, then `npm run build` (`tsc --noEmit`, level validation, `vite build`), then checks `dist/index.html` references. |
| `test GAME [--out DIR]` | Build, bundle check, Vitest, then serves `dist/` on an ephemeral 127.0.0.1 port, runs Playwright (desktop 1280x720 keyboard; phone 390x844 touch; landscape 844x390), stops the server by PID and writes `DIR/result.json` + `captures/`. Default DIR `.cache/scratch/phaser-test/<game>/`. |
| `preview GAME` | `test`, then copies the recipe's title/gameplay/result captures into `GAME/preview/`. |
| `release GAME` | `test`; only if it passes, copies `dist/` to `GAME/release/` atomically with `RELEASE.json` (file hashes, source revision, gate result). |
| `serve GAME [--port N]` | Blocking 127.0.0.1 server for a human. |
| `selftest [--scratch DIR]` | Fresh game in a path with a space, overwrite/bad-slug refusals, full test, clean rebuild + fresh-copy rebuild byte comparison, a level edit (extra spark) rebuilt and collected in the browser, a broken level failing the build, a deliberately failing browser assertion returning nonzero. Then the rhythm, management, roguelite, deckbuilder and idle starters: new, full test, both rebuild byte comparisons, a content edit proven in the browser (an extra chart note judged P/G; a changed start price seen when the run opens; one more starting heart; one more starting HP; a tap worth 2) and broken content failing the build. For every starter: the audio check ran, and the installable build holds (manifest, icon sizes, precache list equals the build's files, offline reload plays), and the shared PWA files are identical in every starter. Writes `status.json` (per-starter results under `starters`). |

## Starters
| Recipe | Path | Game |
|---|---|---|
| `platformer` | `starters/platformer/` | **Kindle**: carry a flame through a frozen cave, sparks, ice spikes, pits, light the lantern. Coyote time, jump buffer, variable jump, pause, restart, touch buttons, Web Audio SFX and music, all art generated from text. Docs: its `README.md`, `recipes/platformer.md`. |
| `rhythm` | `starters/rhythm/` | **Pulse Relay**: four-lane rhythm game on a synthesized 128 BPM song (~38 s). Notes and judging run on the audio output clock; PERFECT/GOOD/MISS windows, combo, health, grades, calibration offset, touch pads. Charts are text (`charts/*.txt`). Docs: its `README.md`, `recipes/rhythm.md`. |
| `management` | `starters/management/` | **Crumbworks**: five-day bakery sim. Seeded deterministic ticks, pause/1x/2x, versioned save/load, a tunable `economy/economy.json`, a DOM control panel beside the shop. Docs: its `README.md`, `recipes/management.md`. |
| `roguelite` | `starters/roguelite/` | **Rootdeep**: top-down run down four seeded floors of a sick old tree (or a one-floor short run). Seed shown and typed in; four foe types and a boss; amber, hearts and seeds as pickups; 16 combinable upgrades offered three at a time; permadeath with four meta unlocks saved through a storage helper with an in-memory fallback. Keyboard, gamepad, touch stick. Docs: its `README.md`, `recipes/roguelite.md`. |
| `deckbuilder` | `starters/deckbuilder/` | **Tidewright**: card battler across three seas. 31 cards (attack, defence, status, utility), energy, inspectable draw/discard/exhaust piles, foes that show their intents, branching maps with fights, an elite, rest, shop, events and a boss per act, refits and removals, 13 charms, seeded shuffles. One pure reducer runs the whole run; the DOM draws the hand and screens. Mouse, keyboard, touch; phone portrait and landscape. Docs: its `README.md`, `recipes/deckbuilder.md`. |
| `idle` | `starters/idle/` | **Lumenfold**: idle/incremental night meadow. Tap the lantern, keep 8 kinds of glowing creature with rising prices, 29 upgrades (per kind, tap, synergies, milestone unlocks), a release (prestige) for stars and 7 permanent perks, a 21-goal chain ending in the Moon Gate (about 23-33 minutes of active play by simulation). Offline time credited from the save's timestamp, capped at 8 h, shown in a panel; one injectable clock that never runs backwards. Big-number format, versioned validated saves with migration, export/import as text. Phone portrait first. Docs: its `README.md`, `recipes/idle.md`. |

How a game is built (copy this shape for new starters):
- `src/logic/` is the game: deterministic, fixed 60 Hz ticks (turn-based games: one reducer step per player action), no Phaser. Vitest drives it directly; the roguelite, deckbuilder and idle also play it with a bot for balance numbers (`npm run balance`).
- `src/game/` renders the sim and feeds it input; it never changes game state on its own.
- `window.__GAME_STATE__` returns a frozen copy of the state on every read (getter only, in the
  production build). Tests assert through it; no setters, cheats or stepping hooks exist.
- `window.__GAME_AUDIO__.measure(name)` renders one effect offline for silence/clipping checks.
- Content is text or JSON (`levels/*.txt`, `charts/*.txt`, `economy/economy.json`, `content/*.json`) parsed by a Vite
  plugin at build time; invalid content fails the build with every problem listed.

## Installable web app (PWA): every starter
Every starter's production build is an installable, offline-capable web app. Nothing is needed
per game beyond `pwa.json` (name, colours, orientation, the icon drawn as shapes, and how the
test starts play).

| What | Where |
|---|---|
| `tools/pwa.ts` | Vite plugin: draws the icons from `pwa.json` (192, 512, maskable 512, Apple touch 180), writes `manifest.webmanifest` (relative `start_url`/`scope`), adds the head tags, and writes `sw.js` after the bundle |
| `src/pwa.ts` | `startPwa()`: registers the worker only where it can work, shows the update bar |
| `tests/e2e/pwa.spec.ts` | The browser proof (below) |

Shared files: `tools/pwa.ts`, `src/pwa.ts` and `tests/e2e/pwa.spec.ts` are byte-identical copies in
every starter, the same pattern as `tools/serve.mjs` and `playwright.config.ts`. A game copied out
of the kit builds on its own, and an update to the kit never changes a made game. The selftest
fails when the copies drift.

- **Deterministic.** The cache name and the precache list come from the sha256 of every built
  file, so two clean builds are byte-identical, `sw.js` included. The worker checks each file's
  hash as it caches it.
- **Updates.** A changed build installs a new cache; the old cache is deleted when the new one
  takes over. The game shows a small "New version · Reload" bar and reloads only when the player
  taps it (the game saves first). Saves are in `localStorage` and survive.
- **Silent where it cannot work.** In the Studio play frame (sandboxed, no same-origin), over
  `file://` and over plain `http://` on a LAN address it registers nothing, adds no manifest and
  logs nothing. `window.__GAME_PWA__` says which (`state`, `reason`).
- **Proved in Chromium on 127.0.0.1** (secure context): the worker controls the page, the cache
  holds exactly the build's files, Chromium's manifest and installability checks report no
  errors, an offline reload boots and plays, and a changed build at the same URL shows the
  update bar and keeps the save. The kit test also checks the built manifest, icon sizes and
  precache list without a browser.
- **Not verified:** a real phone. iOS Safari's "Add to Home Screen" and Android Chrome's install
  prompt were not tried on a device; the checks above are Chromium desktop headless only.

How to install a released game (the same text is printed by `./gametime play` and `release`):
1. Put the game's `release/` (or `dist/`) folder on any static host that serves HTTPS. On one
   computer, `./gametime play <slug>` (http://127.0.0.1) is enough to install it there.
2. iPhone or iPad: open the HTTPS address in Safari, tap Share, then **Add to Home Screen**.
3. Android: open it in Chrome, open the menu, then **Install app** (or **Add to Home screen**).
4. Computer: the install icon at the right of Chrome's or Edge's address bar.
5. A LAN address over plain `http://` (`http://<lan-ip>:<port>/`) plays in the browser but cannot
   install or work offline: browsers allow that only over HTTPS (or on localhost).

## Gotchas
- **Phaser's delta stalls unfocused windows.** Phaser clamps its frame delta to 1/60 s while the
  page is not focused (always the case headless), so a delta-driven game runs at the render
  rate (half speed at 29 fps). The starter steps the sim from `performance.now()` instead.
- **Headless renders at ~29 fps** (SwiftShader WebGL). The sim catches up with up to 8 ticks per
  frame, so game time stays real time; just expect state to advance in 2-tick jumps.
- **CDP touch is slow.** Each touch change lands 8-15 ticks late under software GL. Touch tests
  cover move, jump, pause, restart and scoring with state-synchronised waits; the full
  phone-viewport run to the clear uses the keyboard. Partial release of one finger: send a
  `touchEnd` listing just that point (an empty `touchEnd` releases all).
- **Never open a second page mid-game.** Phaser releases every held key on window blur, and a new
  page in the same context blurs the game: a held Space turned a full jump into a short hop. Test
  captures are decoded in Node (`imageStats`) for this reason.
- **Browser touch emulation is not a phone.** No installed mobile build or real device has been tested.
- **Phaser `autoFocus` in a frame.** Phaser calls `window.focus()` at boot, which a sandboxed
  frame refuses with a console error; starters set `autoFocus: window.self === window.top`. Menus
  that move focus by themselves wait for the player's first click when framed.
- **Bot decisions run in the page.** A Node-side decision loop costs ~100 ms per round trip and
  misses jumps; `autoplayToClear` injects the self-contained `createAutoPlayer` into the page
  (reads state only) and only the resulting key/touch changes cross the wire.
- **TypeScript 7** is the native compiler: `erasableSyntaxOnly` is on (no enums, no parameter
  properties) so Node can also run `tools/*.ts` directly.
- **Bundle size:** Phaser is ~1.5 MB minified (~420 KB gzip); Vite's chunk warning is raised to 2 MB.
- **Rhythm: judge on the audio clock, not frames.** `AudioContext.getOutputTimestamp()` maps an
  input event's `timeStamp` to what the speaker is playing; `currentTime - outputLatency` is the
  fallback. Headless Chromium runs an AudioContext without a gesture and reports ~32 ms
  `outputLatency`. CDP delivers a key 1 ms late on an idle host but 60-250 ms late (jittery) at
  load 20+, wider than the 150 ms miss window, so the browser test does not rely on delivery
  speed: each press is a real CDP key or touch event carrying a `timestamp` (Chromium uses it as
  `event.timeStamp`, like an OS-stamped keypress) set to the moment the song clock reaches the
  note, mapped through the `songMs`/`songPerfMs` pair the game reports. The test sends each press
  ahead by the delivery lag the game measured (`inputLagMs`) so it arrives before the note
  expires, and tolerates up to two notes it was too late to send.
- **Rhythm touch:** await nothing between CDP `touchStart`/`touchEnd` sends: awaiting each
  acknowledgement adds ~300 ms per tap under load.
- **Management UI is DOM, not canvas.** Dense numbers and real buttons (crisp at any scale,
  tappable, testable by selector); Phaser draws only the shop. Panel clicks map to the same
  `act()` calls the logic tests use, so a clicked run and a Node run with the same seed and plan
  end on the same cash and rating (the browser test checks this).
- Playwright tags tests `@desktop`/`@phone` and each project greps its tag (project names are in
  the title path, so plain words would match both).

Versions, licenses and reinstall: `VERSIONS.md`. Last selftest: `status.json`.
