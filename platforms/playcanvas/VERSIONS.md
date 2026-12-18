# PlayCanvas kit: third-party versions

Everything below is installed by `./gametime setup --kit playcanvas` into the gitignored
`.cache/kits/playcanvas/` (shared by worktrees). Nothing is installed globally. Checked 2026-12-17.

| Tool | Version | Origin | License | Verification | Host needs |
|---|---|---|---|---|---|
| PlayCanvas Engine | 2.25.0 (npm `latest`, published 2026-12-17) | https://www.npmjs.com/package/playcanvas, source https://github.com/playcanvas/engine | MIT | npm lockfile integrity (sha512) | WebGL2 in the browser that plays it |
| Node.js | 24.21.0 (LTS) | https://nodejs.org/dist/v24.21.0/ | MIT | Reuses an identical existing install (`~/.local/opt/node-v24.21.0-linux-<arch>` or the `node` on PATH, exact version match) by symlink; otherwise downloads the tarball and checks its sha256 against `SHASUMS256.txt` | Linux x64/arm64 |
| npm | 11.19.0 | bundled with Node | Artistic-2.0 | with Node | |
| vite | 8.4.4 | npm | MIT | lockfile | |
| vitest | 5.1.2 | npm | MIT | lockfile | |
| typescript | 7.0.2 (native compiler) | npm | Apache-2.0 | lockfile | |
| @playwright/test | 1.66.0 | npm | Apache-2.0 | lockfile | |
| @types/node | 24.19.5 | npm | MIT | lockfile | |
| @types/webxr | 0.5.24 | npm (dependency of playcanvas) | MIT | lockfile | |
| Chromium headless shell | 160.0.8195.19 (Playwright build 1259) + ffmpeg build 1013 | Playwright CDN | BSD-3-Clause (Chromium) | Pinned by Playwright 1.66.0. `setup` first hard-links the identical build from `.cache/kits/phaser/ms-playwright` when present (same bytes, no download; the links survive removing the phaser cache), then runs `playwright install chromium --only-shell`, which downloads only what is missing. Launch probe must get a WebGL2 context. | System libraries Chromium needs (present here; `npx playwright install-deps --dry-run` lists them; root, not automated) |

The WebGL2 renderer in headless Chromium on this host is SwiftShader (software, via ANGLE/Vulkan).

The exact dependency tree is the starter's committed `starters/collectathon-3d/package-lock.json`.
`setup` runs `npm ci` from it once to fill `.cache/kits/playcanvas/npm-cache`; game builds then run
`npm ci --offline` against that cache, so build and test never touch the network.

Generated 3D props (`art/*.ts` -> `public/generated/*.glb`) come from the starter's own
standard-library glTF writer (`tools/gltf.ts`); no Blender or other modeling tool is required.

## Reinstall
```
rm -rf .cache/kits/playcanvas && ./gametime setup --kit playcanvas
```

## Upgrading
Bump the exact versions in `starters/collectathon-3d/package.json`, run `npm install` in a scratch
copy to regenerate the lockfile, copy the lockfile back, rerun `./gametime setup --kit playcanvas`
and `./gametime selftest --kit playcanvas`, then update this file. Games made earlier keep their own
lockfile and are not changed. A newer Playwright pins a newer Chromium build: setup then downloads
it unless the phaser kit already has that build.
