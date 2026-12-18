# Interactive fiction (ink)

A branching story written in [ink](https://github.com/inkle/ink) script, played in a small web
player that works offline, on a phone, from a plain folder and inside the SlopPipe Studio frame.
The starter story, _The Tide That Stayed Out_, is about 5,000 words with five endings; one
playthrough takes 10 to 15 minutes. Rewrite it.

| Path | What |
|---|---|
| `story/main.ink` | Entry point: global tags, variables, the opening and the hub. `INCLUDE`s the rest. |
| `story/places.ink`, `story/endings.ink` | The other knots. Split or rename freely; every `.ink` file must be `INCLUDE`d. |
| `tests/paths.json` | Scripted playthroughs the tests replay, and the coverage walk's bounds. |
| `web/` | The player: `index.html`, `style.css` (theme tokens at the top), `player.js`. Copied to `dist/` as is. |
| `docs/brief.md` | The owner's brief for this game. |
| `dist/` | Build output (ignored): `web/` plus `ink.js` (runtime), `story.js` (compiled story), `LICENSES.txt`. |

## Commands
Run from the repo root (`<slug>` is this folder's name under `games/`):
```
./gametime build <slug>      # compile story/*.ink and bundle dist/; errors print as story/file.ink:LINE
./gametime test <slug>       # the full gate (below); writes result.json and screenshots
./gametime play <slug>       # how to open it (dist/index.html works straight from disk)
./gametime preview <slug>    # test, then copy screenshots to preview/
./gametime release <slug>    # test, then copy the verified dist/ to release/
```

## Writing your story
Start in `story/main.ink`. The first lines are **global tags**, which must come before any text:
```
# title: The Tide That Stayed Out
# byline: A short story in ink
# stat: hours / Hours to moonrise      (show a variable in the header: <variable> / <label>)
```
The basics, all used in the starter:
```
=== harbour ===                 a knot (a scene); -> harbour goes there
= pier                          a stitch inside the knot; -> harbour.pier
Plain lines are text. _italic_ and **bold** work in the player.
* [Look at the boats]           a once-only choice; [brackets] keep the text out of the story
    The boats are tilted on the mud.
+ [Wait]                        a sticky choice: offered again every time
    -> harbour
- (after) The gather: both branches continue here. (after) is a label you can test.
VAR hours = 6                   global state; ~ hours = hours - 1 changes it
LIST satchel = (lamp), rope     a set of items; ~ satchel += rope, {satchel ? rope}
{ hours > 3: Morning. - else: Afternoon. }      conditional text (multi-line form too)
{harbour: You have been here before.}           visit counts: a knot's name is how often you saw it
{&first|second|third}           a cycle; {~a|b} shuffles; {a|b|c} stops at the last
=== function pass(n) ===        functions: ~ pass(1)
-> END                          the story is over
```
Tags the player understands, at the end of a line:
- `# scene: The harbour` starts a new page with a small heading.
- `# clear` starts a new page without a heading.
- `# class: letter` (or `aside`) styles that paragraph; add your own classes in `style.css`.
- `# ending: harbour-light # ending-title: The Harbour Light` on the **last line before `-> END`**
  marks an ending. Every `-> END` must be reached through such a line: the tests call an end
  without one a dead end. The player shows the title and counts endings found.

Write in short paragraphs (two or three sentences read well on a phone). Keep choices short and
distinct, and make the important ones change a variable that later text reads back.

## Testing your story
`./gametime test` is the gate (`release` refuses unless it passes):
1. **Compile clean**: no ink errors, warnings or `TODO:` lines, and no `.ink` file left out.
2. **Deterministic**: two builds give the same bytes.
3. **Paths**: every entry in `tests/paths.json` replays its choices and checks the result.
4. **Coverage walk**: tries every choice from every distinct state (bounded by `walk` in
   `paths.json`) and fails on dead ends, runtime errors, unreachable endings or knots, and
   missing-content markers (`TODO`, `TBD`, `FIXME`, `XXX`, `[[...]]`, `{{...}}`) in reachable text.
5. **Browser**: headless Chromium plays a desktop path with the keyboard and a phone path with
   touch, reloads mid-story and resumes, checks restart asks first, runs inside the Studio
   sandbox with storage blocked and from `file://`, with no console errors or outside requests.

A path in `tests/paths.json`:
```json
{"name": "bell ending", "browser": "desktop",
 "choose": ["Get up", "storm lamp", 2, "ring it"],
 "expect": {"ending": "bell", "vars": {"pell": 3, "satchel": ["almanac", "lamp"]},
            "text": ["Rang it."], "notText": [], "tags": [], "visited": ["seabed"],
            "choices": [], "notChoices": []}}
```
`choose` items are a piece of the choice text (must match exactly one offered choice) or a
1-based number. `browser` (`desktop`, `phone` or `both`) picks the paths the browser run plays.
When a step fails, the report lists the choices that were offered, so fix the path from that.

## Changing the player
- Colours, type and spacing: the tokens at the top of `web/style.css` (light and dark).
- The title emblem: the inline SVG in `web/index.html`.
- Saving: progress is kept in `localStorage` under `ink:<slug>:*` after every choice. Where
  storage is blocked (the Studio frame, some private modes) the player keeps it in memory and
  shows a small icon in the header. Saves from an older build are tried and dropped if they no
  longer load.
- Keep scripts classic (`<script src>`, no `type="module"`) and paths relative: the build
  refuses anything else, because the bundle must open from a plain folder and in a sandbox.

## Ink gotchas
- Global tags must be the very first lines of `main.ink`, before any text.
- A line of text that starts with `*`, `+` or `-` is read as a choice or gather: escape the
  first character with a backslash (`\*`) or rephrase.
- Knot, stitch, label, variable and LIST item names share one namespace: a stitch called
  `lamp` clashes with a LIST item `lamp`.
- Once-only `*` choices run out. If a knot can be revisited, keep one sticky `+` choice (or a
  fallback `* ->`), otherwise the story "runs out of content" (the coverage walk finds these).
- Choices inside a `{ ... }` block followed by more text outside it are not a choice point:
  the text after the block runs straight away. Put such choices in their own stitch.
- Content before the first knot runs once at the start; the first `===` ends it, so put
  `-> start` before any `=== function ===`.
- `|` is not allowed in tags; use two tags (`# ending: x # ending-title: Y`).
