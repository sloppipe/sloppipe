# Ren'Py kit: third-party tools

Everything installs under the repo's gitignored `.cache/kits/renpy/` (about 700 MB with the kept
SDK download), only via `platforms/renpy/kit setup` (or `./gametime setup --kit renpy`). Pins live
in `pins.json`; change them there and here together. A second `setup` reuses each component when
its stamp matches the pin. Nothing is installed system-wide and nothing is written to `$HOME`.

| Tool | Version | Origin | License | Verification | Installed at |
|---|---|---|---|---|---|
| Ren'Py SDK (engine, launcher, bundled Python 3.12, SDL3, template GUI) | 8.6.2 (`8.6.2.26112614`, released 2026-11-26) | https://www.renpy.org/dl/8.6.2/renpy-8.6.2-sdk.tar.bz2 | MIT (engine), LGPL and permissive dependency licences (SDK `LICENSE.txt`); files the launcher generates into a new project (gui.rpy, options.rpy, screens.rpy, script.rpy, gui images) are CC0 | sha256 `7a687929dc1db3672c92f2f2d950629ea0651dd72677d2e2fd1b59bfdbec7406` pinned, and setup re-checks it against https://www.renpy.org/dl/8.6.2/checksums.txt after verifying that file's PGP clear-signature with gpg in an isolated keyring (`.cache/kits/renpy/gnupg`). Signing key fetched from keys.openpgp.org and accepted only with fingerprint `FAFD149844CD47EA464BA5C810B3CD3B7EB31D66` (Ren'Py maintainer) | `renpy-8.6.2-sdk/` (tarball kept in `dl/`) |
| Pillow (art generators, capture stats) | 13.0.0 | PyPI | MIT-CMU (HPND) | pinned with uv | `venv/` (CPython 3.14 via `uv venv`) |
| Xvfb | 2:21.1.22-1ubuntu1.3 | Ubuntu 26.04 archive via `apt-get download` | MIT/X11 | apt's signed indices + sha256 pinned per .deb in `pins.json` | `sysroot/` (`dpkg -x`, no install); `usr/bin/Xvfb-gt` is a patched copy (below) |
| Mesa llvmpipe (GLX, EGL, gallium) + glvnd + small X libs | 26.2.4-1ubuntu1~26.04.1 / glvnd 1.7.0-3 / see `pins.json` | Ubuntu archive | MIT and MIT-style | as above | `sysroot/` |

The 21 Xvfb/Mesa packages and the Xvfb patch are the same set `platforms/godot` uses; this kit
keeps its own copy of the pins and its own sysroot so neither kit depends on the other.

## The Xvfb patch
Ubuntu's Xvfb runs `/usr/bin/xkbcomp` (a compiled-in path) and xkbcomp is not installed on this
host. Setup copies `usr/bin/Xvfb` to `usr/bin/Xvfb-gt`, replaces that one string (found exactly once,
after `-ar2`) with the relative directory `xkbbin`, and starts Xvfb with its working directory set
to `.cache/kits/renpy/xrun/`, where `xkbbin` links to the extracted `usr/bin`. If a future xserver
build moves the string, setup stops with "Xvfb patch anchor not found".

## Host requirements
Linux x86_64 with glibc (tested Ubuntu 26.04), `python3`, `gpg`, `uv`, `apt-get` + `dpkg`
(download/extract only, no root), `xkb-data`, `libllvm22`/`libgbm1`/`libX11` from the host (present
here as Mesa/X dependencies), and network for the first `setup` only. No sudo, no GPU, no display,
no daemons. Timings here: setup from cached downloads ~35 s; `new` ~25 s (art + audio generation);
`build` ~20 s; `test` ~80 s (6 cases); `selftest` ~6 min.

## Not installed
Ren'Py's web (`renpy-8.6.2-web.zip`), Android (`rapt`) and iOS (`renios`) add-ons: each is a further
download (and Android needs a JDK + SDK); no web/mobile target is claimed. Steam DLC is not used
(`RENPY_NO_STEAM=1`).

## Reinstall
```
rm -rf .cache/kits/renpy            # all of it, or one of renpy-8.6.2-sdk/ venv/ sysroot/
platforms/renpy/kit setup           # signature and checksums are re-verified
platforms/renpy/kit doctor
```

## Upgrading Ren'Py
Change `pins.json` (`version`, `full_version`, `base_url`, `sdk.file`, `sdk.top`, `sdk.sha256` from
the release's signed `checksums.txt`), rerun `setup` and `./gametime selftest --kit renpy`. The test
language changed a lot in 8.5/8.6 (`testsuite`, hooks, `screenshot`, `--list`); older SDKs will not
run the starter's testcases. Check the template diff (`gui/game/*.rpy` in the SDK) if a release
changes screens.
