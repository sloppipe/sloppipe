# Backlog

Deferred platforms, tools and experiments. Each section is owned by the item named in its heading.

## Deferred platforms and tools

Candidates that were not built in the expansion run. `untried` = nothing attempted; `blocked` =
a prerequisite only the owner can supply; `detected` = already on the host. No kit directories exist
for any of these on purpose. A row becomes a capability row in `CAPABILITIES.md` only after a
fresh project built and its artifact passed real gameplay verification.

Host facts below were probed read-only on 2026-12-17, before the Atari 2600 and PS1 kits landed (`command -v`, `ls`, `--version`; no installs).
Host: Ubuntu, 12 cores, 37 GiB RAM, ~53 GB free on `/`, Docker usable without sudo, no sudo for
agents. `/dev/kvm` exists (CPU has vmx) but is `root:kvm 0660` and the user is not in `kvm`.

### Detection table

| Probe | Result |
|---|---|
| Unity Hub / `unity-editor` / `~/Unity` / `/opt/Unity*` | not found |
| Unreal Engine 5 (`UnrealEditor`, `RunUAT.sh`, `~/UnrealEngine`, Epic launcher) | not found |
| Android SDK (`ANDROID_HOME`, `ANDROID_SDK_ROOT`, `sdkmanager`, `avdmanager`, `adb`, `emulator`, `~/Android`) | none found; env vars unset |
| JDK (`java`, `javac`, `JAVA_HOME`, Debian packages) | none found |
| `/dev/kvm` | present, not accessible to this user (not in `kvm` group); Android emulator cannot run accelerated |
| Xcode / iOS | n/a on Linux (needs macOS) |
| Defold (`bob.jar`, `dmengine`) | not found |
| Cargo / rustc | **detected**: cargo 1.93.1, rustc 1.93.1 (distro build, no rustup); `~/.cargo/registry` holds ~210 cached crates (484 MB) but no `bevy*`, `wgpu`, `winit` |
| Stella / batari Basic (`stella`, `bB`, `2600basic`, libretro core in `.cache`) | not on the system `PATH`; the Atari 2600 kit now installs its own pinned copies under `.cache/kits/atari2600/` (see below) |
| Furnace | not found |
| FFmpeg / ffprobe | not found |
| Blender | not found (only a Docker image with Blender libraries for another project, not Blender itself) |
| Aseprite / LibreSprite | not found |
| Tiled / LDtk | not found (PVSnesLib's cached examples ship `.tmx` sample maps only) |
| Already present and useful | Docker, gcc 15.2, Python 3, Node 24 + Bun, Godot 4.8 kit with templates (see `platforms/godot/`), `registry.gitlab.com/doragasu/docker-sgdk:v2.11` |

### Backlog

| Candidate | Upstream | Status | Blocker / host requirement | Next experiment |
|---|---|---|---|---|
| Android debug APK via the Godot kit | [Godot Android export](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_android.html) | untried; **blocked** on the owner accepting SDK licenses | JDK 17 (none here), Android cmdline-tools + platform-tools + build-tools + platform, `sdkmanager --licenses` (the owner), 1.3 GB templates archive kept (`setup --keep-downloads`) so `android_debug.apk` can be extracted | see [Android](#android-via-the-godot-kit) |
| Android emulator + ADB (install, launch, touch, screenshot) | [Android Studio CLI tools](https://developer.android.com/tools) | **blocked**: no KVM access | needs `kvm` group membership (sudo, the owner) or a physical device (never without authorization); software emulation is impractically slow | after APK exists: `avdmanager`, `emulator -no-window -gpu swiftshader_indirect`, `adb install`, `adb shell input tap`, `adb exec-out screencap -p` |
| iOS | [Godot iOS export](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_ios.html) | **blocked**: n/a on Linux | macOS, Xcode, Apple developer signing for device builds | none on this host; a separate Mac route if wanted |
| Unity LTS | [Unity Hub CLI](https://docs.unity3d.com/hub/manual/HubCLI.html), [Test Framework](https://docs.unity3d.com/Packages/com.unity.test-framework@latest) | **blocked**: account + license | Unity account, Personal license activation, ~10 GB editor + modules | see [Unity](#unity-lts) |
| Unreal Engine 5 | [UE Linux install](https://dev.epicgames.com/documentation/en-us/unreal-engine/installing-unreal-engine-on-linux), [Automation Tool](https://dev.epicgames.com/documentation/en-us/unreal-engine/automation-tool-overview-for-unreal-engine) | **blocked**: account + disk | Epic account with GitHub link (source) or launcher build, ~100 GB, 16 GB+ RAM; `/` has ~53 GB free so it does not fit | see [Unreal](#unreal-engine-5) |
| Defold | [Defold manuals: Bob](https://defold.com/manuals/bob/) | untried; blocked only on a JDK | JDK 21 (Defold 1.9+; check release notes), bob.jar from GitHub releases (~30 MB), no account; HTML5 needs the engine pulled by Bob from the extender or prebuilt archive | see [Defold](#defold) |
| Bevy | [bevy.org](https://bevy.org/) | untried; feasible, not offline | crates download (several hundred MB of source, ~10+ min first compile with 12 cores), Linux dev libs only needed for windowed/rendered builds (headless sim needs none) | see [Bevy](#bevy-headless-sim) |
| Atari 2600 | [batari Basic](https://github.com/batari-Basic/batari-Basic), [Stella](https://stella-emu.github.io/) | **done**: `platforms/atari2600/` (kit, `dodge` starter), see `docs/CAPABILITIES.md` | none | none left; PAL/SECAM and bankswitched (8K+) ROMs are untried |
| PlayStation 1 | [PSn00bSDK](https://github.com/Lameguy64/PSn00bSDK), [PCSX ReARMed](https://github.com/libretro/pcsx_rearmed) | **done**: `platforms/ps1/` (kit, `arcade-runner` starter), see `docs/CAPABILITIES.md` and [Fifth-generation consoles](#fifth-generation-consoles) | none | independent second emulator, CD-image boot (both untried) |
| Sega 32X | [SGDK](https://github.com/Stephane-D/SGDK) (Mega Drive only), community 32X SDKs (e.g. [viciious/32x-hello](https://github.com/viciious/32x-hello); verify it still exists) | untried | separate future profile of the Genesis kit. SGDK 2.11 builds Mega Drive ROMs only: no SH-2 support, so 32X needs a second toolchain (SH-2 gcc) plus 68k stub; PicoDrive is the one emulator (already built in the Genesis harness) | decide scope first; start from a community 32X SDK example in Docker, run on PicoDrive core |
| Sega CD | SGDK has no CD support | **blocked on legal BIOS** | needs Sega CD BIOS images (copyrighted; Genesis Plus GX and PicoDrive refuse to boot CDs without them); only the owner's own dumped BIOS counts | none until the owner supplies legally owned BIOS files |
| Furnace tracker (optional music) | [Furnace](https://github.com/tildearrow/furnace) | untried (optional) | AppImage/tarball ~40 MB; headless render via `furnace -output out.wav song.fur`; keep Genesis audio engine and per-kit sound paths | `furnace -console -output scratch/t.wav song.fur`, then reuse the kits' silence/clipping checks |
| FFmpeg | [ffmpeg.org](https://ffmpeg.org/download.html) | untried | not installed; no sudo. John Van Sickle static build (~80 MB) into `.cache/tools/` | download, verify sha256, `ffmpeg -version`; only needed if a kit must convert audio/video beyond Pillow and stdlib `wave` |
| Blender | [blender.org download](https://www.blender.org/download/lts/) | untried (optional) | portable tarball ~350 MB, no account; needs no display for `blender -b -P` | see [Blender](#blender) |
| Aseprite | [aseprite.org](https://www.aseprite.org/) | **blocked**: paid (or build from source under its EULA) | purchase; source build needs Skia and ~GBs | skip; use LibreSprite |
| LibreSprite | [LibreSprite](https://github.com/LibreSprite/LibreSprite) | untried | GPL-2 fork of the last GPL Aseprite; source build with CMake + Skia, no maintained Linux binary; CLI batch export is thinner than Aseprite's | try only if a human-edited `.ase` source is wanted; Pillow + palette tools cover the current starters |
| Tiled | [mapeditor.org](https://www.mapeditor.org/) | untried | AppImage ~60 MB, `.tmx`/JSON export, headless `tiled --export-map`; GUI needs a display | see [Level editors](#level-editors-tiled-and-ldtk) |
| LDtk | [ldtk.io](https://ldtk.io/) | untried | free GUI editor; JSON is documented, headless export needs the app (Electron); no CLI parser needed for reading | see [Level editors](#level-editors-tiled-and-ldtk) |
| PixelLab, Meshy (AI asset tools) | [PixelLab](https://www.pixellab.ai/), [Meshy](https://www.meshy.ai/) | policy only; **never called by the kits** | hosted, API keys, paid credits, licence terms differ per tier | see [AI asset tools](#ai-asset-tools-opt-in-import-only) |

### Next experiments (by value)

Done since the first survey: **Atari 2600** (`platforms/atari2600/`) and **PS1** (`platforms/ps1/`).

1. **Android debug APK from the Godot kit** (highest user value; needs only a JDK and an SDK; the owner must accept the licenses, and the APK can be package-verified without an emulator).
2. **Bevy headless deterministic sim** (no blocker; answers whether it beats the Phaser/Godot sim path).
3. **N64 via libdragon** (see "Fifth-generation consoles"; the first question is whether a software-rendering core runs headless).

### Android via the Godot kit

Prerequisites: reuse `platforms/godot/kit`. Godot 4.8's templates archive already contains
`android_debug.apk`, `android_release.apk` and `android_source.zip`, but `setup` extracts only
Linux and Windows members and deletes the archive. Check the exact SDK component versions in the
Godot 4.8 export docs before running; `build-tools;35.0.1`, `platforms;android-35` and
`cmdline-tools;latest` are the 4.4+ values and may have moved.
Owner-only step: accept licenses (`sdkmanager --licenses`). Do not run it for them.
```
# 1. keep the templates archive, then extract the Android members only
platforms/godot/kit setup --keep-downloads
# 2. JDK 17 (Temurin tarball, no sudo) into .cache/tools/jdk17; SDK into .cache/tools/android-sdk
export JAVA_HOME=$PWD/.cache/tools/jdk17 ANDROID_SDK_ROOT=$PWD/.cache/tools/android-sdk
$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager --licenses       # the OWNER runs this
$ANDROID_SDK_ROOT/cmdline-tools/latest/bin/sdkmanager "platform-tools" "build-tools;35.0.1" "platforms;android-35"
# 3. debug keystore generated locally (never committed)
$JAVA_HOME/bin/keytool -genkeypair -v -keystore .cache/tools/debug.keystore -alias androiddebugkey \
  -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
# 4. point the kit's private Godot editor settings at them (export/android/java_sdk_path, android_sdk_path,
#    debug_keystore, debug_keystore_user/pass), add an "Android" preset (no Gradle build), then
platforms/godot/kit godot -- --headless --path games/<game> --export-debug "Android" build/android/<slug>.apk
# 5. package verification (no emulator): apksigner verify, aapt dump badging, sha256 -> build.json
$ANDROID_SDK_ROOT/build-tools/35.0.1/apksigner verify --verbose build/android/<slug>.apk
```
Emulator step later: add `emulator` and a `system-images;android-35;google_apis;x86_64` image,
`avdmanager create avd`, then `emulator -avd gt -no-window -no-audio -gpu swiftshader_indirect`,
`adb wait-for-device install -r`, `adb shell am start`, `adb shell input tap X Y`,
`adb exec-out screencap -p`. Needs KVM access (the owner: add the user to `kvm`). Report package
verification and emulator verification as separate cells. A real phone is never touched without the owner's go.

### Unity LTS

Needs a Unity account, a Personal license activated on this machine, and ~10 GB (editor + Linux
build support). Not attempted; no accounts or agreements are created by agents.
```
# after the owner installs the editor and activates a license (path is wherever it was installed)
Unity -batchmode -nographics -quit -projectPath SCRATCH/proj -runTests -testPlatform EditMode -testResults out/editmode.xml
Unity -batchmode -nographics -quit -projectPath SCRATCH/proj -executeMethod BuildScript.Linux -logFile -
SCRATCH/proj/build/linux/game.x86_64 -batchmode -nographics   # boot check
```

### Unreal Engine 5

Needs an Epic account (GitHub-linked for source builds), ~100 GB and 16 GB+ RAM; this host has ~53 GB free.
Not attempted.
```
Engine/Build/BatchFiles/RunUAT.sh BuildCookRun -project=SCRATCH/G/G.uproject -platform=Linux -clientconfig=Development \
  -build -cook -stage -pak -archive -archivedirectory=out -nop4 -utf8output
Engine/Binaries/Linux/UnrealEditor-Cmd SCRATCH/G/G.uproject -ExecCmds="Automation RunTests Project; Quit" -nullrhi -unattended
```

### Defold

No account. Needs a JDK; Defold's own release notes state the required version (21 for recent
releases; verify). Bob builds from a pinned `bob.jar` matching the engine SHA.
```
# JDK into .cache/tools/jdk21; bob.jar from https://github.com/defold/defold/releases (pin sha1/sha256)
java -jar bob.jar --version
java -jar bob.jar --archive --platform x86_64-linux resolve build bundle --bundle-output out/linux
java -jar bob.jar --archive --platform js-web build bundle --bundle-output out/html5   # then serve + Playwright (Phaser kit's runner)
```
Value is mainly a lighter mobile/web packaging path than Godot's; try after the Godot Android run answers how heavy that route is.

### Bevy (headless sim)

Question to answer: does Bevy add anything over a Phaser/Godot sim? Rust is present, so no toolchain
download; the crates are not cached, so the first fetch needs network (not offline).
```
cargo new --bin scratch/bevy-sim && cd scratch/bevy-sim
cargo add bevy@<pinned> --no-default-features --features "bevy_ecs"   # or bevy_app only; no windowing/render
# deterministic ticks: fixed schedule, seeded StdRng from rand_chacha, integer money
# tests: cargo test (conservation: sum of inventory + cash invariant), save/load via serde_json round trip
cargo build --release && cargo test --release
```
Windowed/rendered builds additionally need ALSA/udev/Wayland-X11 dev headers, which this host
cannot install without sudo; a headless sim avoids that.

### Atari 2600 (done)

Built as `platforms/atari2600/` (kit, README, VERSIONS, `dodge` starter "Hailstorm Hollow",
`recipes/dodge.md`); evidence in `platforms/atari2600/status.json` and the `atari2600` row in
`docs/CAPABILITIES.md`. What differs from the original plan:
- **batari Basic 1.8 comes from the upstream Linux release binaries** (pinned by the GitHub
  digest, bundled DASM 2.20.15), not a source build. Its `preprocess` and `optimize` are flex
  scanners and the host has no flex (no sudo), so no flex/yacc toolchain is needed or used.
- Stella 7.0 and stella2014 are built from pinned source archives into libretro cores and driven
  by the kit's own ctypes host (`platforms/atari2600/harness/replay.py`); no RetroArch.
- The ROM is exactly 4 KiB NTSC with no bankswitching. `tools/romcheck.py` checks size, vectors,
  free ROM and the RIOT RAM map (no stack variables) instead of a checksum, which the format lacks.
Untried: PAL/SECAM profiles, bankswitched ROMs, real hardware or a flash cart.

### Blender

Portable tarball ~350 MB from blender.org (no account). The Godot kit uses a stdlib glTF writer
(`art/make_gate.py`) instead; Blender is only worth it for meshes the generator cannot make.
```
tar -xf blender-<pin>-linux-x64.tar.xz -C .cache/tools && .cache/tools/blender-<pin>-linux-x64/blender --version
blender -b -P art/make_prop.py -- --out assets/prop.glb     # bpy script builds a mesh, exports glTF (export_scene.gltf)
# then import into the Godot 3D starter and check scale/orientation in a rendered capture
```

### Level editors (Tiled and LDtk)

Current kits use plain text maps or JSON (Godot `levels/level1.txt` and `course.json`, GB level
compiler, NES/SNES/SMS/Genesis tile data in repo-owned formats, Phaser level validator), each
validated by a repo-owned check. Add Tiled or LDtk only if a human wants to paint levels.
```
# Tiled: AppImage into .cache/tools; export is scriptable
tiled --export-map json level.tmx level.json          # then the kit's existing validator reads level.json
# LDtk: save the .ldtk JSON, write a converter to the kit's text map; one edit -> rebuild -> test is the acceptance
```
A map editor is verified only when one human edit rebuilds cleanly and collision and spawns validate.

### AI asset tools (opt-in import only)

PixelLab and Meshy are hosted services. The kits never call them, never take their keys, and never
upload project files. If the owner brings in generated art or a mesh:
- drop the file into a game's `art/` or `assets/` as an ordinary source asset;
- add a sidecar `art/PROVENANCE.md` row: tool, date, prompt, plan or licence tier, source URL, human edits;
- run the same palette, size and glTF checks as any other asset (no special path);
- the provider-neutral local workflow (Pillow generators, stdlib glTF writer, procedural audio) must keep working without them.

## Fifth-generation consoles

Survey of 2026-12-17 (about 20 minutes, upstream repos and release assets read with `gh api`). PS1
was the most feasible route on this headless host and is now a kit (`platforms/ps1/`, see
`CAPABILITIES.md`). The other two stay here. No kit directories exist for them.

| Candidate | Upstream | Status | Host requirement / blocker | Next runnable experiment |
|---|---|---|---|---|
| N64: libdragon + a software-rendering core | [libdragon](https://github.com/DragonMinded/libdragon) (Unlicense; toolchain via its Docker image or the `libdragon` CLI; open-source IPL3, so no Nintendo boot code), [parallel-n64](https://github.com/libretro/parallel-n64), [mupen64plus-next](https://github.com/libretro/mupen64plus-libretro-nx), [ares](https://github.com/ares-emulator/ares) | untried (surveyed only) | Toolchain: Docker image `ghcr.io/dragonminded/libdragon` (pin by digest) or the prebuilt `gcc-toolchain-mips64` .deb (needs sudo to install, so use Docker). Runtime: mupen64plus-next needs a GL or Vulkan context (no software path); ares has no libretro core and no Linux release binary (GTK/SDL source build, wants a display); parallel-n64 has a software path (angrylion RDP, `RETRO_ENVIRONMENT_GET_CURRENT_SOFTWARE_FRAMEBUFFER`) that a headless host like `platforms/ps1/harness/host.c` can take, but libdragon targets accuracy (ares is its reference) and its RSP ucode may need the LLE RSP (cxd4/parallel-RSP). | 1) `docker run --rm -v $PWD:/libdragon ghcr.io/dragonminded/libdragon:<digest> make -C examples/spritemap` on a pinned libdragon tag, keep the `.z64`. 2) Build parallel-n64 from a pinned commit with `HAVE_PARALLEL=0 HAVE_PARALLEL_RSP=1` (no Vulkan), run the ROM through a copy of the PS1 host with `parallel-n64-gfxplugin=angrylion`, `parallel-n64-rspplugin=parallel` (or `cxd4`); success = a non-blank frame from libdragon's display list. 3) Only then a starter with a debug block in RDRAM (`RETRO_MEMORY_SYSTEM_RAM`). |
| Dreamcast: KallistiOS + Flycast | [KallistiOS](https://github.com/KallistiOS/KallistiOS) (KOS licence, BSD-style; v2.2.2, source only), [Flycast](https://github.com/flyinghead/flycast) (GPL-2.0; v2.7 AppImage; libretro core in-tree) | untried (surveyed only) | Toolchain: no prebuilt release; `dc-chain` builds SH-4 + ARM GCC from source (about an hour on 12 cores, a few GB) or a community Docker image (pin by digest; none is official). Runtime: Flycast boots homebrew without a BIOS through its HLE BIOS (reios), but its libretro core only renders through a hardware context (OpenGL, Vulkan or D3D; `RETRO_HW_CONTEXT_*`, no software renderer), so a headless host needs EGL + Mesa llvmpipe/surfaceless or Vulkan lavapipe. The AppImage wants a display (Xvfb exists in the Godot kit's sysroot). | 1) Try the Flycast AppImage under the Godot kit's user-space Xvfb + llvmpipe with a KOS example `.elf`/`.cdi`, screenshot via Xvfb (`xwd`). 2) If it renders, write a GL-capable libretro host (EGL surfaceless, read back with `glReadPixels`). 3) Toolchain via `dc-chain` in a Docker build stage, cached as an image. Audio and RAM observation as in the PS1 kit (`RETRO_MEMORY_SYSTEM_RAM`). |
| PS1: independent second emulator | [SwanStation](https://github.com/libretro/swanstation), [Beetle PSX](https://github.com/libretro/beetle-psx-libretro) | untried | Both expect a BIOS image in the system dir; only OpenBIOS (built by the PS1 kit) is allowed. | Build Beetle PSX (software renderer) from a pinned commit, copy `.cache/kits/ps1/harness/sys-openbios/openbios.bin` to a fresh system dir under the file name it looks for, boot `build/<slug>.exe`, run the starter's `interaction.txt`. If it boots, add it as a third runtime in `platforms/ps1/harness/run.sh`. |

What was learned (all three):
- Software rendering decides headless feasibility more than the SDK does: PS1 cores render in
  software by default; N64 and Dreamcast cores mostly do not.
- Legal boot code: PS1 has two open BIOS routes (PCSX ReARMed HLE, PCSX-Redux's MIT OpenBIOS, which
  builds from source with PSn00bSDK's bundled GCC in about 20 s); N64 needs none beyond libdragon's
  own IPL3; Dreamcast relies on Flycast's HLE BIOS.
- Prebuilt toolchains: PSn00bSDK ships SDK + GCC in one 79 MB zip; libdragon ships a Docker image;
  KallistiOS ships nothing prebuilt.
