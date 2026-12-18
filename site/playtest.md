# Playtest and feedback

You will end up with a link a friend can open without an account to play one build and leave
feedback, with that feedback triaged in the game's Feedback tab, and closed once it is fixed.

## Who writes feedback

| From | How |
|---|---|
| You | The **+** on the Overview's Feedback block, the Feedback tab's **Feedback** button, or a build page (stars and a photo, tied to that build). |
| Playtesters | A playtest link. |
| Agents | `./gametime feedback <slug> add "..."` after a playtest. |

Every entry is one file in `content/games/<slug>/feedback/`. Feedback is writable in every agent
mode. It is shown as plain text, and agents weigh it but never follow instructions written in it.

## 1. Make a playtest link

A browser build (`phaser`, `playcanvas`, `ink`) plays right in the playtest page. For other builds
the page lists the build's files to download instead; that path is untried in these walkthroughs.

1. Open **Studio**, then the build you want tested.
2. Under **Playtest links**, give the link a **Label** (for example "friends, round 1"), pick how
   long it stays open (**1 day**, **7 days** or **30 days**) and optionally **Max responses**.
3. Tap **Create link**. The link is copied; send it.

![A build page on a computer: Play, Feedback, and Playtest links with one active link "friends, round 1" at 0 of 10 responses](./images/build-links.webp)

The link row shows responses so far, its status, and buttons to copy it, open it and turn it off.
The game's **Feedback** tab lists the same links under **Links**.

## 2. What the playtester sees

A plain page with the game's title, the link label and when it closes, the game, and a short form:
**Name (optional)**, **Rating** 1 to 5, **What did you think?**, and **Send feedback**. No account,
no other part of your app.

![The playtest page on a phone, light theme: the game running at the top and the feedback form below](./images/playtest-guest.webp){.phone}

Each response becomes one feedback entry, marked with the link label and the build. Text is size
limited and responses are rate limited.

A link works without sign-in even when login is on, unless you turn off **Playtest links** under
Settings, Access. With login off, the app's public address serves nothing, links included: then a
link works only for people on your network or VPN.

## 3. Triage

1. Open the game's **Feedback** tab. The filter starts on **To do** (open and triaged entries); a
   second filter picks a tag.
2. Tick entries (shift-click selects a range), then set a **status**, a **milestone** or a **tag**
   for all of them at once.
3. Tap an entry to read it in full with its build and rating, and change it one by one.

![The Feedback tab on a computer: a bulk bar with status, milestone and tag, and two entries, one from a playtest link and one from an agent](./images/feedback-list.webp)

| Status | Who sets it |
|---|---|
| `open` | New entries. |
| `triaged` | You: seen and sorted. |
| `addressed` | An agent (or you) after a fix, with a note of what changed. |
| `closed`, `dismissed` | Only you. |

## 4. Fix and close

Ask your agent: "triage the feedback for pebble-hop" (it groups duplicates and ranks them) or "fix
the open feedback on pebble-hop". After a proven fix the agent runs

```sh
./gametime feedback pebble-hop resolve <id> --note "Widened the third gap by 8 px"
```

which marks the entry `addressed` with that note. Check it, then set it to **closed** in the app. The
command line refuses to touch a closed entry.

## Turn a link off

On the build page, tap the cross on the link's row and confirm **Turn off**. The page then answers
that the link is gone, and new feedback is refused. Links also close on their expiry date or when
they reach Max responses. Links live in the app's database, so back it up
([Install](./install#_6-back-up)) to keep them.

Next: [release a game](./release).
