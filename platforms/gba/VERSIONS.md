# GBA kit: third-party versions

Everything below is installed by `./gametime setup --kit gba` into the gitignored
`.cache/kits/gba/` (Docker keeps the image). Nothing here is committed. A second `setup` run reuses
validated installs (image present, Butano stamp, core stamp, venv versions).

| Tool | Version | Origin | Licence | Verification | Host requirements |
|---|---|---|---|---|---|
| devkitARM image | `devkitpro/devkitarm` tag `20260610`, digest `sha256:116afba8df8453961de2936ffab20dd441edf4d682856c1ec8b0e53d7ed0bbf5` (devkitARM gcc 16.1.0, Python 3.11.2, grit, gbafix, mmutil; Debian 12; ~2.1 GB) | https://hub.docker.com/r/devkitpro/devkitarm | GPL toolchain components plus devkitPro tool licences (see the image) | pulled by digest; `build.sh` refuses any other | Docker (host prerequisite); x86_64 |
| Butano | 21.11.0 (tag commit `d09cd3552e54145194d6af3f4f6ef7293be5d0ce`, released 2026-12-11) | https://github.com/GValiente/butano, tarball `archive/refs/tags/21.11.0.tar.gz` | zlib (Butano); bundled third-party licences in `licenses/` (Maxmod ISC-style, libtonc, agbabi, …) | sha256 `497fb45fb64117be5a9f96d078dea57a3f782c59df0d9e000d2f63eccf8a44c8`, checked before extraction | ~100 MB extracted |
| mGBA libretro core | 0.10.5 (tag commit `26b7884bc25a5933960f3cdcd98bac1ae14d42e2`) built with `-DBUILD_LIBRETRO=ON`, no Qt/SDL/GL/FFmpeg/Lua | https://github.com/mgba-emu/mgba, tarball `archive/refs/tags/0.10.5.tar.gz` | MPL-2.0 | sha256 `91d6fbd32abcbdf030d58d3f562de25ebbc9d56040d513ff8e5c19bee9dacf14` (in `harness/build_core.sh`); stamp `.built-<ver>-<sha>` | host gcc/g++ (15.2 here), ~10 s on 12 cores |
| gpSP libretro core | commit `6d362f608b1ea758062c8a0720f921946229ecf6` (reports v1.1.0-cdfacc6), interpreter mode | https://github.com/libretro/gpsp, tarball `archive/<commit>.tar.gz` | GPL-2.0 (built-in BIOS: open-source replacement from the ReGBA/VBA-M lineage, see its `bios/README.md`) | sha256 `d2490f62f170bc2e5bf6861fd2a93ae8a335a6adc34766a626736caabfc6bf74` (in `harness/build_gpsp.sh`); stamp `.built-<sha>` | host gcc/g++, make; ~30 s |
| cmake | 4.5.1 (PyPI wheel) | https://pypi.org/project/cmake/ | BSD-3-Clause | pinned in `kit` (`VENV_PINS`), installed by uv into `.cache/kits/gba/venv` | uv or python3 venv; only needed to (re)build the core |
| ninja | 1.13.2 (PyPI wheel) | https://pypi.org/project/ninja/ | Apache-2.0 | as above | as above |
| `libretro.h` | from the mGBA 0.10.5 source tree | (same tarball) | MIT | compiled into `harness/host` | gcc |

## BIOS
No BIOS file is used or downloaded. `harness/host.c` sets `mgba_use_bios=OFF` and
`gpsp_bios=builtin` and points the cores at an empty system dir (`.cache/kits/gba/harness/sys`), so
mGBA uses its built-in high-level BIOS emulation and gpSP its built-in open-source BIOS. Verified:
every starter replay passes on both this way, including Butano's SWI call (VBlankIntrWait every
frame). Not verified: behaviour with the official BIOS.

## Reinstall
```
rm -rf .cache/kits/gba            # keeps the Docker image
./gametime setup --kit gba        # re-downloads Butano + core sources, rebuilds both cores
docker rmi devkitpro/devkitarm@sha256:116afba8df8453961de2936ffab20dd441edf4d682856c1ec8b0e53d7ed0bbf5   # to drop the image too
```
Upgrading: change `IMAGE`/`BUTANO_VER` in `build.sh` and `BUTANO_SHA256` in `kit`, or `VER`/`SHA` in
`harness/build_core.sh` (mGBA), or `PIN`/`SHA` in `harness/build_gpsp.sh`; then `setup` and `selftest`. Existing games keep building with whatever
the kit pins at the time; their `game.json` records the starter revision they came from.

## Considered, not used
- Wonderful Toolchain (Butano's other supported toolchain): user-space install; not needed because
  the pinned devkitARM image works headless and reproducibly.
- mGBA's own headless/scripting frontend: same emulator as the libretro core, so it would not be
  independent evidence; gpSP is the second emulator instead.
