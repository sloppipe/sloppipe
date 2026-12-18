# Capture an idea

You will end up with an idea in the Inbox: a short text with an optional title, links, tags and
photos or files, saved as one markdown file in `content/inbox/`.

## From the phone

1. Open the app and tap **Inbox** in the bottom bar.
2. Type the idea in the **Capture an idea** box. As soon as you type, fields for a title, links
   (one per line) and tags appear.
3. To add a picture, tap the camera icon (takes a photo or video) or the upload icon (picks files:
   images, audio, video, PDF, text, 3D models; up to 50 MiB each). A thumbnail with the size shows
   under the fields.
4. Tap **Save**. On a keyboard, Ctrl+Enter saves too.

![The Inbox on a phone: an idea typed with a title and an attached sketch, two earlier ideas below](./images/inbox-capture.webp){.phone}

The idea shows at the top of the list with the status `NEW`. The list has a search box, the tabs
**Active**, **Archived** and **All**, and one chip per tag to filter by.

## Look after ideas

Tap an idea to open it. At the top:

| Button | What it does |
|---|---|
| **New** / **Kept** | Mark whether you have looked at it. |
| **Archive** | Moves it out of the Active list. |
| **Promote to concept** | Makes it a game concept with a pitch page ([next walkthrough](./idea-to-game)). |
| **Make it a game** | The same, and records which kit and recipe you want built. |
| **Delete** | Removes the idea and its files. |

Below that you can edit the title, text (Write, View or Both), tags and links, and add or remove
files with **Camera** and **Files**. Press **Save** after editing. On the list, tick the boxes on the
left to **Archive**, **Tag** or delete several at once (an idea already promoted to a concept cannot be
deleted). Archived ideas come back with **Restore**.

## From the terminal

```sh
./gametime idea "A night market deckbuilder where each stall is a card" \
  --title "Night market cards" --tag deckbuilder \
  --link https://example.org/reference --file sketch.png
```

It prints the idea id and path, for example
`content/inbox/20261218-night-market-cards.md`. `-` instead of the text reads it from standard
input. Run it in the checkout the app serves, and the idea shows in the Inbox right away; the commit
service commits it within minutes.

## From your agent

Say "new idea: ..." or "jot this down: ...", with a link or an image if you have one. The agent
captures your words as they are, in one command, replies with the idea id and stops. It does not
start a concept or pick a platform unless you ask for more.

Agents may add ideas in every agent mode.

Next: [turn an idea into a game](./idea-to-game).
