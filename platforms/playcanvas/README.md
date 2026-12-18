# PlayCanvas kit (Web 3D)

Browser 3D games with the PlayCanvas Engine 2.25 used as a plain npm library (no hosted editor,
no account), strict TypeScript 7, Vite 8, Vitest 5 and Playwright 1.66 driving a kit-local
headless Chromium with WebGL2. One target, `web`: a static bundle in the game's `dist/` that runs
from any static host or folder (relative paths). The engine docs: https://developer.playcanvas.com/
(engine-only API; ignore editor/scripting-system pages unless you add that layer).

## Quickstart
```
./gametime setup --kit playcanvas                      # once: Node 24.21, npm cache, Chromium (idempotent)
./gametime new my-game --kit playcanvas                # copies starters/collectathon-3d into games/my-game
./gametime build my-game                               # GLB props + typecheck + island check + vite build -> dist/
./gametime play my-game                                # prints the serve command and URL
./gametime test my-game                                # logic tests + desktop and phone browser runs
./gametime selftest --kit playcanvas                   # fresh scratch project through everything
```
Play locally: `platforms/playcanvas/kit serve games/my-game` serves `dist/` on
http://127.0.0.1:4173/ (Ctrl-C stops it). From another machine:
`ssh -L 4173:127.0.0.1:4173 <host>` and open the same URL. `file://` does not work (ES modules).

## Kit commands (`platforms/playcanvas/kit`, also via `./gametime`)
| Command | What it does |
|---|---|
| `setup` | Links or downloads Node 24.21.0 (sha256-checked), primes `.cache/kits/playcanvas/npm-cache` from the starter lockfile, hard-links the phaser kit's identical Chromium build if present (else downloads it), probes a WebGL2 launch, records `setup.json`. A second run reuses everything. |
| `doctor [--json]` | Node, npm, primed cache, Chromium, Playwright, WebGL2. Exit 4 when something is missing. |
| `new DEST --slug S` | Copies `starters/<recipe>/` (no `node_modules`/`dist`/generated props), sets the package name, writes `game.json` with the starter's git revision. |
| `build GAME` | `npm ci --offline` if the lockfile changed, then `npm run build` (regenerate GLBs from `art/`, `tsc --noEmit`, island validation + route check, `vite build`), then checks `dist/` references and that both GLBs are valid glTF 2.0 binaries. |
| `test GAME [--out DIR]` | Build, bundle check, Vitest, then serves `dist/` on an ephemeral 127.0.0.1 port, runs Playwright (desktop 1280x720 keyboard; phone 390x844 touch; landscape 844x390), stops the server by PID and writes `DIR/result.json` + `captures/`. Default DIR `.cache/scratch/playcanvas-test/<game>/`. |
| `preview GAME` | `test`, then copies title/gameplay/zapped/finish/high-quality captures into `GAME/preview/`. |
| `release GAME` | `test`; only if it passes, copies `dist/` to `GAME/release/` atomically with `RELEASE.json` (file hashes, source revision, gate result). |
| `serve GAME [--port N]` | Blocking 127.0.0.1 server for a human. |
| `selftest [--scratch DIR]` | Fresh game in a path with a space; overwrite, bad slug, unknown recipe/target refused; full test; clean rebuild and fresh-copy rebuild byte comparison; an asset source edit (rover body colour) rebuilt and seen in the browser; a broken island failing the build; a deliberately failing browser assertion returning nonzero. Writes `status.json`. |

## Starters
| Recipe | Path | Game |
|---|---|---|
| `collectathon-3d` | `starters/collectathon-3d/` | **Sprocket Isle**: rover on a floating island, 8 sprockets, rail-less bridges, a sweeping zapper arm, timer, rank, retry; keyboard + touch joystick; procedural SFX and engine hum; rover and sprocket are GLBs generated from `art/*.ts`. Docs: its `README.md`, `recipes/collectathon-3d.md`. |

How a game is built (copy this shape for new 3D starters):
- `src/logic/` is the game: deterministic, fixed 60 Hz ticks, no PlayCanvas. Vitest drives it directly.
- `src/game/` renders the sim with PlayCanvas and feeds it input; it never changes game state.
- `window.__GAME_STATE__` returns a frozen copy of the state on every read (getter only, in the
  production build), plus read-only measurements of the rendered model (size, ground contact,
  facing, materials, screen position). Tests assert through it; no setters or stepping hooks.
- `window.__GAME_AUDIO__.measure(name)` renders one effect offline for silence/clipping checks.
- Content is data (`levels/island.json`) validated by a Vite plugin at build time.
- 3D props are code (`art/*.ts` -> `tools/gltf.ts` -> `public/generated/*.glb`), regenerated on
  every build; the GLB bytes are deterministic.

## Gotchas
- **Clustered lighting is off.** PlayCanvas 2.x enables clustered lighting by default; with one
  directional light it buys nothing and costs ~4x per pixel under SwiftShader (25 vs 6 fps at
  1280x720). `app.scene.clusteredLightingEnabled = false` in `view.ts`.
- **Software GL picks the `low` tier.** The game reads the WebGL renderer name before creating the
  device; SwiftShader/llvmpipe get no shadows, no MSAA, 1x pixels (~17-25 fps at 1280x720 headless,
  ~35-40 fps at 390x844). `?quality=high` forces shadows; the test suite captures one such frame.
  Captures from the normal runs therefore show the low tier, not what a GPU player sees.
- **Opaque water.** A blended full-screen sea plane doubled the per-pixel cost; it is opaque.
- **glTF colours are linear.** `art/*.ts` colours are sRGB (what a picker shows); `tools/gltf.ts`
  converts them. PlayCanvas reports material colours back in sRGB, which is what the tests read.
- **glTF faces +Z, PlayCanvas `forward` is -Z.** The sim's heading 0 faces +Z and the rover
  entity is rotated by the heading, so the model's front is the driving direction; the browser
  test checks the headlights point along the sim's forward vector.
- **Mesh AABBs grow when nodes rotate** (the spinning wheels), so ground contact is checked at
  load (unrotated) plus model-origin placement and upright-ness per frame, not by world AABB.
- **Game time is ticks from `performance.now()`**, up to 8 per frame; below ~8 fps the game runs
  in slow motion rather than skipping collisions.
- **Bot decisions run in the page** (the autopilot is injected as source and reads state only);
  only key changes cross the wire. It re-plans after a reset and drives slower near edges and
  when the page renders under 30 fps, so coarse frames do not walk it off a bridge (Vitest proves
  a clear with 3 ticks of input lag).
- **CDP touch** drives the joystick and buttons; the full phone-viewport run to the finish uses
  the keyboard autopilot. Browser touch emulation is not a phone.
- Playwright tags tests `@desktop`/`@phone`; each project greps its tag.
- Bundle ~1.25 MB minified (~330 KB gzip) with only the render, camera and light component
  systems registered (`AppBase`, not `Application`).

Versions, licenses and reinstall: `VERSIONS.md`. Last selftest: `status.json`.
