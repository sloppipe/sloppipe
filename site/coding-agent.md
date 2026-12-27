# Work with a coding agent

You will end up knowing what to say to your agent for each kind of request, what it does in return,
and what it is not allowed to do.

## Set up

Open the repository in your agent (Claude Code or Codex; any agent that runs shell commands can
follow the same instructions). It reads `AGENTS.md` on start (Claude Code through `CLAUDE.md`).
Workflows live as skills in `.agents/skills/`, linked for Claude Code from `.claude/skills/`; you
can also call one by name, for example `/game-plan`. Agent types for delegated work are in
`.claude/agents/`.

Ask in plain words. A good first message in a session: "what is going on?". The agent runs
`./gametime brief` (checkout, plans, modes, waiting proposals, start requests, new ideas) and
`./gametime context <slug>` for the game you name.

## What to say

| You say | Skill | The agent |
|---|---|---|
| "Make me a game about a frog crossing a river", "build the whole thing" | `game-make` | Asks everything up front (at most two rounds: platform, the one thing it must nail, how much of the plan you steer, art and audio taste, size), then runs the whole pipeline below without more questions, telling you after each milestone what is playable. |
| "New idea: ...", "jot this down", a link or image | `game-idea` | Adds your words to the Inbox and stops. One line back: the idea id. |
| "Flesh out pebble-hop", "write the mechanics page", "add a milestone" | `game-plan` | Writes pages, goals and milestones under the game's agent mode: edits in open, proposes in guided, writes a note in strict. Validates and runs the plan check. |
| "Make this a Game Boy game", "start building pebble-hop" | `game-start` | Picks kit, target and recipe (or uses your start request), creates the game in a worktree, builds and tests the starter, records milestone m1. |
| "Build milestone 2 of pebble-hop", "work on it", feedback on a build | `game-build` | Implements one milestone or fix in a worktree; after every change runs build and test and looks at captures; records the milestone done with evidence. |
| "Playtest pebble-hop", "is milestone 2 met", "triage the feedback" | `game-playtest` | Runs the tests headless, judges each goal (met, not met, needs a human) with captures, files problems as feedback, writes a playtest note. |
| "Ship pebble-hop", "release it" | `game-release` | Plan check, gates report, then the kit's release gate; reports the artifact, its checksum and what the gate did not cover. |
| "Add a puzzle starter to phaser", "bump Godot", "selftest the kits" | `kit-work` | Extends or maintains one kit and reruns its selftest. |
| "Add an N64 kit" | `kit-new` | Asks once about targets, licences and hardware, then builds a kit to the kit contract. Anything needing a licence, account or BIOS is reported as blocked, never accepted for you. |
| "What did agents change?", "anything to review?" | (none) | Runs `./gametime changes [slug]`. |

The agent stops and asks you only for: a guided or strict game waiting on you (it says what waits
and where in the app), a platform with no kit, or a blocker only you can clear (a licence, an
account, a purchase). Other choices it makes itself, picks the reversible option and writes it in a
note.

Its reports end with questions as a numbered list with options and a recommendation. You can answer
in the same shape: "1 A, 2 B".

## What the hooks stop it from doing

The repo ships project hooks (`.claude/settings.json`, `.codex/hooks.json`). Before each file write
or shell command, they ask `./gametime guard`; at the end of a turn they run a plan check. When a
hook blocks the agent, its message names the command to use instead.

| The agent tries to | It is told |
|---|---|
| Edit a page of a guided game directly | Write the full page to a scratch file, then `./gametime propose`. |
| Edit a page in a strict game or a locked page | Read only; write a note instead. |
| Write `settings.json` or `baseline.json` | Owner-only: suggest a change with `./gametime note`. |
| Run `./gametime owner ...` | That is your tooling; agents never run it. |
| `git stash`, `git reset --hard`, `git checkout <branch>`, `git add -A` or `git commit -a` in the main checkout | The main checkout is live (the app serves it): stage explicit paths, and do code work in a worktree. |
| `git rebase`, `git pull --rebase` or `git commit --amend` in the main checkout | History there only moves forward: merge a work branch with `./gametime land <branch>`, or make a new commit. |
| Force-push, or delete or move `main` | Never; make a new commit instead. |

The guard reads through `bash -c "..."`, `eval`, `xargs` and here-documents, so wrapping a command
does not hide it.

The hooks are a guard rail for agents that forget the rules, not a security boundary. They allow the
action when the guard itself cannot run, and say so: Claude Code shows "its guard did NOT run" with
the reason, and every such case is appended to `.cache/hooks.log` in the checkout. If you see that
message, `./gametime brief` usually shows the error.

### Which checkout is live

The guard's git rules apply to the checkout the app serves. That is declared, not guessed:

```sh
git config gametime.live true     # the served checkout (install-committer.sh sets this)
git config gametime.live false    # an ordinary clone that nothing serves, e.g. a cloud session
```

Unset counts as live. In a clone declared not live the agent works on its branch directly, with no
worktree, and its plan changes reach you when that branch is merged to `main`.

## Rules agents follow

- Code is written in a worktree on a `work/<topic>` branch and comes back with
  `./gametime land <branch>`: it refuses a branch that changes `content/`, runs the tests of the
  games the branch touches with the branch merged, and undoes the merge if one fails. With
  `--record <milestone> --done` the passing result becomes that milestone's evidence. Plans are
  written in the main checkout, because that is what the app shows.
- After a break, `./gametime next <slug>` tells the agent (and you) what the next step is, which
  skill takes it, and what is waiting on you.
- No claim that a check passed unless it ran in that session.
- Original art, music, text and characters only; references on the mood board are never copied.

Next: [kits and the Studio](./kits-studio).
