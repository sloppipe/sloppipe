# Atari 2600 kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/atari2600/` (about 25 MB plus the
venv), only via `platforms/atari2600/kit setup`. Pins live in `tools/kit.py` (`BB`, `CORES`,
`PY_PINS`); change them there and here together. A second `setup` reuses each component when its
stamp matches the pin.

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| batari Basic (`preprocess`, `2600basic`, `postprocess`, `optimize`, `bbfilter`, kernels and includes) | 1.8 (2025-06-15; the newest release with native binaries: 1.9 ships WebAssembly only) | https://github.com/batari-Basic/batari-Basic/releases/download/v1.8/bB-1.8-linux-x64.tar.gz (upstream Linux x86_64 release binaries, dynamically linked against glibc only) | compiler GPL-2.0; included and generated 6502 assembly CC0; your own ROMs are yours (upstream `LICENSE.txt`) | sha256 `0e113cb0c9c95d99dc400a282ba515108908131956568d2e1328073de9c772d3` = the digest GitHub publishes for the release asset | `bB-1.8/` |
| DASM | 2.20.15-SNAPSHOT, as bundled in the bB 1.8 archive (`bB-1.8/dasm`) | https://github.com/dasm-assembler/dasm (source; the binary comes with bB) | GPL-2.0+ (`dasm.LICENSE.txt`) | covered by the bB archive checksum | `bB-1.8/dasm` |
| Stella libretro core | 7.0 (tag `7.0`, 2024-10-05, the newest Stella release) | https://github.com/stella-emu/stella/archive/refs/tags/7.0.tar.gz, built with `make -C src/os/libretro` (host g++) | GPL-2.0 | sha256 `cc8c650110e040e093dce2eecc0516309004f25794ef110d2c8959c301f292c2` (computed on first download; GitHub publishes no checksum for tag archives) | `cores/stella_libretro.so` |
| stella2014 libretro core | Stella 3.9.3 (libretro fork), commit `7d1361e407e63f29e52892655069e5fb4096e691` (2026-09-04) | https://github.com/libretro/stella2014-libretro, archive of that commit, built with `make` | GPL-2.0 | sha256 `c0f5e53f3c21e7760e434784634d44a02e57a30917da5279cfd3add4736afd82` (computed on first download) | `cores/stella2014_libretro.so` |
| Pillow | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned with uv | `venv/` |
| numpy | 2.5.5 | PyPI | BSD-3-Clause (+ bundled 0BSD/MIT/Zlib/CC0) | pinned with uv | `venv/` |

Python for the venv: CPython 3.14 via `uv venv --python 3.14`. The libretro cores are loaded by
the kit's own ctypes frontend (`harness/replay.py`); no RetroArch is needed.

## Why these
- **batari Basic over plain DASM assembly:** the brief preferred it, and it is a much shorter path
  from "make a 2600 game" to a working kernel (playfield, two multicoloured sprites, ball, score,
  lives bars, collisions) for the next agent. Plain DASM stays available (`bB-1.8/dasm`, `asm`
  blocks inside `game.bas`) for kernels bB does not offer.
- **Release binaries, not a source build:** bB's `preprocess` and `optimize` are flex scanners,
  and this host has no flex (no sudo for system packages). The C parts would build with gcc, but a
  mixed build gains nothing over the upstream binaries, which run here unmodified and are pinned by
  the published digest. Rebuilding from source is the route if a host lacks glibc x86_64.
- **Stella 7.0 + stella2014:** current Stella (the reference 2600 emulator) builds headless as a
  libretro core in ~1.5 min with the host g++; stella2014 (Stella 3.9.3) is a cheap second core
  (15 s build) with an independent TIA/frame implementation of a decade earlier. Both expose the
  128-byte RIOT RAM through `retro_get_memory_data`, map RetroPad B to fire and Select/Start to the
  console SELECT/RESET switches, and run without a display.

## Host requirements
Linux x86_64 with glibc, `make`, `timeout` (coreutils), `gcc`/`g++` (setup only), `uv`, and
network for the first `setup` only (Python's urllib). No sudo, no system packages, no display, no
daemons. A game build takes ~0.3 s, `kit test` ~15 s, `kit selftest` ~1 min, `kit setup` from
nothing ~1.5 min (mostly the Stella 7 compile).

## Reinstall
```
rm -rf .cache/kits/atari2600     # all of it, or one of bB-1.8/ venv/ cores/ (and the matching .stamp)
platforms/atari2600/kit setup    # downloads are re-verified against the pinned sha256
platforms/atari2600/kit doctor
```
