# Plan a game

You will end up with design pages, a mood board of references and agent notes for one game, and
know how to lock a page and find anything with search.

Open a game from **Games**. The tabs along the top are **Overview**, **Pages**, **Mood board**,
**Goals**, **Feedback**, **Proposals**, **Notes** and **Settings** (on a phone, swipe the tab row).

## Design pages

Each page is one markdown file in `content/games/<slug>/pages/`. A concept starts with **Pitch**.

1. Open **Pages**. Under **Add page** are chips for the standard design pages you do not have yet:
   Pillars, Mechanics, Story and characters, Levels, Art direction, Audio direction. Tap one to add
   it from its template.
2. **Add page** offers every template, including the production ones (tech, scope, risks, UX,
   playtest plan, release, devlog, postmortem) and a free page with your own id.
3. Open a page. **Read** shows it, **Edit** opens the editor, **History** lists its commits.
4. In **Edit**, change the title, tags, order and body. The toolbar adds headings, bold, links,
   lists and checkboxes; **Write**, **View** and **Both** switch between source and preview.
5. Tap **Save**. **Discard** throws your edits away.

![Editing the Pitch page on a phone: title, tags, order, the markdown editor and Save at the bottom](./images/page-edit.webp){.phone}

Templates start with short comments that say what belongs in each section; replace them with your
text. The Overview's **Design** block shows which of the seven design pages exist.

If someone (an agent, or you in another tab) changed the page while you were editing, saving does
not overwrite it silently: you choose to keep your text next to theirs and merge, or to overwrite.

From the terminal: `./gametime page <slug> mechanics` adds a page from a template, and
`./gametime write <slug> <page> --summary "why" --file new.md` replaces one (see
[Agent modes](./agent-modes) for what that does in guided and strict games).

## Mood board

References for look, sound and feel. They are never copied into a game: every item records where it
is from and what to take from it.

1. Open **Mood board** and tap **Add**.
2. Choose **File** (drop or pick images, clips, PDFs or 3D models) or **Link** (a web address).
3. Fill in **Source** (who made it, where from) and **Take** (what to take from it), and optionally a
   title, a note and tags. **Another link** adds several at once.
4. Tap **Add to board**.

![The Add to the board dialog on a computer, Link mode: link, title, source, take, note and tags](./images/moodboard-add.webp)

![A mood board with a link card and an uploaded sketch, each marked REF ONLY](./images/moodboard.webp)

Every card is marked **REF ONLY**. Open a card to view it full size, step through the board, edit
its fields or move it earlier or later.

## Notes

**Notes** lists what agents wrote about the game, newest first: what they tried, why, open questions.
It is read-only in the app. Agents add them with `./gametime note <slug> "..."` in every mode, even
when they may not change anything else. Read them before you answer an agent's questions.

## Lock a page

A locked page is read-only for agents in every agent mode; you can still edit it.

1. Open the game's **Settings**.
2. Under **Locks**, tap the lock button on a row, or tick several rows (shift-click selects a range)
   and tap **Lock**. **Unlock** reverses it.
3. Tap **Save**.

Locks cover pages, **Goals and milestones** and the **Mood board**. An agent that edits a locked page
anyway fails `./gametime plancheck`, which names the page, and `./gametime release` refuses to ship
until that is fixed.

## Search

Tap the magnifier at the top (or press `/` on a keyboard). Search covers ideas, games, pages, notes,
proposals, goals and mood boards; the chips filter by kind.

![Search on a phone for "stones": results from a mood board, goals, a page and an idea, each with the matching text highlighted](./images/search.webp){.phone}

Search reads an index of the files. If results look out of date, use **Rebuild index** under
Settings.

Next: [goals, milestones and gates](./goals-gates).
