# TIC-80 kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/tic80/` (about 180 MB, mostly the
venv's cmake), only via `platforms/tic80/kit setup`. Pins live in `tools/kit.py` (`TIC80`,
`SUBMODULES`, `CMAKE_FLAGS`, `PY_PINS`) and `patches/`; change them there and here together. A
second `setup` reuses each component when its stamp matches the pins (the TIC-80 stamp hashes the
pins, the cmake flags and the patch files).

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| TIC-80 (libretro core `tic80_libretro.so`, `prj2cart`, `cart2prj`) | v1.4.1, commit `b3dbd597eecfe6742f64001c2fe5ba6c1afe55d9` (2026-10-27, latest release on 2026-12-17); reports "1.4.0" (the tag's `version.cmake` literals) | https://github.com/nesbox/TIC-80 archive of that commit; built with the host gcc 15 + cmake/ninja from the venv: Lua only, static, no SDL/sokol, no editors; tools compiled against the same `libtic80core.a`; plus `patches/0001-sound-envelope-phase-after-noise.patch` | MIT (upstream `LICENSE`; `THIRD_PARTY_LICENSES.md` for vendored code) | sha256 `d5d95c1e591602ce9574d363fadaab60cc5433e368c07a1745a288040c21e569` (computed on first download; GitHub publishes no checksum for commit archives) | `bin/` |
| Lua (TIC-80 submodule) | commit `75ea9ccbea7c4886f30da147fb67b693b2624c26` (Lua 5.3.6, per `lua.h`) | https://github.com/lua/lua | MIT | sha256 `9f2f625653b8a6ce9e4489385370256831e71fe2fc15801d9b738aadde45e98d` | compiled into `bin/` |
| blip-buf | `330226d9b55ecbeea644e17b5e0f096a165ca07e` | https://github.com/nesbox/blip-buf | LGPL-2.1 | sha256 `e86870ecb4b7c3feac6afbf5ddd0aff809e14b2d16d9bde251b712fd4ecd6d99` | compiled in |
| zlib | `51b7f2abdade71cd9bb0e7a373ef2610ec6f9daf` | https://github.com/madler/zlib | Zlib | sha256 `d9e270d46252734aa49770fbc544125391617956266f220bd63216c834f3a522` | compiled in |
| zip | `296ff2421b6bdb82575dd943fb8b5d7d5d443903` | https://github.com/kuba--/zip | MIT | sha256 `62d9fde7c175654d9d10f76460aae441b355b37cbec2263ef63dc9d149449269` | compiled in |
| giflib | `1aa11b06d0025eda77b56aec8254130654d4397b` | https://github.com/nesbox/giflib | MIT | sha256 `0061d8b362e1edce6d47c2cf6df218c3d7d4494bacae98d2f0552b8bb1ebc319` | compiled in |
| libpng | `ed217e3e601d8e462f7fd1e04bed43ac42212429` | https://github.com/glennrp/libpng | libpng-2.0 | sha256 `3179215477e554acc3630b8a508488ade049a359c75253e377e136add1252c9d` | compiled in |
| argparse, jsmn, naett | `0d5f5d07…`, `25647e69…`, `5f695cfa…` (full ids in `tools/kit.py`) | cofyc/argparse, zserge/jsmn, erkkah/naett | MIT | sha256 pinned in `tools/kit.py` | configure only (naett is disabled: no libcurl, so no network features) |
| cmake | 4.5.1 | PyPI wheel | BSD-3-Clause | pinned with uv | `venv/` (setup only) |
| ninja | 1.13.2 | PyPI wheel | Apache-2.0 | pinned with uv | `venv/` (setup only) |
| Pillow | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned with uv | `venv/` |
| numpy | 2.5.5 | PyPI | BSD-3-Clause | pinned with uv | `venv/` |

Submodule commits are the gitlinks recorded in the v1.4.1 tree (`vendor/`); only the ones a
Lua-only static build configures are fetched. Python for the venv: CPython 3.14 via `uv`. The
libretro core is loaded by the kit's own ctypes frontend (`harness/replay.py`); no RetroArch.

## Kit patch
`patches/0001-sound-envelope-phase-after-noise.patch` (one line plus a comment in
`src/core/sound.c`): `runEnvelope()` wraps `data->phase` into 0..31 before reading the waveform.
Without it the first sample after a noise-or-silent stretch reads past the 16-byte waveform (out of
bounds), so the audio is not reproducible run to run. Found by this kit's determinism gate. Not
yet reported upstream.

## Why these
- **TIC-80 over PICO-8 and others:** TIC-80 is MIT, open source, buildable here with no display,
  and ships an official libretro core in its own tree (`BUILD_LIBRETRO`), which exposes the full
  96 KiB RAM through `retro_get_memory_data`. PICO-8 is proprietary (paid), so it is out.
- **libretro core over the desktop binary for tests:** the desktop build needs sokol plus X11/GL
  headers (none on this host, no system packages allowed), and `--cli` still links the studio.
  The core runs a cart frame by frame with a fixed clock and no window.
- **Archives over git clones:** this host's agent sandbox refuses git outside the worktree; commit
  archives with sha256 pins are reproducible anyway.

## Host requirements
Linux x86_64, `gcc`/`g++` and `patch` (setup only), `uv`, and network for the first `setup` only
(downloads use Python's urllib). No sudo, no system packages, no display, no daemons. A game
build takes < 0.5 s, `kit test` ~5 s, `kit selftest` ~16 s, `kit setup` from nothing ~1.5 min.

## Reinstall
```
rm -rf .cache/kits/tic80          # all of it, or one of venv/ bin/ (and the matching .stamp)
platforms/tic80/kit setup         # downloads are re-verified against the pinned sha256
platforms/tic80/kit doctor
```
