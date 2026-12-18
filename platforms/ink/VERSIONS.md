# ink kit: third-party versions

Everything below is installed by `./gametime setup --kit ink` into the gitignored
`.cache/kits/ink/` (shared by worktrees). Nothing is installed globally. Versions checked
against the npm registry on 2026-12-17.

| Tool | Version | Origin | License | Verification | Host needs |
|---|---|---|---|---|---|
| Node.js | 24.21.0 (LTS) | https://nodejs.org/dist/v24.21.0/ | MIT | Reuses an identical existing install (the phaser kit's, `~/.local/opt/node-v24.21.0-linux-<arch>`, or `node` on PATH; exact version match) by symlink; otherwise downloads the tarball and checks its sha256 against `SHASUMS256.txt` | Linux x64/arm64 |
| inkjs | 2.4.0 (npm `latest`, published 2026-02-17) | https://www.npmjs.com/package/inkjs, source https://github.com/y-lohse/inkjs | MIT (`LICENSE.md` in the package; shipped in every `dist/LICENSES.txt`) | `tools/package-lock.json` integrity `sha512-EoPCYESIbMtfI8SqEDZCJwn+A5is0QozMLw250iic1ReJCgZpRKIezWj0VqgRUzAx0f3MmEbsUjY/ILe2815JQ==`, checked by `npm ci` | none |
| playwright-core | 1.66.0 | https://www.npmjs.com/package/playwright-core | Apache-2.0 | lockfile integrity `sha512-VjAtmvoI0E5oNYeas7l4sVNybr2Q0fW67YLQGdXQgYvG4YV2DivtSDRaKnVuJuRYhqE6lBs/Mbq7B0FELupSjA==` | Node >= 20 |
| Chromium headless shell | 160.0.8195.19 (Playwright build 1259) + ffmpeg build 1013 | Playwright CDN, pinned by playwright-core 1.66.0's `browsers.json` | BSD-3-Clause (Chromium) | Hard-linked from `.cache/kits/phaser/ms-playwright/` when that exact build is installed and complete (same bytes, no download); otherwise `playwright install chromium --only-shell` fetches the pinned build. Launch probe at setup. | System libraries Chromium needs (present on this host) |

What ships in a game's `dist/`: `ink.js` is inkjs 2.4.0's `dist/ink.js` (runtime only, about
125 KB) with its trailing `//# sourceMappingURL` comment removed so nothing asks for a missing
map; `story.js` is the compiled story (ink JSON format version 21) plus metadata.

Why these: inkjs is the maintained JavaScript port of inkle's ink, with the compiler included,
so compiling, testing and playing all use one runtime and nothing needs .NET or Inky. Playwright
1.66.0 rather than the 1.66.1 published the same day: 1.66.0 uses the Chromium build the phaser
and playcanvas kits already verified on this host, so no browser download is needed.

The pinned tree is `tools/package.json` + `tools/package-lock.json` (two packages, no
dependencies, `npm ci --ignore-scripts`).

## Reinstall
```
rm -rf .cache/kits/ink && ./gametime setup --kit ink
```

## Upgrading
Bump the exact versions in `tools/package.json`, run `npm install --save-exact` in a scratch
copy to regenerate the lockfile, copy `package-lock.json` back, then
`rm -rf .cache/kits/ink/prime && ./gametime setup --kit ink && ./gametime selftest --kit ink`,
and update this file. Existing games rebuild against the new runtime on their next build;
rerun their `./gametime test`.
