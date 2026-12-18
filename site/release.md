# Release a game

You will end up with a verified copy of the game in its release folder, written only after the plan
check and the kit's full gate passed, and a milestone marked done with that proof.

## Before you release

- The game's code is merged to `main` and `games/<slug>/` has no uncommitted changes.
- `./gametime plancheck <slug>` passes. If it fails, see [Agent modes](./agent-modes#the-baseline):
  usually an agent changed a guarded page, and you either review it in the app or ask the agent to
  turn the change into a proposal or a note.
- `./gametime gates <slug>` shows which gates are open. By default they do not block a release; they
  do when you turned on **Release gates** for the game ([Goals and gates](./goals-gates#gates-and-releases)).

## 1. Run the release

With an agent: "ship pebble-hop". By hand:

```sh
./gametime release pebble-hop
```

What happens, in order:

1. The plan check for this game. A violation stops here (exit 1); the kit is not called.
2. Open gates are printed, for example `gates not passed for pebble-hop: vertical-slice`, and stop
   the release only if Release gates is on.
3. The kit's full gate runs: the same build, boot and replay scenarios as `test`, each printed as a
   `PASS` or `FAIL` line.
4. Only when all of them pass, the artifact is copied to the release folder and its path is printed.

A failed scenario stops the release and nothing is written. Fix it (or ask your agent to), then run
the release again. Never copy an artifact by hand around the gate.

## 2. Where it lands

| Kit | Release folder | Then |
|---|---|---|
| `phaser`, `playcanvas`, `ink` (web) | `games/<slug>/release/` | Copy the folder to any static HTTPS host; paths are relative. Installable from an HTTPS address ([Kits and the Studio](./kits-studio#installable-web-builds)). |
| Console kits, `godot`, `renpy` | `games/<slug>/dist/` | The ROM or package to share. `./gametime play <slug>` prints how to run it. |

The command ends with the same publishing and install hints for web games:

```
games/pebble-hop/release/index.html
Publish: copy games/pebble-hop/release/ to any static HTTPS host (any folder works; paths are relative).
```

## 3. Record it

Your agent commits the release files (`release(<slug>): <milestone or version>`) and records the
milestone done with the release result as evidence. In a guided game that becomes a proposal for
you. Then accept the milestone on the Goals tab ([Accept a milestone](./goals-gates#_3-accept-a-milestone)).

The release report says what the gate covered and what it did not: real hardware, real phones, other
operating systems. Those are not tested anywhere (see
[What is proven](./kits-studio#what-is-proven-and-what-is-not)).

## After a final release

Add a `devlog` entry, tick the `release` page's checklist, and consider a `postmortem` page
([Plan a game](./plan)).
