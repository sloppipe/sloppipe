# SMS / Game Gear kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/sms/` (about 145 MB), only via
`platforms/sms/kit setup`. Pins live in `tools/kit.py` (`GBDK`, `CORES`, `PY_PINS`); change them
there and here together. A second `setup` reuses each component when its stamp matches the pin
(for the cores the stamp is the archive sha256 plus the make arguments).

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| GBDK-2020 (lcc, SDCC 4.6.2 #16705 z80 port, `sms.lib`/`gg.lib`, makebin) | 4.6.0 (2026-11-22) | https://github.com/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-linux64.tar.gz | per-tool licences in `gbdk/licenses/`; libraries GPL-2.0 with linking exception; SDCC its own | sha256 `c033dac026b99c080f07c2a659eb25976f65ca114cb15d1570bbb23c99c27e35` = the digest GitHub publishes for the release asset | `gbdk-4.6.0/gbdk/` |
| Genesis Plus GX libretro core | commit `51348f65738b0c75f4b8b4488fbc67645e3769af` (2026-11-25; the genesis kit's pin) | https://github.com/libretro/Genesis-Plus-GX, archive of that commit, built with `make -f Makefile.libretro HAVE_CHD=0` | non-commercial licence (upstream `LICENSE.txt`); built locally, never redistributed | sha256 `b7714f7956e36403f4c064af7c78b903c975e6fb5f2e373c14389b92c2f49848` (computed on first download) | `cores/genesis_plus_gx_libretro.so` |
| Gearsystem libretro core | 3.9.27, commit `7babc530c30b5bfd06f300a899e44074f8cadcbc` (2026-11-29) | https://github.com/drhelius/Gearsystem, archive of that commit, built with `make -C platforms/libretro GIT_VERSION=3.9.27` | GPL-3.0 (upstream `LICENSE`) | sha256 `3108376e37db3dafaaf30f6eb2e30823bf451bff969a6a41c348768abd25ba16` (computed on first download) | `cores/gearsystem_libretro.so` |
| Pillow | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned with uv | `venv/` |
| numpy | 2.5.5 | PyPI | BSD-3-Clause (+ bundled 0BSD/MIT/Zlib/CC0) | pinned with uv | `venv/` |

Python for the venv: CPython 3.14 via `uv venv --python 3.14`. The libretro cores are loaded by the
kit's own small ctypes frontend (`harness/replay.py`); no RetroArch is needed.

## GBDK tarball: reuse or download
GBDK-2020 4.6.0 is the same pinned release the gameboy kit uses. `setup` looks for the gameboy
kit's downloaded tarball (`.cache/kits/gameboy/dl/gbdk-linux64.tar.gz`); if it is there **and its
sha256 matches the pin**, it is copied into this kit's `dl/` with no download. Otherwise the
tarball is downloaded from GitHub and verified against the same pin. Either way the sms kit
extracts its own copy into `.cache/kits/sms/gbdk-4.6.0/` and never reads or writes the gameboy
kit's install, so the two kits can be set up, upgraded or deleted independently.

## Why these
- **GBDK-2020 over devkitSMS:** GBDK's `-mz80:sms` and `-mz80:gg` ports build both ROMs from one
  C tree with one pinned prebuilt toolchain (no SDCC build), makebin writes the `TMR SEGA` header
  and checksum, and the linker's `.noi` symbol file gives the harness the debug block's address.
  devkitSMS (SMSlib + ihx2sms) is the fallback if GBDK's SMS port ever falls short (no need found).
- **Genesis Plus GX + Gearsystem:** two independent emulators that both run SMS and GG, both build
  from source with the host compilers in under two minutes, both pick the system from the file
  extension, and both expose the 8 KiB work RAM at 0xC000 through `retro_get_memory_data`.
  GPGX is the genesis kit's pinned commit; Gearsystem is an accuracy-focused SMS/GG/SG-1000
  emulator by a different author, so a timing assumption that only one of them honours shows up.

## Host requirements
Linux x86_64, `make`, `gcc` and `g++` (setup only), `uv`, and network for the first `setup` only
(downloads use Python's urllib). No sudo, no system packages, no display, no daemons. A game
build (both targets) takes a few seconds, `kit test --target all` about a minute on a busy host,
`kit setup` from nothing a few minutes (mostly the two core builds).

## Reinstall
```
rm -rf .cache/kits/sms          # all of it, or one of gbdk-4.6.0/ venv/ cores/ (and the matching .stamp)
platforms/sms/kit setup         # downloads are re-verified against the pinned sha256
platforms/sms/kit doctor
```
