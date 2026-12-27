---
name: game-release
description: 'Release a kit game or a milestone of it: plan check and the kit''s release gate first, then the verified artifact, the milestone marked done with evidence and the owner told how to play it. Use on "ship X", "release X", "cut a build of X", "make a release of milestone 3", "is X ready to ship".'
argument-hint: "<slug> [milestone id]"
---
# Release

1. On main, with `games/<slug>` clean and merged. `./gametime plancheck <slug>` must pass; if it
   fails see "Plan check failures". `./gametime --main gates <slug>`: tell the owner which gates are
   open and why (stale evidence: `./gametime --main test <slug> --record <id>` records a fresh run; not accepted:
   only the owner accepts, in SlopPipe's Goals screen). `release` prints the open gates and refuses
   on them only when the game's "Release gates" setting is on.
2. `./gametime release <slug>`: it runs the plan check, then the kit's full gate, and only then
   writes the artifact. On failure report the failing scenario and stop; never overwrite or
   hand-copy an artifact, never skip the gate.
3. Commit the tracked release outputs by explicit paths: `release(<slug>): <milestone or version>`;
   push with a plain `git push` (`AGENTS.md`, "Checkouts": never forced).
4. `./gametime --main milestone <slug> <id> --status done --evidence <release result path>`
   (guided mode: it becomes a proposal the owner accepts).
5. Plan pages: tick what is true on the game's `release` page checklist and add a `devlog` entry
   (through `game-plan`, under the game's mode); after a final release offer the `postmortem` page.
6. Tell the owner: artifact path and sha256, what the gate covered and what it did not (real
   hardware, real phones, other operating systems), and how to play it.

Plan check failures: your own change, put the file back and send it as a proposal or note;
someone else's, write a note and ask the owner to review it in SlopPipe. Never edit
`baseline.json`, never run `./gametime owner`, never release around a failing check.
