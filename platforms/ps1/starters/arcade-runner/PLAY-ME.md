# {{TITLE}}

A pseudo-3D lane runner for the original PlayStation. Steer a hover ship across five lanes,
grab prisms, dodge barriers and cross the finish line. Three shields; a fourth hit ends the run.
A full run takes about 20 seconds.

## Play
- EXE: `build/{{SLUG}}.exe` (or `dist/{{SLUG}}.exe` after `./gametime release`).
- RetroArch with the PCSX ReARMed core: Options -> BIOS Selection = HLE, then Load Content -> the `.exe`.
- Any emulator that boots a PS-EXE directly works; no BIOS file and no disc image are needed.

## Controls
| Pad | Action |
|---|---|
| LEFT / RIGHT | change lane |
| START or X | start, retry from the result screen |
| START | pause / resume |
| SELECT | back to the title (in a run, or on the result screen) |

## Scoring
Prism +100. At the finish, +250 for each shield left. Best score is kept until power-off.
