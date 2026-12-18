# SlopPipe content

Planning content for the games in this repo: the idea inbox, game concepts, design pages, mood
boards, goals and milestones (with gates and evidence), playtest feedback, proposals and agent
notes. SlopPipe (the web app in `sloppipe/`) edits these files, git is their history, and agents read and write them with `./gametime`.

The format is fixed in `docs/sloppipe/CONTENT.md`. Before working on a game, read
`./gametime context <slug>`. Check everything with `./gametime validate`.

Reference files (`content/**/files/**`) are in Git LFS. A worktree or clone without them has small
pointer files instead: `validate` reports them as "not fetched" and passes; run `git lfs pull` to
fetch them. Folders starting with `.` directly under `content/` are not content.
