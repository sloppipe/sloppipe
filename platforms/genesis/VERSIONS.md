# Genesis kit: third-party versions

Pins live in the scripts named below; this file only records them. `./gametime setup --kit genesis`
(= `platforms/genesis/kit setup`) installs or verifies all of them and is idempotent. Unlike newer
kits, Genesis keeps its historical cache paths (`.cache/gpgx`, `.cache/picodrive`,
`.cache/harness`) rather than `.cache/kits/genesis/`: moving them would change the proven scripts.

| Tool | Version / pin | Origin | License | Verification | Host needs | Reinstall |
|---|---|---|---|---|---|---|
| SGDK (Docker image) | v2.11, `sha256:327ab838fbdf6bc741c6a7a11ee3c937cf1aaf1dc07a475995e89b741b6a830d` (pinned in `build.sh`) | `registry.gitlab.com/doragasu/docker-sgdk` (SGDK by Stephane Dallongeville, https://github.com/Stephane-D/SGDK) | SGDK: MIT; image: community build | pulled and run by content digest | Docker, ~1.6 GB disk | `docker pull <ref from build.sh>` |
| Genesis Plus GX (libretro core) | commit `51348f65738b0c75f4b8b4488fbc67645e3769af` (pinned in `harness/build_core.sh`) | https://github.com/libretro/Genesis-Plus-GX | non-commercial license (see upstream `LICENSE.txt`); built locally, never redistributed | git commit pin + `.built-<pin>` stamp | gcc, make, git | `rm -rf .cache/gpgx && platforms/genesis/harness/build_core.sh` |
| PicoDrive (libretro core) | commit `dbdec263599e9aed2a845899ee7e2c32ee74ef0c`, submodules at their pinned commits (`harness/build_picodrive.sh`) | https://github.com/libretro/picodrive | MAME-style non-commercial license (see upstream `COPYING`); built locally, never redistributed | git commit pin + `.built-<pin>` stamp | gcc, make, git | `rm -rf .cache/picodrive && platforms/genesis/harness/build_picodrive.sh` |
| libretro.h | from the Genesis Plus GX checkout | libretro-common | MIT | same checkout | - | comes with the core |
| Harness host | `harness/host.c` (ours) | this repo | repo | rebuilt by `harness/run.sh` when `host.c` is newer | gcc | `rm .cache/harness/host` |
| Pillow | 13.0.0 in the repo-root `.venv` (preview, art generators) | PyPI | MIT-CMU | `uv pip install` from PyPI (hash-checked wheels) | uv, Python 3.13+ | `uv pip install --python .venv/bin/python pillow==13.0.0` |

Selftest evidence: `status.json` (`./gametime selftest --kit genesis`).
