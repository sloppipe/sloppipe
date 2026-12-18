# SNES kit: third-party versions

Everything below is installed by `./gametime setup --kit snes` into the gitignored
`.cache/kits/snes/`. Nothing here is committed. A second `setup` run reuses validated installs
(PVSnesLib `.verified` holding the zip's sha256, core stamps, venv versions).

| Tool | Version | Origin | Licence | Verification | Host requirements |
|---|---|---|---|---|---|
| PVSnesLib | 4.8.0, prebuilt x86_64 Linux release `pvsneslib_480_64b_linux_release.zip` (~15 MB, ~80 MB extracted). Includes 816-tcc 0.9.25 (C compiler), WLA-DX v10.7 (`wla-65816`, `wla-spc700`, `wlalink`), 816-opt, constify, gfx4snes 2.2.0, snesbrr, smconv, `snes_rules`, the library (LoROM/HiROM × SlowROM/FastROM) and SNESMOD | https://github.com/alekmaul/pvsneslib/releases/tag/4.8.0 | zlib-style (`pvsneslib/pvsneslib_license.txt`); bundled tools carry their own licences (tcc LGPL, WLA-DX GPL-2.0) | sha256 `2ff760177c05fb1cf9f7eb33f5d430ffbac5bccaa90996d70f322f08405cee49` (equals the GitHub release asset digest), checked before extraction; the zip is extracted by `kit` with path-traversal and symlink checks | x86_64 Linux, glibc; host `make` |
| bsnes libretro core | libretro/bsnes commit `63ee22f7af8f5d1ada295c2c98fd7bf261fa62a7` (master, 2026-09-04; bsnes v115 lineage), `target=libretro build=performance`, plus the kit's `harness/bsnes-wram-export.patch` | https://github.com/libretro/bsnes, tarball `archive/<commit>.tar.gz` | GPL-3.0 | sha256 `63ceded7a53e8bc5d9088f503330a79c5740b83525ffebabd6c3e2ec174b7c8b` (in `harness/build_bsnes.sh`); stamp `.built-<sha>-patch-<patch sha256[:16]>` | host gcc/g++ (C++17), make; ~2 min on 12 cores |
| Snes9x libretro core | snes9xgit/snes9x commit `e466fef5b122825090097eb78370638d554fd492` (master, 2026-12-13; reports "Snes9x 1.63") | https://github.com/snes9xgit/snes9x, tarball `archive/<commit>.tar.gz` | Snes9x licence: free for non-commercial use only (`LICENSE`). Used here only as a local test tool, never shipped with a game | sha256 `1f88313e7c79b983ec8e59588e8b852dea3997dad54de70f9a283ac55d4d3542` (in `harness/build_snes9x.sh`); stamp `.built-<sha>` | host gcc/g++, make; ~1 min |
| Pillow | 13.0.0 (PyPI wheel) | https://pypi.org/project/pillow/ | MIT-CMU (HPND) | pinned in `kit` (`VENV_PINS`), installed by uv into `.cache/kits/snes/venv` | uv (or python3 venv) |
| `libretro.h` | from the pinned Snes9x tree (`libretro/libretro.h`) | (same tarball) | MIT | compiled into `harness/host` | gcc |

## The bsnes patch
`harness/bsnes-wram-export.patch` (2 files, 9 changed lines) makes the libretro core return the 128 KiB of
work RAM for `retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM)`; the libretro/bsnes port returns
NULL there, and the harness finds the game's debug block in work RAM. The patch only exposes
memory to the frontend; emulation is unchanged. Its hash is part of the build stamp, so editing it
forces a rebuild.

## BIOS / firmware
The SNES has no BIOS. Coprocessor firmware (DSP-n, ST010, Cx4) is not used by the starter and is
never downloaded; the harness gives the cores an empty system dir (`.cache/kits/snes/harness/sys`).

## Reinstall
```
rm -rf .cache/kits/snes
./gametime setup --kit snes       # re-downloads PVSnesLib + core sources (checksummed), rebuilds both cores
```
Upgrading: change `PVSNESLIB_VER` in `build.sh` and `PVSNESLIB_ZIP`/`PVSNESLIB_URL`/`PVSNESLIB_SHA256`
in `kit`, or `PIN`/`SHA` in `harness/build_bsnes.sh` / `harness/build_snes9x.sh`; then `setup` and
`selftest`. Existing games keep building with whatever the kit pins at the time; their `game.json`
records the starter revision they came from.

## Considered, not used
- PVSnesLib from source: the release ships Linux binaries built by upstream CI; the kit verifies the
  zip by sha256 instead. Building 816-tcc/WLA-DX from source would add a toolchain build with no
  difference in output for this kit's purposes.
- bsnes upstream (bsnes-emu/bsnes) has no libretro target in its own tree; the libretro fork is the
  maintained port.
- Mesen2 (accurate, has a test runner) needs .NET; bsnes is accurate enough here and builds with
  the host compiler.
