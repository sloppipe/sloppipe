# Start here

gametime is a workspace for making games with a coding agent. One command, `./gametime`, drives
a set of platform kits that build, test and capture real games, from NES and Game Boy ROMs to
browser and desktop games. SlopPipe is the planning side: a phone-friendly web app where you keep
ideas, game concepts, design pages, mood boards, goals and playtest feedback. Both work on the same
plain files in one git repository, so you, your agent and the app always see the same plan. The
app is optional: everything it does is also a file or a command.

## The two halves

| Half | What it is | You use it for |
|---|---|---|
| `./gametime` and the kits | A Python 3 command-line tool (no install) plus one kit per platform in `platforms/`. Each kit pins its toolchain, boots the real game in an emulator or headless browser, replays scripted input and saves screenshots. | Creating, building, testing and releasing games. |
| SlopPipe | A web app that runs in Docker next to PostgreSQL and reads and writes the `content/` folder of your checkout. A small host service commits your saves to git. | Capturing ideas from your phone, planning, reviewing what agents changed, playtesting. |

## Who does what

| You | Your coding agent |
|---|---|
| Capture ideas, pick the kit, write or approve the plan, accept milestones, play builds, decide. | Reads the plan with `./gametime context`, writes code in a worktree, runs build and test after every change, records evidence, writes notes and proposals. |
| Set each game's agent mode: how much an agent may change in the plan. | Follows the mode. Project hooks stop it when it forgets. |

Any agent that can run shell commands works (the repo ships instructions for Claude Code and Codex).
Nothing requires one: every step in these pages can be done by hand.

## Walkthroughs

| If you want to | Read |
|---|---|
| Run the planning app on your server | [Install the planning app](./install) |
| Make a game from the terminal only | [Make a game without the app](./quick-game) |
| Save an idea from your phone or the terminal | [Capture an idea](./ideas) |
| Turn an idea into a game your agent builds | [Idea to concept to game](./idea-to-game) |
| Write the design: pages, mood board, notes, locks | [Plan a game](./plan) |
| Track progress and sign off on it | [Goals, milestones and gates](./goals-gates) |
| Decide how much agents may change | [Agent modes and review](./agent-modes) |
| Know what to say to your agent | [Work with a coding agent](./coding-agent) |
| Pick a platform and play builds | [Kits and the Studio](./kits-studio) |
| Let friends play and leave feedback | [Playtest and feedback](./playtest) |
| Ship a version | [Release a game](./release) |
| Look up a command or fix a problem | [Reference](./reference) |

Screenshots in these pages come from a throwaway demo instance with made-up content (a frog game
called Pebble Hop and an idle game called Lighthouse Keeper).
