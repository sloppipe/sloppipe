# {{SLUG}}: a Ren'Py visual novel (from the gametime `visual-novel` starter)

"Static & Tea": a storm knocks out a tiny coastal radio station. Two original characters (Mira the
engineer, Bo the retired lighthouse keeper), three choices, a tracked `trust` flag, two endings
and a true ending, about three minutes of reading. Rename, rewrite and redraw freely: it is yours.

## Commands (from the repo root)
```
./gametime build {{SLUG}}      # assets -> lint -> launcher distribute -> build/dist/*.tar.bz2
./gametime test {{SLUG}}       # run every testcase inside the distributed Linux build
./gametime preview {{SLUG}}    # screenshots into preview/
./gametime release {{SLUG}}    # gate, then dist/ (Linux, Windows and macOS packages)
```
Kit details, gotchas and versions: `platforms/renpy/README.md`.

## Layout
| Path | What | Edit? |
|---|---|---|
| `game/script.rpy` | the story: characters, images, flags, labels, menus | yes |
| `game/story_screens.rpy` | the ending card and button click sound | yes |
| `game/testcases.rpy` | native Ren'Py testcases, one per route (see rules at its top) | yes, keep in step with the story |
| `game/options.rpy`, `gui.rpy`, `screens.rpy` | Ren'Py template, recoloured; `gui.rpy` colours match `art/gui_skin.py` | yes |
| `art/make_art.py`, `art/gui_skin.py`, `art/paint.py` | Pillow code that draws characters, backgrounds, title and GUI | yes |
| `audio/make_audio.py` | stdlib synth: music loop + sound effects | yes |
| `game/images/gen/`, `game/gui/`, `game/audio/gen/` | **generated** by the scripts above on every build when they change | never by hand |
| `build/`, `dist/` | kit output (ignored except `dist/release.json`) | no |

Hand-made art: put it in `game/images/` (not `gen/`), point the `image` statement in
`script.rpy` at it, and remove the generated version from `art/make_art.py`.

## Story conventions
- Flags are `default` variables at the top of `script.rpy`, documented there. Choices change
  flags; menu options are gated with `if` (the true ending needs `trust >= 2`).
- Endings set `ending = "<id>"`, add it to `persistent.endings` and `call screen ending_card`.
- Tests may read any flag (`assert eval`) but never set one.
