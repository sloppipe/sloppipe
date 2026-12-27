---
name: game-start
description: 'Pick the kit, target and recipe for a game and create the playable project from a starter: promote a SlopPipe concept to a kit game, or port a game to another platform. Use on "make this a Game Boy game", "start building X", "what platform should X be on", "prototype X for the browser", "set up a NES platformer", "also make X for Game Gear", "which kit fits this".'
argument-hint: "<slug or request> [platform]"
---
# Start a game from a kit

1. Read `./gametime --main context <slug>` when a plan exists, then `docs/CHOOSING.md` and
   `docs/CAPABILITIES.md`. `./gametime kits` lists the live targets and recipes.
   A line "START REQUESTED by the owner" (also listed by `./gametime --main brief`) is the owner's
   choice of kit, target and recipe from SlopPipe: use it, skip step 2, and say so in the report.
   If the kits cannot run it (the line names the problem), tell the owner and offer the nearest fit.
2. Choose kit, target and recipe with CHOOSING: a named console means that kit (a real ROM); a retro
   look with no console named means `phaser` (browser) or `godot` (desktop); text-driven stories fit
   the narrative kits. Only rows marked ready are promises. No kit for the platform: say so and
   offer the `kit-new` skill; never fake a platform. No matching recipe: take the nearest and say so.
3. Tools: `./gametime doctor --kit K --json`; when something is missing, `./gametime setup --kit K`
   (idempotent, installs only into the shared cache; never accept a licence for the owner).
4. Work in a worktree on `work/<slug>` (never in the main checkout, never by switching its branch):
   `./gametime new <slug> --kit K [--target T] [--recipe R]`. With a start request, plain
   `./gametime new <slug>` uses it (flags override); it reads this checkout's copy of the plan, so
   cut the worktree from current `main` or pass the request's values as flags. An existing concept is promoted: the
   game's `docs/brief.md` points at the plan. Experiments go to `--dest .cache/scratch/<name>`,
   never into `games/`.
5. Prove the starter: `./gametime build <slug>` and `./gametime test <slug>`; open two captures.
6. Record milestone m1 ("starter reshaped to the pitch") with `./gametime --main milestone <slug> m1 ...`
   (guided mode turns it into a proposal; strict mode: write a note instead).
7. Commit on the branch: `feat(<slug>): start from the <kit> <recipe> starter`. The orchestrator
   lands it: `./gametime --main land work/<slug>`.

Report: kit, target and recipe with one line of why each; the test result path; captures; the m1 text.
Porting: a second platform is a second game folder (or a second target where the kit has one);
nothing ports automatically, so plan it as milestones.
Never: touch a protected game; put throwaway projects in `games/`; run other kits' selftests.
