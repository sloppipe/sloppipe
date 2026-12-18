# Phaser kit: third-party versions

Everything below is installed by `./gametime setup --kit phaser` into the gitignored
`.cache/kits/phaser/` (shared by worktrees). Nothing is installed globally. Checked 2026-12-17.

| Tool | Version | Origin | License | Verification | Host needs |
|---|---|---|---|---|---|
| Node.js | 24.21.0 (LTS) | https://nodejs.org/dist/v24.21.0/ | MIT | Reuses an identical existing install (`~/.local/opt/node-v24.21.0-linux-<arch>` or the `node` on PATH, exact version match) by symlink; otherwise downloads the tarball and checks its sha256 against `SHASUMS256.txt` (TLS; the GPG signature on the sums file is not checked) | Linux x64/arm64 |
| npm | 11.19.0 | bundled with Node | Artistic-2.0 | with Node | |
| phaser | 4.3.0 | npm | MIT | npm lockfile integrity (sha512) | |
| vite | 8.4.4 | npm | MIT | lockfile | Node ^20.19 or >=22.12 |
| vitest | 5.1.2 | npm | MIT | lockfile | Node 22.12+/24 |
| typescript | 7.0.2 (native compiler) | npm | Apache-2.0 | lockfile | |
| @playwright/test | 1.66.0 | npm | Apache-2.0 | lockfile | |
| @types/node | 24.19.5 | npm | MIT | lockfile | |
| Chromium headless shell | 160.0.8195.19 (Playwright build 1259) | Playwright CDN via `playwright install chromium --only-shell` | BSD-3-Clause (Chromium) | Downloaded by the pinned Playwright, which pins the build; launch probe at setup | System libs Chromium needs (present on this host; `npx playwright install-deps --dry-run` lists them; needs root, so not automated) |
| Phaser agent skills | 4.3.0 | `skills/` in the phaser npm package | MIT | copied unchanged, see `skills/PROVENANCE.md` | |

The exact dependency tree is the starter's committed `starters/platformer/package-lock.json`.
Every other starter (rhythm, management, roguelite, deckbuilder, idle) locks the same dependency tree (its lockfile differs only in
the package name), so one npm cache serves them all.
The installable-app layer (`tools/pwa.ts`) adds no dependency: icons are drawn and PNG-encoded
with Node's `zlib`, and the service worker is plain generated JavaScript.
`setup` runs `npm ci` from it once to fill `.cache/kits/phaser/npm-cache`; game builds then run
`npm ci --offline` against that cache, so build and test never touch the network.

## Reinstall
```
rm -rf .cache/kits/phaser && ./gametime setup --kit phaser
```

## Upgrading
Bump the exact versions in `starters/platformer/package.json`, run `npm install` in a scratch copy
to regenerate the lockfile, copy the lockfile back, rerun `./gametime setup --kit phaser` and
`./gametime selftest --kit phaser`, then update this file and (for Phaser) re-vendor `skills/`.
Games made earlier keep their own lockfile and are not changed.
