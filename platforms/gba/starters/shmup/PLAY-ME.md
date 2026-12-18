# {{TITLE}}: how to play

A small side-scrolling shoot-'em-up for the Game Boy Advance.

| Button | Action |
|---|---|
| D-pad | Fly (8 directions) |
| A (hold) | Fire |
| B | Barrel roll: immune while rolling, short cooldown; rolling through a threat scores 50 |
| START | Start on the title, back to the title after GAME OVER |

Three lives. A hit costs one and makes the ship blink (invulnerable) for two seconds. Waves loop and
speed up; destroying every enemy in a wave is PERFECT (+500).

ROM: `build/{{SLUG}}.gba` after `./gametime build {{SLUG}}`, `dist/{{SLUG}}.gba` after
`./gametime release {{SLUG}}`. Any GBA emulator works (mGBA recommended); no BIOS file is needed.
