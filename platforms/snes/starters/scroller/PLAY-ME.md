# {{TITLE}}: how to play

A one-level side-scroller for the Super Nintendo. Sprig runs through a meadow at dusk to the flag.

| Button | Action |
|---|---|
| D-pad left/right | Run |
| B (or A) | Jump: hold for a higher jump, tap for a hop |
| Y (hold) | Dash: run faster and jump further |
| START | Start on the title; continue after LEVEL CLEAR or GAME OVER |

Seeds are 50 points. Landing on a beetle squashes it (100). Thorns and beetles cost a life and
knock you back; you blink for a moment and can't be hurt again. Falling into the pit costs a life
and puts you back on safe ground. Three lives. Reaching the flag clears the level: 1000 plus 500
per life left.

ROM: `build/{{SLUG}}.sfc` after `./gametime build {{SLUG}}`, `dist/{{SLUG}}.sfc` after
`./gametime release {{SLUG}}`. Any SNES emulator works (bsnes, Snes9x, Mesen, RetroArch); no BIOS
file is needed.
