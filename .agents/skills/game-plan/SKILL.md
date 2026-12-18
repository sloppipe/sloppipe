---
name: game-plan
description: 'Develop a game''s plan in SlopPipe under that game''s agent mode: turn an idea into a concept, write or rewrite design pages (pitch, pillars, mechanics, story and characters, levels, art direction, audio direction, scope, risks), goals, milestones and mood-board references, or propose changes when the game is guided. Use on "flesh out the concept for X", "turn idea Y into a concept", "write the mechanics page for X", "brainstorm levels for X", "add a milestone to X", "update the goals", "propose a better pitch", "what should X be".'
argument-hint: "<slug or idea id> <what to develop>"
---
# Plan a game (SlopPipe content)

Plans are files under `content/`. The owner reads and edits them in SlopPipe, which shows the main
checkout only: always read and write plans with `./gametime --main ...` (a no-op on main).

1. Read `./gametime --main context <slug>` first. It prints the mode, the locks, every page, the
   goals, waiting proposals, open playtest feedback, and `may change` per document. No entry yet:
   `./gametime --main concept <slug> [--from-idea <idea id>] [--title T]` (new concepts start open).
2. Change a document with one command; it does the right thing for the game's mode:
   write the full new document to `.cache/scratch/plan/<slug>-<doc>.md`, then
   `./gametime --main write <slug> <doc> --summary "what and why" --file <that file> --author agent:<name>`.
   - open mode: the document is replaced (the command prints a commit subject);
   - guided mode: it becomes a proposal the owner accepts or rejects in SlopPipe; the document
     itself is untouched. Replace your own older proposal with `./gametime --main propose ... --supersedes <id>`;
   - strict mode or a locked page: refused. Write a note instead:
     `./gametime --main note <slug> "<text>" --page <doc> --author agent:<name>`.
   `<doc>` is a page id, `goals` or `moodboard`. New page from a template:
   `./gametime --main page <slug> <template> [--id ID]`. Design templates (the standard sections):
   `pitch`, `pillars`, `mechanics`, `story`, `levels`, `art-direction`, `audio-direction`.
   Production templates (add them when they earn their place): `tech`, `scope`, `risks`, `ux`
   (controls, UX and accessibility), `playtest-plan`, `release` (release and store page), `devlog`,
   `postmortem`. Anything else: `free --id <name>`.
3. Goals and milestones: `./gametime --main goal ...` and `./gametime --main milestone ...`
   (never hand-format `goals.json`). A milestone names what must be true and how it will be shown
   (a test, a capture, a playtest). Put the ones that mark a stage on a gate with `--gate`
   (`prototype`, `vertical-slice`, `content-complete`, `release-candidate`, `release`);
   `./gametime --main gates <slug>` shows the track and what blocks each gate. A gate passes when
   every milestone on it is done, has passing evidence and the owner accepted it in SlopPipe:
   never write `accepted` yourself, and never change an accepted milestone (the command refuses).
4. Mood board: references only. Every item records its source and what to take from it; a reference
   is never copied into `games/`. Original art, music, text and characters only; no real people.
5. Check: `./gametime --main validate` and `./gametime --main plancheck <slug>` must pass.
6. Commit only if your session works in the main checkout, by explicit paths:
   `docs(content): <what> for <slug> (agent:<name>)`. Otherwise the commit service records it.
7. Report: documents changed or proposal ids; open questions as a numbered list with options A/B/C
   and your recommendation; and "needs a first review in SlopPipe" when context says there is no
   owner baseline yet.

Writing well: a pitch is one paragraph plus the hook; pillars are three to five tests a feature
must pass; mechanics name the verbs, the loop and the fail state; scope says what is cut. Write
decisions, not options, unless the owner asked for options. Size the game to what the kit can
ship in a few milestones (`docs/CAPABILITIES.md`).

When the plan check fails:
- rule `baseline` (a guided or strict game the owner has not reviewed yet, or a deleted baseline):
  nothing for you to fix; tell the owner a first reviewed save in SlopPipe is needed;
- on a document you changed: put your file back (`git restore --source=HEAD -- <path>`) and send
  the change as a proposal (guided) or a note (strict or locked);
- on a document you did not change: leave it, write a note naming the document and rule, and tell
  the owner. Never repair someone else's change, and never the baseline.

Never: edit `settings.json`, `baseline.json` or `proposals/decisions.jsonl`; run `./gametime owner`;
hand-write files in `proposals/`; leave plan changes in a worktree branch (the owner cannot see them).
