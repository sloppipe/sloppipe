# Recipe: interactive-fiction (text-driven branching story)

Prose and choices, nothing else on screen. The reader makes decisions that change state
(variables, items, how much someone trusts them), revisits places from a hub while a clock or
resource runs down, and reaches one of several endings that read that state back. Short is
right: 10 to 15 minutes a playthrough, with a reason to play again.

## Implementations
| Kit | Path | Kind |
|---|---|---|
| ink (web) | [`platforms/ink/starters/interactive-fiction/`](../platforms/ink/starters/interactive-fiction/) ("The Tide That Stayed Out": a stilt village, a sea that will not come back, six hours to moonrise) | **playable template**, verified by `./gametime selftest --kit ink` |

Other kits: guidance only. A visual novel with portraits and music is `renpy` (`visual-novel`).
Twine/Twee and Yarn Spinner would also fit; ink won because inkjs compiles and runs the story in
the same JavaScript the tests use.

## Core loop
1. Show a passage (a few short paragraphs), then two to six choices.
2. A choice may change state: a variable, a LIST item, a trust stat, a flag.
3. A hub offers places to visit; each costs time; some open or close on state.
4. Later text and choices read the state back (conditional lines, gated choices).
5. Time or story runs out; the endings depend on what the reader did.
6. The ending card names the ending and counts endings found (n of N).

## Input map
| Action | Touch | Mouse | Keyboard |
|---|---|---|---|
| Pick a choice | tap | click | 1-9, or Up/Down + Enter |
| Skip the text reveal | tap the text | click the text | Space or Enter |
| Menu (theme, text speed, size, restart) | menu button | menu button | Esc |

## Constraints
- Phone first: short paragraphs, choices as full-width buttons at least 44 px tall.
- Offline static files only; it must open from `file://` and in a sandboxed frame with no
  storage (saves fall back to memory there).
- Every end of the story is an ending with an id and a title; no silent dead ends.

## Tuning points
- Clock length (`START_HOURS`) and the cost of each place.
- Thresholds for gated choices and endings (`pell >= 3`).
- Which items can be carried and where else they can be found (several routes to an ending).

## Content format
ink script in `story/*.ink` (`main.ink` includes the rest). Global tags: `title`, `byline`,
`stat: <var> / <Label>`. Line tags: `scene: <Heading>`, `clear`, `class: <name>`,
`ending: <id>` + `ending-title: <Title>`. Text markup: `_italic_`, `**bold**`.

## Test scenario
- One scripted path per ending (`tests/paths.json`), asserting the ending, key variables and a
  line of text; one path that checks a gate stays closed.
- Coverage walk: every choice from every distinct state; no dead ends, runtime errors,
  unreachable endings or knots, or TODO markers.
- Browser: one path by keyboard on desktop, one by touch on a phone viewport with a reload and
  resume in the middle, plus the sandboxed-frame and `file://` runs.
