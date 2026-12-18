# Recipe: visual-novel (branching story)

Dialogue over pictures, a few choices that change flags, endings that depend on them. The player
reads, picks, saves, loads and replays for the other endings. Short is fine: one evening's story in
3 minutes beats an unfinished epic.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| renpy (linux; windows/mac packaged) | [`platforms/renpy/starters/visual-novel/`](../platforms/renpy/starters/visual-novel/) ("Static & Tea": a storm, a dead antenna, an engineer and a retired lighthouse keeper) | **playable template**, verified by `./gametime selftest --kit renpy` |

Other kits: guidance only. A VN in Godot or Phaser needs a dialogue runner, save system and
rollback that Ren'Py already has; prefer the renpy kit unless the request needs something Ren'Py
can't do (real-time action, 3D, a custom engine).

## Core loop
1. Show a scene (background, characters with expressions, music).
2. Advance line by line; the player can roll back, skip seen text, open history.
3. At a menu, the choice sets flags and/or jumps to a branch.
4. Later menus offer options gated on flags (`if trust >= 2`): the payoff for earlier choices.
5. An ending sets its id, records it in persistent data, shows an ending card, returns to the title.
6. The title shows endings found (n of N) so replay has a goal.

## Input map
| Action | Mouse | Keyboard | Pad |
|---|---|---|---|
| Advance | left click | Enter, Space | A |
| Pick a choice | click | arrows + Enter | d-pad + A |
| Game menu (save/load/prefs) | right click | Esc | Start |
| Roll back | wheel up | Page Up | left shoulder |
| Skip seen text | Skip button | Ctrl (hold), Tab (toggle) | |
Ren'Py provides all of these by default; don't rebind them without a reason.

## Constraints
- Every route must be reachable and finish; every gated option must be reachable by some choice
  sequence (the tests prove both).
- Few flags, documented in one place, named for what they mean (`trust`, `welcomed`), defined with
  `default` so saves and rollback work. No flag changes outside the story script.
- Readability at 1280x720: dialogue 24 px or larger, high contrast textbox, choice buttons wide
  enough for a full sentence, no text over busy art without a panel.
- Original characters and art only; never depict real people.

## Tuning points
| Knob | Starter | Effect |
|---|---|---|
| Text speed | `preferences.text_cps` 40 | reading pace; 0 = instant |
| Auto-forward | `preferences.afm_time` 15 | hands-free pace |
| True-ending gate | `if trust >= 2` | how hard the best ending is to find |
| Branch length | lines per ending (5-9) | replay cost; keep later routes short |
| Transitions | `dissolve`, `fade`, `Dissolve(2.0)` at dawn | mood vs. pace |
| Music/SFX volume | `config.default_music_volume` 0.8, sfx 0.9; generated peaks 0.40/0.50 | mix without clipping |

## Content format
Ren'Py script (`game/script.rpy`): `define` characters, `image` statements for each
background and expression (`image mira grin = "images/gen/mira_grin.png"`), `default` flags,
`label`s for scenes, `menu:` blocks with optional `if` guards, `jump` to endings, `call screen
ending_card(ending)`. Pictures and sounds are generated from code (`art/*.py`, `audio/*.py`) into
`gen/` folders; hand-made files go in `game/images/` or `game/audio/` and replace the generated
entry. Branch map of the starter: `start` -> choice 1 (thermos +1 trust) -> choice 2 (welcome Bo
+1 trust) -> `big_choice` -> `ending_dead_air` | `ending_open_mic` | `ending_lighthouse` (trust 2).

## Flag conventions
- `default <flag> = <value>` at the top of the script with a one-line comment each.
- Endings set `ending = "<id>"` and `persistent.endings.add(ending)`.
- Tests read flags (`assert eval (trust == 1)`), never write them.

## Test scenario
Native Ren'Py testcases, one per route, each in a fresh process of the **packaged** game with an
empty save dir:
1. Title: main menu up, music playing, Preferences opens and closes; capture.
2. One case per ending, choosing through the real choice buttons; assert the flags at each menu,
   that gated options are absent (`assert not "Climb the mast"`) or present when earned, the ending
   id and the ending card; capture the key choice and each ending.
3. Save/load: save in slot 1 mid-story through the Save screen, make a different choice (flags
   change), open the game menu with a keysym, load slot 1, assert the old flags and line are back,
   finish a route from there.
4. Restart: finish a route, return to the title (endings counter now 1), start again, assert all
   flags are back to defaults and the first line shows.
5. Negative: a deliberately wrong expectation must fail the run (nonzero exit).
6. Audio: every case captured (SDL disk driver) non-silent with no clipped samples; specific SFX
   asserted via `renpy.music.get_playing("sound")` right after the line that plays them.
