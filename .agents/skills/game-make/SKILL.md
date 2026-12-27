---
name: game-make
description: 'Take a game from a sentence to something playable, end to end: capture the idea, write the concept, choose the kit, create the project, build milestone after milestone with tests and captures, playtest, and release. Use on "make me a game about ...", "build a game where ...", "I want a <genre> for <platform>", "turn this idea into a game", "make it", "run with this", "build the whole thing", "surprise me with a game".'
argument-hint: "<what the game is> [platform]"
---
# Make a game, end to end

This is the whole pipeline. Each stage has its own skill; follow them in order and keep going
between stages without asking, unless a stop condition below applies.

Resuming (a new session, or after a compaction): `./gametime --main next <slug>` prints the step
that is next, the skill that takes it and what waits on the owner. Start there, not at stage 1.

1. Questions first, at most two rounds, then no more:
   platform or "you pick", the one thing it must nail, how much of the plan the owner wants to
   steer (this sets the agent mode: open = you write the plan and build; guided = you propose, they
   accept; strict = they write the plan, you build to it), art and audio taste, how big (one
   session, a weekend-sized game, more). Skip what the request or an existing plan already answers:
   a start request in `./gametime --main brief` already names the concept, the kit and the recipe,
   so begin at stage 3 for that concept and ask only what its plan leaves open.
2. `game-idea`: capture the request verbatim, so the origin is kept.
3. `game-plan`: concept from the idea; the pitch, pillars and mechanics pages, plus `scope` (what
   is cut first) and `tech` (the kit's budgets) and, for anything bigger than a weekend, `risks`;
   three to six milestones that each end in something playable (m1 is always "starter reshaped to the pitch").
   Open mode: write them. Guided: propose them and wait for the owner. Strict: stop here until the
   owner has written the pages.
4. `game-start`: kit, target, recipe; project created in a worktree; starter proven.
5. `game-build` for each milestone in order: build, test, look at captures, land the branch
   (`./gametime --main land <branch> --record <id> --done`: merged, tested and recorded in one step). After each milestone run `game-playtest` and fix what blocks the pitch before moving on.
   Milestones on a gate wait for the owner's acceptance in SlopPipe; keep building, and list what is
   waiting for acceptance in each update.
6. `game-release` when the last planned milestone is done, or earlier when the owner asks.
7. Tell the owner after each milestone in two or three lines (what is playable now, how to play
   it, what is next) with one capture, and send one notification at the end when the session has
   a tool for it.

Stop conditions: a guided or strict game waiting on the owner (say exactly what waits and where in
SlopPipe); a platform with no kit (offer `kit-new`); a blocker only the owner can clear (a licence,
an account, a purchase). Everything else: choose the reversible default, write it in a note, go on.

Quality bar: original art, music, text and characters; fun in the first minute; a player always
knows what to do next; the game can be finished; every claim in a report was checked in this session.
