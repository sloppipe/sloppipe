# Idea to concept to game

You will end up with a game concept in the app, a start request that names the kit and recipe, and
a playable starter game in `games/<slug>/` that your agent created from it.

The three stages:

| Stage | What exists | Shown as |
|---|---|---|
| Idea | one file in the Inbox | `NEW`, `KEPT` |
| Concept | `content/games/<slug>/` with a pitch page, settings and goals | `CONCEPT` |
| Game | the concept plus `games/<slug>/`, made from a kit starter | the kit's badge, for example `PHASER` |

## 1. Make it a game

1. In the Inbox, open the idea.
2. Tap **Make it a game**.

   ![An idea opened on a phone: New, Kept, Archive, Promote to concept, Make it a game and Delete above the idea text](./images/idea-detail.webp){.phone}

3. In the dialog, check the **Slug** (the folder name: a-z, 0-9 and `-`, 2 to 41 characters) and
   the **Title**.
4. Pick the **Agents** mode: **Open**, **Guided** or **Strict** (see
   [Agent modes and review](./agent-modes)). You can change it later.
5. Pick a **Kit**. Each tile shows the kit's targets; the line under the grid describes the selected
   kit. Then pick a **Recipe** (what kind of game the starter is). Not sure? See
   [Kits and the Studio](./kits-studio), or pick **Decide later**.
6. Tap **Make it a game**.

![The Make it a game dialog on a phone: slug, title, agent mode, the kit grid with Phaser selected and its recipes](./images/make-it-a-game.webp){.phone}

The app opens the new game's **Overview**. A toast confirms the start request, and the idea is now
marked as promoted. All of it is one save, so it becomes one commit.

**Promote to concept** does the same without a kit choice: the concept has no start request until
you pick one.

## 2. The Start building card

The Overview of a concept with a start request shows the **Start building** card:

![The Overview on a phone: Stage concept, the Start building card with Phaser platformer, the RUN and SAY lines, and the Design checklist](./images/start-card.webp){.phone}

| Line | What to do with it |
|---|---|
| **RUN** `./gametime new <slug>` | Run it yourself in the checkout, if you want the starter without an agent. |
| **SAY** `start building <slug>` | Copy it and send it to your coding agent. |
| **Change** / **Withdraw** | Pick a different kit or recipe, or drop the request. |

The copy buttons sit at the right of each line.

## 3. Tell your agent

Paste `start building pebble-hop` into your agent session in the repo. The agent:

1. Reads the plan (`./gametime context pebble-hop`). Your start request appears there and in
   `./gametime brief`, so it uses your kit and recipe instead of choosing one.
2. Checks the kit's tools and runs `./gametime setup --kit <kit>` if something is missing.
3. Creates the game in a worktree with `./gametime new pebble-hop`, which prints
   `using the owner's start request (kit phaser ...)`.
4. Builds and tests the starter, looks at two captures, and records milestone `m1`, "starter
   reshaped to the pitch".
5. Reports the kit, target and recipe with a line of why, the test result path and captures.

The app never creates the game itself: its view of the checkout is read-only outside `content/`.
Once `games/<slug>/` exists, the card disappears and the Overview shows the stage `game` and the kit.

Without an agent, run the RUN line, then `./gametime build <slug>` and `./gametime test <slug>`
([Make a game without the app](./quick-game)).

## A concept made by an agent

If an agent creates a concept from the terminal (`./gametime concept`), the app shows **This concept
has not been reviewed yet** on every tab, and the Games list marks the card `review`. Editing stays
off until you open **Settings** on that game (the banner's **Review** link) and record the
documents as your reviewed version. Rejecting a proposal works before that.

Next: [plan the game](./plan).
