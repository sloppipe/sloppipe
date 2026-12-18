# PS1 kit: third-party versions

Everything below is installed by `./gametime setup --kit ps1` into the gitignored `.cache/kits/ps1/`.
Nothing here is committed. A second `setup` run reuses validated installs (SDK stamp, venv version,
core stamp, OpenBIOS stamp). No proprietary BIOS, no Docker, no root.

| Tool | Version | Origin | Licence | Verification | Host requirements |
|---|---|---|---|---|---|
| PSn00bSDK | 0.24 (latest release, 2023-07-03), prebuilt `PSn00bSDK-0.24-Linux.zip`: libpsn00b, `elf2x`, `mkpsxiso`, CMake scripts, examples, docs | https://github.com/Lameguy64/PSn00bSDK/releases/tag/v0.24 | MPL-2.0 (libpsn00b and tools); bundled GCC/binutils GPL-3.0 | sha256 `5ada7c9478d795b22bde96ee23d6869290c14a740bcde3d57c01c342a26ded35` and size 79398076 (pinned in `kit`; GitHub publishes no digest for this release, so the hash is from the first download on 2026-12-17); zip paths checked before extraction | x86_64 Linux, ~210 MB extracted |
| mipsel-none-elf GCC | 12.3.0 + binutils, bundled in the SDK zip above (the separate `gcc-mipsel-none-elf-12.3.0-linux.zip` asset is the same toolchain and is not downloaded) | same release | GPL-3.0 (runtime exceptions for libgcc) | covered by the SDK zip hash | glibc host |
| PCSX ReARMed libretro core | commit `e18c57469424764a191275868fa292da5899cb42` (master 2026-12-14, reports `r26 cdfacc6`), `make -f Makefile.libretro`; run with the interpreter (`pcsx_rearmed_drc=disabled`), software GPU, threads off | https://github.com/libretro/pcsx_rearmed, tarball `archive/<commit>.tar.gz` | GPL-2.0 (HLE BIOS included) | sha256 `cab06e724c17d0b5122dcfa735d548f92fc5debc17a3a726ab792b8572024aff` (in `harness/build_core.sh`); stamp `.built-<sha>` | host gcc, make; ~1 min on 12 cores |
| OpenBIOS | from `pcsx-redux/nugget` commit `2283d153e668ccef7c09879023e24c9f50a8cf70` (2026-12-17; nugget is PCSX-Redux's `src/mips` submodule), built with the SDK GCC, `OPENBIOS_SHELL=shell` | https://github.com/pcsx-redux/nugget, tarball `archive/<commit>.tar.gz` | MIT | tarball sha256 `070c632bd1571a73625b90c376f41cd65374045aa56a9d4a14793adff4a36c31` (in `harness/build_openbios.sh`); output 512 KiB, sha256 `182e9bc2c970808feb2a46387fa46fcb9c2dfb658408b800f1f631abfc187460` from two separate builds | SDK GCC, make; ~20 s |
| Pillow | 13.0.0 (PyPI) | https://pypi.org/project/pillow/ | MIT-CMU (HPND) | pinned in `kit` (`VENV_PINS`), installed by uv into `.cache/kits/ps1/venv`; used for the sprite preview PNG only (the TIM/ADPCM/course converters are stdlib) | uv or python3 venv |
| `libretro.h` | from the PCSX ReARMed source tree (`deps/libretro-common/include`) | same tarball | MIT | compiled into `.cache/kits/ps1/harness/host` | host gcc |

## BIOS
No Sony BIOS is used, downloaded or needed. Two runtimes, chosen by `BIOS=` in `harness/run.sh`:
- `hle`: PCSX ReARMed's built-in high-level BIOS, with an empty system dir
  (`.cache/kits/ps1/harness/sys`, `run.sh` refuses to run if anything is in it). The core log line
  `Using HLE BIOS.` is required by the gate.
- `openbios`: OpenBIOS built from source by `setup`, alone in `.cache/kits/ps1/harness/sys-openbios`,
  selected with `pcsx_rearmed_bios=openbios.bin`. The gate requires the core log line
  `Loaded BIOS ".../openbios.bin" (crc32=a9c92adf)`.
Both boot the PS-EXE directly (no CD image). Verified: all starter replays pass identically under both,
including the BIOS pad driver (`InitPAD`/`StartPAD`).

## Reinstall
```
rm -rf .cache/kits/ps1
./gametime setup --kit ps1        # SDK zip (sha256), Pillow venv, core build, OpenBIOS build
```
Upgrading: `SDK_URL`/`SDK_SHA256`/`SDK_BYTES` in `kit`; `PIN`/`SHA` in `harness/build_core.sh` or
`harness/build_openbios.sh`; then `setup` and `selftest`. Existing games keep their own copy of the
starter; `game.json` records which kit revision they came from.

## Considered, not used (this pass)
- PCSX-Redux itself (headless `-no-ui`, Lua API, OpenBIOS bundled): a large C++/OpenGL build with
  many submodules; its OpenBIOS is reused here instead.
- SwanStation / Beetle PSX (Mednafen) libretro cores: would be an independent second emulator, but
  both expect a BIOS image; whether they accept OpenBIOS was not tried. Next experiment in
  `README.md` ("Not verified").
- Nugget/PSYQo (C++20 SDK from the same nugget repo): needs a newer mipsel GCC than the one bundled
  with PSn00bSDK for some features; PSn00bSDK ships prebuilt and was enough.
- DuckStation: no libretro core upstream; its headless regression runner needs a BIOS image.
