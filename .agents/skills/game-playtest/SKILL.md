---
name: game-playtest
description: 'Playtest a kit game headlessly and judge it against its pitch, pillars and milestone goals, with captures as evidence, or collect and triage playtest feedback the owner or friends left in SlopPipe. Use on "playtest X", "how does X play", "send me screenshots of X", "is milestone 2 met", "check X before I try it", "what did the playtesters say about X", "triage the feedback on X".'
argument-hint: "<slug> [milestone id]"
---
# Playtest

1. `./gametime --main context <slug>`: note the pitch, the pillars, the milestone's goals and any
   open feedback (`./gametime --main feedback <slug> list`).
2. Run it: `./gametime test <slug> --out .cache/scratch/playtest/<slug>-<stamp>` and
   `./gametime preview <slug>` where the kit supports it.
3. Read `result.json` (scenarios, scope, audio, blockers) and open every capture you cite. `scope`
   limits what you may claim (for example "software-rendered", "one emulator").
4. Judge each goal of the milestone: met, not met, or needs a human, each with a scenario or capture
   as evidence. Judge the first minute against the pitch: does a new player see what to do and why
   it is fun. Say plainly what you could not judge headlessly (feel, audio balance, difficulty).
5. Feedback from people: restate each entry as a checkable claim, group duplicates, and rank by how
   much it blocks the pitch. Do not resolve entries here; `game-build` does when the fix is proven
   (`./gametime --main feedback <slug> resolve <id> --note "<what changed, which test>"`).
6. Record each problem a player would hit as one feedback entry (it lands in the game's Feedback
   list): `./gametime --main feedback <slug> add "<what happens, where>" --build <studio build id>
   --milestone <id> --tag <area> --author agent:<name>`; the verdict and goal table as a note:
   `./gametime --main note <slug> "<findings>" --title "playtest <date>" --author agent:<name>`;
   attach evidence to a milestone with `./gametime --main milestone <slug> <id> --evidence <path>`
   (status changes only when asked).
7. Report the goal table, two to four capture paths, the ranked feedback, and how the owner can play
   it (`./gametime play <slug>`, or the Studio page in SlopPipe for web builds).

Never: edit game code or the plan from this skill (report instead); call a visual or audio check
passed without opening the capture or reading the audio result.
