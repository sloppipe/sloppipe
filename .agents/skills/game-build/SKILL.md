---
name: game-build
description: 'Build or change a kit game: implement a milestone, continue the work, or act on playtest feedback, with build, headless test and captures after every change. Use on "build milestone 2 of X", "work on X", "next milestone for X", "keep going on X", "the jump in X feels floaty", "fix the crash on level 2", "make X harder", "address the feedback on X", "make the music in X quieter".'
argument-hint: "<slug> [milestone id | feedback]"
---
# Build a game milestone or fix

1. Read `./gametime --main context <slug>`: the pages are the spec, and it lists milestones and open
   playtest feedback. Then `platforms/<kit>/README.md` and `recipes/<recipe>.md` (tuning points).
   Phaser games: read `platforms/phaser/skills/phaser4-core/SKILL.md` before engine code.
   Picking the work up again (a new session, after a compaction): `./gametime --main next <slug>`
   names the step that is next.
2. Target: the milestone named, else the first active or planned one, else the open feedback.
   No milestone fits: add or propose one (`game-plan`) and build that.
3. Modes govern the plan, not the code. In strict mode build exactly what the pages say and put any
   deviation or question in a note; in open mode you may also update the plan to match what you
   learned (through `game-plan`).
4. Work in a worktree on `work/<slug>-<topic>`. Several independent parts: orchestrate with
   `game-builder` agents, one worktree each. (In a clone that `./gametime brief` calls not live,
   work on the session's branch and skip the worktree and step 8's landing.)
5. Feedback: restate it as a claim you can check ("the jump apex takes 40 frames"), find the tuning
   point, change it, prove it with a replay or state assertion, and resolve the feedback entry
   (`./gametime --main feedback <slug> resolve <id> --note "<what changed>"`).
6. After every change: `./gametime build <slug>` then `./gametime test <slug>`. Replays are
   frame-timed: any code change can shift them, so rerun, never assume. A new mechanic gets a new
   scripted-input test with read-only state assertions. Game logic counts game frames, not wall time.
7. Look: `./gametime preview <slug>` and open the captures you will cite. A build that passes tests
   but looks broken or is dull for the first minute is not done; iterate.
8. Before merging, read the context from main again; if the pages that define this work changed,
   stop and report the difference. The orchestrator (never a delegated agent) lands the branch:
   `./gametime --main land work/<slug>-<topic> --record <id> --done`. It refuses a branch that
   changes `content/`, tests the game with the branch merged, undoes the merge when the test fails,
   and otherwise commits the merge and records the result as the milestone's evidence (guided mode
   makes that a proposal). Work that does not finish a milestone: leave out `--record`.
9. Evidence goes stale when the game's source changes after it. To record again without a merge:
   `./gametime --main test <slug> --record <id> [--done]`. Then `./gametime --main plancheck <slug>`
   and a note of what changed and why. Check the result against the milestone and the pitch, not
   against your task list.

Report: commits, scenarios passed of total, the result path, two to four capture paths, the
milestone status, questions parked for the owner (numbered, A/B/C, with a recommendation).
Stop and report when the same test still fails after two different fixes, or the work needs a
design call only the owner can make (pick the reversible default, note it, keep going elsewhere).
Never: claim a check that did not run; weaken or delete a test to get green; edit the plan from
the branch; touch a protected game; use art, music or characters that are not original.
