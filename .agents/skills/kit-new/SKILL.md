---
name: kit-new
description: 'Build a new platform kit to the kit contract: pinned toolchain, headless harness with scripted input and captures, release gate, a first starter and a selftest. Use on "add an N64 kit", "can we target Dreamcast", "support Android", "make a kit for <console or engine>", "I want to make games for <platform>".'
argument-hint: "<platform>"
---
# New kit

1. Read `docs/BACKLOG.md` (earlier findings and blockers for this platform), `docs/KIT-CONTRACT.md`
   and two existing kits close to the target.
2. Ask the owner once, up front (the `kit-core:kickoff` skill when installed): targets, the first
   recipe, the headless runtime, disk budget, and any licence, BIOS, account or hardware need. Those
   are never accepted, bought or downloaded on the owner's behalf: a kit that needs one is blocked,
   and the blocker goes into BACKLOG with the exact impediment.
3. Build with one `kit-builder` agent in a worktree. Contract checklist:
   - `kit.json` committed early; the `kit` entry point answers every capability it lists;
   - `doctor --json` in the contract's shape, exit 4 when tools are missing;
   - idempotent setup into `.cache/kits/<kit>/`, every download pinned and checksummed, `VERSIONS.md`;
   - a starter that is an original, small, fun game with `docs/brief.md`;
   - test = boot the real artifact, drive it with scripted input, assert through read-only state,
     capture frames, write `result.json`; plus a negative test that must fail;
   - a release gate, and a selftest that writes `status.json` with real counts.
4. Gate: the selftest green twice in a row, the CLI tests, and the protected check of any kit you
   touched that backs a protected game.
5. Docs: platforms table in `AGENTS.md`, `docs/CHOOSING.md`, `docs/CAPABILITIES.md`,
   `docs/BACKLOG.md`, `recipes/README.md`, `examples/README.md`.

Report the contract checklist with evidence per line, selftest counts, blockers, what is unverified.
