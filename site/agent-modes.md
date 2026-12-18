# Agent modes and review

You will end up choosing how much agents may change in each game's plan, accepting or rejecting an
agent's proposal, and checking what changed since you last looked.

## The three modes

| Mode | Pages, goals, mood board | New pages | What you do |
|---|---|---|---|
| **Open** | Agents edit directly and may write the whole concept. | yes | Read the Changes screen; revert what you do not want. |
| **Guided** | Agents write proposals. Nothing changes until you accept. | by proposal | Accept or reject each proposal. |
| **Strict** | Agents only read. | no | Write the plan yourself; agents build to it. |

In every mode agents may add notes, inbox ideas and playtest feedback. In no mode may they change a
game's settings, its baseline or its decision log, or edit a [locked page](./plan#lock-a-page).

Modes govern the plan, not the code: in a strict game an agent still writes the game's code, exactly
as the pages say.

## Set the mode

1. Open the game, then **Settings**.
2. Under **Agent mode**, pick **Open**, **Guided** or **Strict**.
3. Tap **Save**.

![A game's Settings on a phone: Agent mode with Open selected, title, summary, release gates, and the Locks list](./images/game-settings.webp){.phone}

Switching from open to guided or strict records every document as it is now as your reviewed
version, so earlier open-mode edits become the starting point.

Further down the same screen:

| Block | What it shows |
|---|---|
| **Plan check** | `./gametime plancheck` for this game: `pass`, or each guarded document that differs from your last saved version, with a diff. |
| **Agent view** | Exactly what an agent is told about this game (the output of `./gametime context <slug>`), with a copy button. |

## Review a proposal

In a guided game, an agent's change arrives as a proposal. The commit service can notify you of
new proposals ([Install, step 5](./install#_5-the-commit-service)).

1. Open the game's **Proposals** tab and tap a proposal. Its title is the agent's summary.
2. Read the diff: red lines are the current page, green lines the proposal. **Whole file** shows the
   full proposed text.
3. Tap **Accept** to replace the page with the proposal, or **Reject** to keep the page as it is.
   Confirm in the dialog.

![A proposal on a phone: the agent's summary as the title, the diff of the pitch page, and Reject and Accept at the bottom](./images/proposal.webp){.phone}

Accepting writes the page and records it as your reviewed version; both decisions go into the
game's decision log. If the page changes while you are looking at the diff, accepting is refused;
reload and look again.

## The Changes screen

**Changes** lists every commit that touched your plans, grouped by game, newest first, with a
`new` count since your last visit.

![The Changes screen on a computer: a pending commit, then commits grouped by game with OWNER and AGENT badges, Diff and Revert buttons](./images/changes.webp)

| Part | Use |
|---|---|
| **All games**, **All kinds** | Filter by game or document kind. |
| **All** / **Agents** | Show only agent commits. |
| Badge | `OWNER` for your saves, `AGENT` (or the agent's name, like `AGENT:PLANNER`) for everything else. |
| **Pending commit** | Saved files the commit service has not committed yet. |
| **Diff** | What changed in that file. |
| **Revert** / **Undo add** | Put the file back as it was before that commit. |
| **Mark all seen** | Move your last-seen marker to the newest commit. |

From the terminal, `./gametime changes [<slug>]` lists the same with who changed what.

## The baseline

Each game keeps a `baseline.json`: a fingerprint of every guarded document as you last saved,
accepted or reviewed it. Only the app (your saves) writes it; agents never do, and the project
hooks stop them from trying.

`./gametime plancheck` compares the documents with the baseline. A difference is a problem when the
page is locked, the game is strict, the game is guided and no proposal was accepted, or the settings
changed. Open mode allows the rest. `./gametime release` refuses while the plan check fails.

This is cooperative: it catches an agent that strayed, it is not a security boundary. Anyone with
write access to the checkout could edit the files; git history shows who did.

Next: [work with a coding agent](./coding-agent).
