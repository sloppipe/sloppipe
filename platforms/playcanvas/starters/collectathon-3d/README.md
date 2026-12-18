# Sprocket Isle (collectathon-3d starter)

A third-person 3D collectathon for the browser: drive a little rover round a floating island,
collect all 8 golden sprockets as fast as you can. Fall off an edge or get caught by the sweeping
zapper arm and you are put back at the dock (the clock keeps running). Finish screen: time, rank
(S/A/B/C), resets, session best; retry. Original art (generated from code), procedural sound.

PlayCanvas Engine (npm, no hosted editor), strict TypeScript, Vite, Vitest, Playwright.

## Controls
| Action | Keyboard | Touch |
|---|---|---|
| Drive / reverse | Up/W, Down/S | joystick (left thumb, anywhere in the lower left) |
| Steer | Left/A, Right/D | joystick sideways |
| Start / race again | Enter, Space | tap the game |
| Pause | P, Esc | II |
| Restart run | R | ↻ |
| Mute | M | |

## Layout
| Path | What |
|---|---|
| `src/logic/` | The game: deterministic 60 Hz simulation, no engine imports. `sim.ts` (driving, pickups, hazards, timer, rank), `island.ts` (content format + validation + geometry), `route.ts` (safe-route planner), `tuning.ts` (every knob). |
| `src/game/` | PlayCanvas rendering, camera, HUD, input, sound. Reads the sim, feeds it one input per tick, never changes game state. |
| `levels/island.json` | The island (see below). Validated at build time; an unreachable sprocket fails the build. |
| `art/*.ts` | Editable sources of the 3D props. `npm run assets` (part of every build) writes `public/generated/*.glb`. Never edit the `.glb`. |
| `tools/gltf.ts` | Tiny deterministic glTF 2.0 (.glb) writer/reader: boxes, prisms, named nodes and materials. |
| `tests/logic/` | Vitest: sim rules, island validation, autopilot clears with input lag, determinism, GLB checks. |
| `tests/e2e/` | Playwright: the production bundle in Chromium at desktop and phone sizes, real keyboard/touch input, state-synchronised waits on `window.__GAME_STATE__`. |

## Island format (`levels/island.json`)
Metres; x east, z south, y up; the island top is y = 0.
- `spawn`: `[x, z, heading]` (heading 0 faces +z, 3.14159 faces north).
- `ground`: walkable discs `[x, z, r]`; `bridges`: `[x1, z1, x2, z2, width]` with no rails.
- `rocks`: solid boulders `[x, z, r]`; `zappers`: `{x, z, length, speed, phase}` (rad/s, CCW from above).
- `sprockets`: `[x, z]` pickups; must be over ground and outside every zapper sweep.
- `rank`: `[["S", 24], ["A", 32], ["B", 45]]` max seconds per letter; slower is C.

## Tuning
`src/logic/tuning.ts`: rover speed/accel/brake/turn, pickup radius, fall and zap times.
`src/game/view.ts`: chase camera (`CAM`, `CAM_PORTRAIT`). `src/game/audio.ts`: every sound.

## Assets
`art/rover.ts` holds the rover's colours (sRGB, like a colour picker) and sizes; `art/sprocket.ts`
the gear. Conventions the game relies on: metres, +Y up, faces +Z, origin on the ground under the
middle, node names `HeadlightL/R`. To use a Blender model instead, export a `.glb` with the same
conventions into `public/` and change the URL in `src/game/view.ts`; the tests check scale,
ground contact, facing and material names of whatever loads.

## Graphics tiers
`high` (default on a real GPU): shadows, MSAA, up to 2x pixel ratio. `low` (picked automatically
for software renderers such as SwiftShader/llvmpipe): no shadows or MSAA, 1x pixels, a blob shadow
under the rover. Force one with `?quality=high` or `?quality=low`.

## Commands
`npm run build` (assets + typecheck + island check + Vite), `npm run test:logic`, `npm run dev`.
Through the kit: `./gametime build|test|play|preview|release <slug>`.
