# How to play

ROMs: `dist/{{SLUG}}.sms` (Master System) and `dist/{{SLUG}}.gg` (Game Gear) after `kit release`;
`kit build` puts untested builds in `build/out/`. Open either in any SMS/GG emulator (Genesis Plus GX,
Gearsystem, Emulicious, RetroArch). No BIOS needed. The two files are separate builds: the Game Gear
one is laid out for its small 160x144 screen and uses its 4096-colour palette.

Light every lantern before the timer runs out. Push a glass orb into an empty lantern socket and it
lights up. Moths patrol the lot: if one touches you, the level fails.

| Button | Does |
|---|---|
| D-pad | walk; walk into an orb to push it (one orb at a time, never into a wall, a lit lantern or another orb) |
| 1 (GG: also Start) | start, continue after a clear, retry after a fail |
| 2 | restart the level (counts as a restart, not a fail) |

Score: 100 per lantern lit, plus 10 per second left on the clock when the level is cleared.
The last ten seconds tick. Three levels; clear them all for the final score.
