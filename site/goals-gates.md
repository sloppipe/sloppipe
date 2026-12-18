# Goals, milestones and gates

You will end up with goals and milestones for a game, milestones placed on gates, and a milestone
you accepted after looking at its proof.

| Word | Meaning |
|---|---|
| Goal | Something the game must achieve, for example "Fun in the first minute". |
| Milestone | A step that ends in something you can check: a test, a capture, a playtest. Status `planned`, `active`, `done` or `dropped`. |
| Evidence | The proof attached to a milestone. For a kit game: a passing test or release result of that game. |
| Gate | A stage: **Prototype**, **Vertical slice**, **Content complete**, **Release candidate**, **Release**. A milestone may sit on one. |
| Accepted | Your sign-off on a done milestone. Only you give it, in the app. |

## 1. Add goals and milestones

1. Open the game's **Goals** tab.
2. Tap **Goal** to add a goal, or **Milestone** under a goal (or under **Milestones without a
   goal**) to add a milestone.
3. Give it a title, and for a milestone pick its **Gate** if it marks a stage.
4. Tap **Save**.

**Plan** shows goals with their milestones; **Grid** shows the milestones as a table.

Agents add them from the terminal under the game's agent mode:

```sh
./gametime goal pebble-hop fun --title "Fun in the first minute"
./gametime milestone pebble-hop m1 --title "One river, sinking stones" --goal fun --gate prototype
```

## 2. What "done" needs

A milestone of a kit game can be set to done only with passing evidence: a kit test or release
`result.json` of that same game, produced from the game as it is now. Your agent records it after a
test run:

```sh
./gametime milestone pebble-hop m1 --status done \
  --evidence .cache/scratch/phaser-test/pebble-hop/result.json
```

Without a passing result the command refuses. For a concept with no kit game yet, a document or note
path counts as evidence.

Evidence goes **stale** when the game's source files change after the test, or the result file is
rewritten. Run the test again and record it again.

## 3. Accept a milestone

A done milestone shows its evidence state (`passing`, `stale`, `failing`) and a **review** link.

1. Tap **review** on the milestone. The proof panel opens: scenario count, kit, target, when it ran,
   a link to the build, and the captures.
2. Look at the captures. Open the build in the [Studio](./kits-studio) and play it if you want.
3. Tap **Accept**.

![The Goals tab on a computer: milestone m1 done with passing evidence, its proof panel open with 15/15 scenarios and six captures, and the Accept button](./images/goals-accept.webp)

The milestone now shows **accepted**, and its gate in the track at the top turns green once every
milestone on it is done, proven and accepted.

![The same Goals tab after accepting: Prototype passed in the gate track, Vertical slice still open](./images/goals-accepted.webp)

Changing the evidence later voids the acceptance; the gate opens again until you accept again. The
milestone's menu has **Withdraw** (keeps it done, reopens the gate) and **Reopen** (back to
`active`). Agents can never write or remove an acceptance, and the command line refuses to change an
accepted milestone.

## 4. Read the gates

The track at the top of the Goals tab (and on the Overview) shows each gate: passed, open, or empty
(no milestones on it). The same from the terminal:

```
$ ./gametime gates pebble-hop
gates for pebble-hop (in order: prototype, vertical-slice, content-complete, release-candidate, release)
  prototype          OPEN   m1: not accepted by the owner
  vertical-slice     OPEN   m2: status planned
```

Each open gate names what blocks it: a status, missing or stale evidence, or a missing acceptance.

## Gates and releases

By default `./gametime release` prints the gates that are not passed and releases anyway. To make
open gates block a release, open the game's **Settings** and tick **Release gates** (the label
changes from "Release ignores gates" to "Release needs gates"), then **Save**. It blocks only when a
milestone carries the `release` gate and a gate before it is open.

Next: [agent modes and review](./agent-modes).
