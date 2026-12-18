# NES kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/nes/` (about 120 MB), only via
`platforms/nes/kit setup`. Pins live in `tools/kit.py` (`CC65`, `CORES`, `PY_PINS`); change them
there and here together. A second `setup` reuses each component when its stamp matches the pin.

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| cc65 (cc65, ca65, ld65 + `nes.lib` runtime) | V2.19 (2020-11-20, last tagged release; reports "V2.18") | https://github.com/cc65/cc65/archive/refs/tags/V2.19.tar.gz, built from source with the host gcc (`make bin`, `make lib TARGETS=nes`) | zlib | sha256 `157b8051aed7f534e5093471e734e7a95e509c577324099c3c81324ed9d0de77`, computed on first download (GitHub publishes no checksum for tag archives) | `cc65-2.19/` |
| FCEUmm libretro core | commit `fb919fb6fa881aaa6279b765d480220579e5c606` (2026-11-22) | https://github.com/libretro/libretro-fceumm, archive of that commit, built with `make -f Makefile.libretro` | GPL-2.0 (upstream `Copying`) | sha256 `2e4c1dd61f20d5686d1dc6f7484ff7bad1e8140c5b17254b59c846e908f689a2` (computed on first download) | `cores/fceumm_libretro.so` |
| Mesen libretro core | 0.9.9, commit `db07fcfce64cb09e95b4c61bff39d94c457eeddb` (2026-11-25) | https://github.com/libretro/Mesen (libretro's fork of Mesen 1), archive of that commit, built with `make -C Libretro` | GPL-3.0 (upstream `LICENSE`) | sha256 `3060a8dc05e27291a3c997a6f823c1969540e54eb7523489f5392a1b9f47a527` (computed on first download) | `cores/mesen_libretro.so` |
| Pillow | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned with uv | `venv/` |
| numpy | 2.5.5 | PyPI | BSD-3-Clause (+ bundled 0BSD/MIT/Zlib/CC0) | pinned with uv | `venv/` |

Python for the venv: CPython 3.14 via `uv venv --python 3.14` (the host's 3.14.4 here). The
libretro cores are loaded by the kit's own small ctypes frontend (`harness/replay.py`); no
RetroArch is needed.

## Why these
- **cc65 over NESFab and llvm-mos:** cc65 builds from source with the host gcc in 8 s and the NES
  runtime in under a second, ld65 gives a label file for the debug block and a map for the budget
  check, and its output is byte-reproducible. NESFab needs Boost (not on this host; no system
  packages), and llvm-mos is a large prebuilt SDK download. The newest cc65 tag is from 2020; master
  is active, but a tag is the stable pin. Moving to a newer commit is a one-line pin change (note
  that cc65 master renamed the runtime's `sp` zero-page symbol to `c_sp`; `src/crt0.s` imports `sp`).
- **FCEUmm + Mesen:** two independent emulator cores. FCEUmm is C and builds in ~15 s; Mesen
  (accuracy-focused, C++) builds in ~1.5 min. Both expose the 2 KiB CPU RAM through
  `retro_get_memory_data`, which is all the harness reads. Mesen2 has no libretro core; Nestopia
  was not needed.

## Host requirements
Linux x86_64, `make`, `gcc` and `g++` (setup only), `uv`, and network for the first `setup` only
(downloads use Python's urllib). No sudo, no system packages, no display, no daemons. A game
build takes ~2 s, `kit test` ~7 s, `kit selftest` ~20 s, `kit setup` from nothing ~1.5 min.

## Reinstall
```
rm -rf .cache/kits/nes          # all of it, or one of cc65-2.19/ venv/ cores/ (and the matching .stamp)
platforms/nes/kit setup         # downloads are re-verified against the pinned sha256
platforms/nes/kit doctor
```
