# Pulse Relay (Phaser 4 rhythm starter)

A tiny original rhythm game: relay signal pulses down a four-lane circuit highway in time with a
synthesized 128 BPM song (about 38 s). PERFECT / GOOD / MISS judgements, combo, health, grade,
instant retry, and a calibration screen for audio latency. Made from the gametime `phaser` kit's
`rhythm` starter; `game.json` records which kit revision it came from. Design notes:
`recipes/rhythm.md` at the repo root.

## Commands
Run from the repo root (the kit supplies Node, the npm cache and Chromium):

| Do | Command |
|---|---|
| Build (typecheck, chart check, `vite build` → `dist/`) | `./gametime build <slug>` |
| Play | `./gametime play <slug>` prints the serve command and URL |
| Test (logic + desktop/phone browser run, captures) | `./gametime test <slug>` |
| Preview images → `preview/` | `./gametime preview <slug>` |
| Release (gate, then `dist/` → `release/`) | `./gametime release <slug>` |

Inside the game, with the kit's Node on `PATH`: `npm run dev` (hot reload on 127.0.0.1),
`npm run test:logic`, `npm run content` (validates the chart and prints its stats).

## Controls
D F J K or the arrows play the lanes; Enter/Space start; P or Esc pause; R retry; Q quit to
title; C calibrate; `[` / `]` nudge the offset by 5 ms; M mute. Phones get four tap pads.

## Where things are
| Path | What |
|---|---|
| `src/logic/` | Rules with no Phaser or audio: `tuning.ts` (windows, score, health, grades, chart limits), `run.ts` (judging, combo, expiry, grades, calibration suggestion), `chart.ts` (parser and validator) |
| `src/game/clock.ts` | The song clock: audible audio-context time from `getOutputTimestamp()`, with a fallback |
| `src/game/` | `PlayScene.ts` (modes, drawing, HUD), `audio.ts` (synthesized song, key sounds, SFX, offline measurement), `input.ts` (keyboard and pads, judged at `event.timeStamp`), `art.ts` (textures drawn at boot) |
| `charts/*.txt` | Charts as text: 4 columns per row, `x` note, `.` empty, `--` ends a bar; `; bpm:` and `; division:` headers. The build rejects invalid charts |
| `tests/logic/` | Vitest: window boundaries, press and expiry rules, combo and score, fail, grades, determinism, calibration, clock mapping, chart parser |
| `tests/e2e/` | Playwright on the built bundle: keys timed from the reported song clock at 1280x720, pad taps at 390x844, layout at 844x390, song and SFX render checks |

## Rules
- Song time comes from the audio clock, never from frames. Presses are judged at their event
  timestamp minus the player's calibration offset.
- `window.__GAME_STATE__` is a frozen read-only copy for tests. Never add setters or cheats.
- Every sound and image is original and generated in code.
