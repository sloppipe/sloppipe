---
name: kit-work
description: 'Extend or maintain an existing platform kit: add a recipe or starter, bump a pinned tool, rerun selftests, refresh capability rows. Use on "add a racing starter to godot", "give phaser a puzzle recipe", "bump Godot", "update the SGDK pin", "selftest the kits", "is the gameboy kit still green", "update CAPABILITIES".'
argument-hint: "<kit> <recipe | bump | selftest>"
---
# Kit work

Read `docs/KIT-CONTRACT.md`, `platforms/<kit>/README.md` and `VERSIONS.md`, one existing starter,
and `recipes/README.md`. Work in a worktree on `work/kit-<kit>-<topic>`.

- New recipe: `recipes/<id>.md` (platform-neutral; reuse an existing id when the genre exists),
  `platforms/<kit>/starters/<id>/` with `docs/brief.md`, the recipe added to `kit.json`, and the
  selftest extended (new game from the starter, builds, tests pass, an edit is proven to change the
  result, broken content fails). The starter is an original small game that is fun for a few
  minutes and easy to reshape: data-driven content, a README section on what to change first.
- Version bump: change the pin, checksum and licence line in `VERSIONS.md`, check the live release
  page rather than memory, then `./gametime setup --kit K` twice (the second run must reuse).
- Gate: `./gametime selftest --kit K` (this kit only; check free memory first; long ones in the
  background) and `python3 -m unittest discover -s tests/cli` when the CLI or a `kit.json` changed.
  A kit that backs a protected game also needs the protected check (`AGENTS.md`, "Checkouts").
  The branch comes back with `./gametime --main land work/kit-<kit>-<topic>`.
- Docs: the kit README, `docs/CAPABILITIES.md` row, `docs/CHOOSING.md` tables, the platforms table
  in `AGENTS.md`, `recipes/README.md`, `examples/README.md`.

Report: selftest counts per starter, files changed, capability rows changed, what stays unverified
(real hardware, other operating systems).
Never: install outside `.cache/kits/<kit>/`; accept a licence, create an account or fetch a BIOS;
change a protected game; improve one game where the kit should improve for all.
