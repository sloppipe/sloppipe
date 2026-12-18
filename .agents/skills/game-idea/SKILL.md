---
name: game-idea
description: 'Capture a game idea into the SlopPipe inbox and stop. Use on "new idea: ...", "idea: ...", "jot this down", "save this for later", "remember this for a game", "what if there was a game where ...", or a link, image or file the owner wants kept for a future game. Does not start a concept or a build unless asked.'
argument-hint: "<the idea, in the owner's words>"
---
# Capture an idea

Ideas are always allowed, in every agent mode. Keep it to one command and one line back.

1. Text: the owner's words, verbatim. Title: their first phrase (80 characters at most) unless they
   gave one. Links become `--link`, attached images or files `--file <path>`, obvious genre or
   platform words `--tag`.
2. Write it where the owner sees it, the main checkout:
   `./gametime --main idea "<text>" --title "<title>" [--link URL]... [--file PATH]... [--tag T]... --author agent:<your-name>`
   (`--main` is a no-op when you already are in the main checkout.)
3. Commit only if your session works in the main checkout: `git add -- <the paths the command printed>`
   then `git commit -m "docs(inbox): add idea <id> (agent:<name>)"`. Otherwise leave it: the SlopPipe
   commit service records and pushes content changes on its own within minutes.
4. Reply in one line: `idea <id>: <title>`. Offer to develop it only if they asked for more.

Never: create a concept, edit other content, pick a platform or start building from this skill.
If they ask for more ("and flesh it out", "make it"), continue with `game-plan` or `game-make`.
