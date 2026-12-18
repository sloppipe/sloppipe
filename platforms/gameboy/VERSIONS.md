# Game Boy kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/gameboy/` (about 450 MB), only via
`platforms/gameboy/kit setup`. Pins live in `tools/kit.py` (`GBDK`, `MGBA`, `PY_PINS`); change
them there and here together. A second `setup` reuses each component when its stamp matches the pin.

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| GBDK-2020 (lcc, SDCC 4.6.2 #16705, png2asset, makebin) | 4.6.0 (2026-11-22) | https://github.com/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-linux64.tar.gz | per-tool licences in `gbdk/licenses/` (lcc, makebin, png2asset, ...); libraries GPL-2.0 with linking exception (`LICENSE_GPLV2_LE`); SDCC its own | sha256 `c033dac026b99c080f07c2a659eb25976f65ca114cb15d1570bbb23c99c27e35` = the digest GitHub publishes for the release asset | `gbdk-4.6.0/gbdk/` |
| PyBoy | 2.9.0 | PyPI `pyboy` | LGPL-3.0-only | pinned with uv; wheels from PyPI | `venv/` |
| Pillow | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned | `venv/` |
| numpy | 2.5.5 | PyPI (PyBoy dependency) | BSD-3-Clause (+ bundled 0BSD/MIT/Zlib/CC0) | pinned | `venv/` |
| pysdl2 / pysdl2-dll | 0.9.17 / 2.32.10 | PyPI (PyBoy dependencies; unused headless) | zlib (per pysdl2 docs; not in its metadata) | pinned | `venv/` |
| CMake / Ninja (build-only, for mGBA) | 4.5.1 / 1.13.2 | PyPI `cmake`, `ninja` | Apache-2.0 AND BSD-3-Clause / Apache-2.0 | pinned | `venv/bin/` |
| mGBA libretro core | 0.10.5 (2025-03-09) | https://github.com/mgba-emu/mgba/archive/refs/tags/0.10.5.tar.gz, built from source | MPL-2.0 | sha256 `91d6fbd32abcbdf030d58d3f562de25ebbc9d56040d513ff8e5c19bee9dacf14`, computed on first download (GitHub publishes no checksum for tag archives) | `mgba-0.10.5/mgba_libretro.so` |

Python for the venv: CPython 3.14 via `uv venv --python 3.14` (the host's 3.14.4 here).

## Host requirements
Linux x86_64, `make`, `gcc` (C11; only to build the mGBA core), `uv`, and network for the first
`setup` only (downloads use Python's urllib). No sudo, no system packages, no display, no
daemons. Disk ~450 MB. A build takes ~2 s, `kit test` per target ~12 s, `kit selftest` ~1 min.

## Notes
- mGBA 0.10.5 needs `-DCMAKE_POLICY_VERSION_MINIMUM=3.5` with CMake 4, and its libretro core
  only builds with the GBA core enabled. Setup sets `GIT_CEILING_DIRECTORIES` so mGBA does not
  stamp this repo's git revision into its version string.
- mGBA's libretro core exposes Game Boy WRAM through `RETRO_ENVIRONMENT_SET_MEMORY_MAPS`, not
  `retro_get_memory_data`; the harness reads the memory map descriptors.
- Not installed on purpose: SameBoy (its builds need clang and RGBDS for the boot ROMs; mGBA
  already gives a second, independent emulator), GB Studio and the ModRetro Chromatic plugin
  (interactive tools, see README).

## Reinstall
```
rm -rf .cache/kits/gameboy          # all of it, or one of gbdk-4.6.0/ venv/ mgba-0.10.5/
platforms/gameboy/kit setup          # downloads are re-verified against the pinned sha256
platforms/gameboy/kit doctor
```
