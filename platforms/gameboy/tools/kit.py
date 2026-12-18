"""Game Boy / Game Boy Color kit (GBDK-2020): the `platforms/gameboy/kit` entry point.

Subcommands follow docs/KIT-CONTRACT.md: doctor, setup, new, build, play, test, preview, release,
selftest. Only `setup` downloads or installs anything. Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).
Runs on the host python3 (stdlib only); Pillow/PyBoy work happens in the kit venv via subprocesses.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import time
import urllib.request
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parents[1]
ROOT = KIT_DIR.parents[1]
sys.path.insert(0, str(KIT_DIR / "tools"))
import romcheck  # noqa: E402  (our own module next to this file)

CACHE = Path(os.environ.get("GAMEBOY_KIT_CACHE") or ROOT / ".cache" / "kits" / "gameboy")  # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
EXT = {"dmg": "gb", "gbc": "gbc"}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")

# ---- pins (also in VERSIONS.md) -----------------------------------------------------------
GBDK = {"version": "4.6.0",
        "url": "https://github.com/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-linux64.tar.gz",
        "sha256": "c033dac026b99c080f07c2a659eb25976f65ca114cb15d1570bbb23c99c27e35"}  # GitHub asset digest
MGBA = {"version": "0.10.5",
        "url": "https://github.com/mgba-emu/mgba/archive/refs/tags/0.10.5.tar.gz",
        "sha256": "91d6fbd32abcbdf030d58d3f562de25ebbc9d56040d513ff8e5c19bee9dacf14"}  # computed on first download
PY_PINS = ["pyboy==2.9.0", "pillow==13.0.0", "numpy==2.5.5", "pysdl2==0.9.17", "pysdl2-dll==2.32.10",
           "cmake==4.5.1", "ninja==1.13.2"]
PYTHON_VERSION = "3.14"

GBDK_DIR = CACHE / f"gbdk-{GBDK['version']}" / "gbdk"
VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
MGBA_DIR = CACHE / f"mgba-{MGBA['version']}"
MGBA_CORE = MGBA_DIR / "mgba_libretro.so"
HARNESS = KIT_DIR / "harness" / "replay.py"


class KitError(Exception):
    def __init__(self, msg, code=1):
        super().__init__(msg)
        self.code = code


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def rel(p, base=ROOT):
    """Portable relative path. Symlinks are not resolved (the repo's .cache may be a symlink)."""
    try:
        return str(Path(os.path.abspath(p)).relative_to(os.path.abspath(base)))
    except ValueError:
        return str(p)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def run(argv, cwd=None, timeout=900, env=None, capture=False):
    """argv-safe subprocess; returns CompletedProcess."""
    return subprocess.run([str(a) for a in argv], cwd=cwd, timeout=timeout, env=env,
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.STDOUT if capture else None, text=True)


def stamp_ok(path, value):
    return path.is_file() and path.read_text().strip() == value


def git_rev():
    r = run(["git", "-C", ROOT, "rev-parse", "--short=12", "HEAD"], capture=True)
    rev = r.stdout.strip() if r.returncode == 0 else "unknown"
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", "platforms/gameboy"], capture=True)
    return rev, bool(d.stdout.strip()) if d.returncode == 0 else True


# ---- doctor / setup ---------------------------------------------------------------------
def tool_status():
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": ok, "detail": detail, "required": required})

    lcc = GBDK_DIR / "bin" / "lcc"
    gb_ok = lcc.is_file() and stamp_ok(CACHE / ".gbdk.stamp", GBDK["sha256"])
    add("gbdk-2020", gb_ok, GBDK["version"] if gb_ok else None, rel(GBDK_DIR) if gb_ok else "not installed")
    py_ok, ver = False, None
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PY_PINS)):
        r = run([VPY, "-I", "-c", "import importlib.metadata as m, PIL, numpy, pyboy;"
                 "print(m.version('pyboy'), m.version('pillow'), m.version('numpy'))"], capture=True)
        if r.returncode == 0:
            py_ok, ver = True, r.stdout.strip().splitlines()[-1]
    add("venv (pyboy pillow numpy)", py_ok, ver, rel(VENV) if py_ok else "not installed")
    core_ok = MGBA_CORE.is_file() and stamp_ok(MGBA_DIR / ".built.stamp", MGBA["sha256"])
    add("mgba libretro core", core_ok, MGBA["version"] if core_ok else None,
        rel(MGBA_CORE) if core_ok else "not built")
    for exe, req, why in (("make", True, "game builds"), ("gcc", False, "setup: building the mGBA core"),
                          ("uv", False, "setup: creating the venv")):
        p = shutil.which(exe)
        add(exe, bool(p), None, f"{p or 'missing'} ({why})", required=req)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": "gameboy", "ok": not missing, "tools": tools, "missing": missing,
                          "setup": "platforms/gameboy/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:28s} "
                  f"{t['version'] or '':20s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + " -> run: platforms/gameboy/kit setup")
    return 4 if missing else 0


def download(url, dest, want_sha):
    if dest.is_file() and sha256(dest) == want_sha:
        log(f"setup: reuse {dest.name} (sha256 ok)")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    log(f"setup: download {url}")
    with urllib.request.urlopen(url, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f)
    got = sha256(tmp)
    if got != want_sha:
        tmp.unlink()
        raise KitError(f"checksum mismatch for {url}: got {got}, pinned {want_sha}")
    tmp.rename(dest)


def safe_extract(tar_path, dest):
    """Extract into an empty dir, refusing absolute paths, '..' and links that escape."""
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(tar_path) as t:
        t.extractall(dest, filter="data")


def setup_gbdk():
    if (GBDK_DIR / "bin" / "lcc").is_file() and stamp_ok(CACHE / ".gbdk.stamp", GBDK["sha256"]):
        log(f"setup: reuse GBDK-2020 {GBDK['version']}")
        return
    tgz = CACHE / "dl" / "gbdk-linux64.tar.gz"
    download(GBDK["url"], tgz, GBDK["sha256"])
    top = GBDK_DIR.parent
    if top.exists():
        shutil.rmtree(top)
    safe_extract(tgz, top)
    r = run([GBDK_DIR / "bin" / "lcc", "-v"], capture=True)
    if r.returncode != 0:
        raise KitError(f"GBDK lcc does not run: {r.stdout[-400:]}")
    (CACHE / ".gbdk.stamp").write_text(GBDK["sha256"] + "\n")
    log(f"setup: installed GBDK-2020 {GBDK['version']} -> {rel(GBDK_DIR)}")


def setup_venv():
    want = " ".join(PY_PINS)
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", want):
        log("setup: reuse venv")
        return
    uv = shutil.which("uv")
    if not uv:
        raise KitError("uv not found on PATH (https://docs.astral.sh/uv/); needed to create the kit venv", 4)
    if not VPY.is_file():
        r = run([uv, "venv", "-q", "--python", PYTHON_VERSION, VENV])
        if r.returncode:
            raise KitError("uv venv failed")
    r = run([uv, "pip", "install", "-q", "--python", VPY, *PY_PINS])
    if r.returncode:
        raise KitError("uv pip install failed")
    (CACHE / ".venv.stamp").write_text(want + "\n")
    log(f"setup: venv ready ({', '.join(PY_PINS)})")


def setup_mgba():
    if MGBA_CORE.is_file() and stamp_ok(MGBA_DIR / ".built.stamp", MGBA["sha256"]):
        log(f"setup: reuse mGBA {MGBA['version']} libretro core")
        return
    for exe in ("gcc", "make"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build the mGBA libretro core", 4)
    tgz = CACHE / "dl" / f"mgba-{MGBA['version']}.tar.gz"
    download(MGBA["url"], tgz, MGBA["sha256"])
    src = MGBA_DIR / "src"
    build = MGBA_DIR / "build"
    for d in (src, build):
        if d.exists():
            shutil.rmtree(d)
    safe_extract(tgz, src)
    srcroot = src / f"mgba-{MGBA['version']}"
    env = dict(os.environ)
    env["PATH"] = f"{VENV / 'bin'}:{env.get('PATH', '')}"          # cmake + ninja from the venv
    env["GIT_CEILING_DIRECTORIES"] = str(MGBA_DIR)               # don't stamp this repo's git rev into mGBA
    opts = ["-DCMAKE_POLICY_VERSION_MINIMUM=3.5", "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_LIBRETRO=ON",
            "-DBUILD_QT=OFF", "-DBUILD_SDL=OFF", "-DBUILD_SHARED=OFF", "-DBUILD_STATIC=OFF", "-DBUILD_GL=OFF",
            "-DBUILD_GLES2=OFF", "-DBUILD_GLES3=OFF", "-DUSE_FFMPEG=OFF", "-DUSE_ZLIB=OFF", "-DUSE_PNG=OFF",
            "-DUSE_LIBZIP=OFF", "-DUSE_MINIZIP=OFF", "-DUSE_SQLITE3=OFF", "-DUSE_ELF=OFF", "-DUSE_LUA=OFF",
            "-DUSE_EDITLINE=OFF", "-DUSE_EPOXY=OFF", "-DUSE_DISCORD_RPC=OFF", "-DUSE_LZMA=OFF",
            "-DUSE_DEBUGGERS=OFF", "-DENABLE_SCRIPTING=OFF"]
    build.mkdir(parents=True)
    if run(["cmake", "-G", "Ninja", "-S", srcroot, "-B", build, *opts], env=env, capture=True).returncode:
        raise KitError("mGBA cmake configure failed")
    jobs = str(max(1, min(6, (os.cpu_count() or 2) // 2)))
    r = run(["ninja", "-C", build, "-j", jobs, "mgba_libretro"], env=env, capture=True, timeout=1800)
    if r.returncode or not (build / "mgba_libretro.so").is_file():
        raise KitError("mGBA libretro build failed:\n" + r.stdout[-1500:])
    shutil.copyfile(build / "mgba_libretro.so", MGBA_CORE)
    (MGBA_DIR / ".built.stamp").write_text(MGBA["sha256"] + "\n")
    log(f"setup: built mGBA {MGBA['version']} libretro core -> {rel(MGBA_CORE)}")


def cmd_setup(a):
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        setup_gbdk()
        setup_venv()       # before mGBA: cmake/ninja come from the venv
        setup_mgba()
    except OSError as e:
        raise KitError(f"setup failed (network or disk): {e}")
    return cmd_doctor(argparse.Namespace(json=False))


def require_tools():
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if missing:
        raise KitError(f"missing: {', '.join(missing)}. Run: platforms/gameboy/kit setup", 4)


# ---- games ------------------------------------------------------------------------------
def load_game(game_dir):
    g = Path(game_dir).resolve()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not a gameboy kit game)", 2)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", 2)
    if not isinstance(meta, dict) or meta.get("kit") != "gameboy":
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not 'gameboy'", 2)
    slug = meta.get("slug", "")
    if not SLUG_RE.match(str(slug)):
        raise KitError(f"{meta_p}: bad slug {slug!r}", 2)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", 2)
    if not (g / "Makefile").is_file():
        raise KitError(f"{g}: no Makefile", 2)
    return g, meta


def header_title(slug):
    t = re.sub(r"[^A-Z0-9]+", " ", slug.upper()).strip()
    return t[:11].strip() or "GAME"


def pick_targets(a, meta):
    t = getattr(a, "target", None)
    if t in (None, ""):
        return [meta["target"]]
    if t == "all":
        return list(TARGETS)
    if t not in TARGETS:
        raise KitError(f"unknown target {t!r} (have: {', '.join(TARGETS)}, all)", 2)
    return [t]


def make_env_args(meta):
    return [f"GBDK={GBDK_DIR}", f"PYTHON={VPY}", f"NAME={meta['slug']}",
            f"TITLE={meta.get('header_title') or header_title(meta['slug'])}"]


def artifact(g, meta, target):
    return g / "build" / "out" / f"{meta['slug']}-{target}.{EXT[target]}"


def build_target(g, meta, target, quiet=False):
    argv = ["make", "-C", g, *make_env_args(meta), target]
    r = run(argv, capture=quiet, timeout=600)
    if r.returncode:
        if quiet:
            log(r.stdout[-3000:])
        raise KitError(f"build failed ({target})", 1)
    rom = artifact(g, meta, target)
    checks, info = romcheck.check(rom.read_bytes(), target)
    bad = [c for c in checks if not c["ok"]]
    if bad:
        raise KitError(f"ROM check failed for {rom}: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
    return rom, argv, checks, info


def cmd_new(a):
    dest = Path(a.dest).absolute()
    if not SLUG_RE.match(a.slug or ""):
        raise KitError(f"bad slug {a.slug!r}: use lowercase letters, digits and '-' (2-41 chars)", 2)
    if ".." in Path(a.dest).parts:
        raise KitError("destination may not contain '..'", 2)
    if dest.exists():
        raise KitError(f"{dest} already exists; refusing to overwrite", 2)
    target = a.target or KIT["default_target"]
    recipe = a.recipe or KIT["default_recipe"]
    if target not in TARGETS:
        raise KitError(f"unknown target {target!r}", 2)
    if recipe not in KIT["recipes"]:
        raise KitError(f"unknown recipe {recipe!r} (have: {', '.join(KIT['recipes'])})", 2)
    starter = KIT_DIR / "starters" / recipe
    rev, dirty = git_rev()
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(starter, dest, ignore=shutil.ignore_patterns("build", "dist", "preview", "__pycache__", "*.pyc"))
    title = header_title(a.slug)
    meta = {"contract": 1, "slug": a.slug, "kit": "gameboy", "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(), "header_title": title,
            "starter": {"kit": "gameboy", "path": f"starters/{recipe}", "version": rev, "dirty": dirty,
                        "update": "Diff platforms/gameboy/starters/" + recipe + " between this version and HEAD "
                                  "(git diff <version> HEAD -- platforms/gameboy/starters/" + recipe + "), "
                                  "apply what you want by hand, rebuild, rerun `kit test`."}}
    (dest / "game.json").write_text(json.dumps(meta, indent=1) + "\n")
    (dest / "config.mk").write_text(f"# Written by `kit new`. Native builds read this; the kit passes the same values.\n"
                                    f"NAME = {a.slug}\nTITLE = {title}\n")
    for p in (dest / "README.md", dest / "PLAY-ME.md"):
        if p.is_file():
            p.write_text(p.read_text().replace("{{SLUG}}", a.slug).replace("{{TITLE}}", title))
    if all(t["ok"] for t in tool_status() if t["required"]):
        r = run(["make", "-C", dest, *make_env_args(meta), "gen"], capture=True)
        if r.returncode:
            log(r.stdout[-2000:])
            raise KitError("created, but regenerating sources failed (see above)")
        log("new: generated sources in build/gen/ (art, tiles, levels)")
    else:
        log("new: toolchain not installed, so generated sources were not regenerated (run kit setup, then build)")
    print(dest)
    return 0


def cmd_build(a):
    g, meta = load_game(a.game)
    require_tools()
    for t in pick_targets(a, meta):
        rom, _, _, info = build_target(g, meta, t)
        print(rom)
        log(f"build: {rel(rom, g)} {info['bytes']} bytes sha256 {info['sha256']} (header ok, CGB flag {info['cgb_flag']})")
    return 0


def cmd_play(a):
    g, meta = load_game(a.game)
    for t in pick_targets(a, meta):
        ext = EXT[t]
        rel_dist = g / "dist" / f"{meta['slug']}-{t}.{ext}"
        rom = rel_dist if rel_dist.is_file() else artifact(g, meta, t)
        state = "released" if rel_dist.is_file() else ("built" if rom.is_file() else "not built yet: run kit build")
        print(f"{TARGETS[t]['title']}: {rom} ({state})")
        print("  Play it in any Game Boy / Game Boy Color emulator, for example:")
        print(f"    mgba-qt '{rom}'      sameboy '{rom}'      or drag it into a browser emulator")
        print("  Controls: D-pad move/push, B undo, SELECT restart level, START begin/continue.")
        print("  Headless here: there is no display on this host, so nothing is launched.")
    return 0


# ---- test -------------------------------------------------------------------------------
RUN_MARK = ".gameboy-kit-run"


def prepare_out(out):
    out = Path(out)
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", 2)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text("scratch output of platforms/gameboy/kit; safe to delete\n")
    return out


def replay_runs(g, target):
    """(name, emu, model, script) for every replay in tests/replays on every emulator/model."""
    scripts = sorted((g / "tests" / "replays").glob("*.txt"))
    native = "cgb" if target == "gbc" else "dmg"
    runs = [(f"{s.stem}.pyboy.{native}", "pyboy", native, s) for s in scripts]
    runs += [(f"{s.stem}.mgba.{native}", "mgba", native, s) for s in scripts]
    if target == "gbc":   # the .gbc must also play on an original Game Boy (DMG fallback)
        runs += [(f"{s.stem}.pyboy.dmg-fallback", "pyboy", "dmg", s) for s in scripts]
    return runs


def test_target(g, meta, target, out):
    rev, dirty = git_rev()
    t0 = time.time()
    scenarios, captures, commands, blockers = [], [], [], []
    rom, argv, checks, info = build_target(g, meta, target, quiet=True)
    commands.append([rel(x) if isinstance(x, Path) else x for x in argv])
    scenarios.append({"name": "rom-header", "ok": True,
                      "detail": "; ".join(f"{c['name']} {c['detail']}" for c in checks)})
    noi = g / "build" / target / f"{meta['slug']}.{'noi'}"
    sols = g / "build" / "gen" / "solutions.json"
    fields = g / "tests" / "dbgfields.txt"
    audio_peaks = []
    for name, emu, model, script in replay_runs(g, target):
        d = out / name
        argv = [VPY, "-I", HARNESS, "--rom", rom, "--noi", noi, "--fields", fields, "--script", script,
                "--solutions", sols, "--out", d, "--emu", emu, "--model", model, "--json", d / "summary.json"]
        if emu == "mgba":
            argv += ["--core", MGBA_CORE]
        if name.startswith("play.") and emu == "pyboy":
            argv.append("--wav")
        commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
        try:
            r = run(argv, capture=True, timeout=600)
            d.mkdir(parents=True, exist_ok=True)
            (d / "stdout.txt").write_text(r.stdout)
            s = json.loads((d / "summary.json").read_text()) if (d / "summary.json").is_file() else None
        except subprocess.TimeoutExpired:
            r, s = None, None
        if not s:
            scenarios.append({"name": name, "ok": False, "detail": "harness did not finish (setup error or timeout)",
                              "log": rel(d / "stdout.txt", g)})
            continue
        fails = "; ".join(f"line {f['line']}: {f['detail']}" for f in s["fails"][:3])
        scenarios.append({"name": name, "ok": s["ok"],
                          "detail": f"{s['checks']} expects, {s['frames']} frames on {s['emu_version']}"
                                    + (f"; {fails}" if fails else ""),
                          "last_good_frame": rel(d / s["last_good_frame"], g) if s["last_good_frame"] else None,
                          "log": rel(d / "log.txt", g)})
        captures += [rel(d / c, g) for c in s["captures"]]
        audio_peaks.append(s["audio_peak_max"])
        # Visual gate: nothing blank; colour only where the model has it.
        stats = s.get("capture_stats", {})
        blank = [c for c, st in stats.items() if st["colors"] < 3]
        maxchroma = max((st["chroma"] for st in stats.values()), default=0)
        colour_ok = maxchroma > 2000 if model == "cgb" else maxchroma == 0
        scenarios.append({"name": f"{name}.visual", "ok": bool(stats) and not blank and colour_ok,
                          "detail": f"{len(stats)} captures, blank: {blank or 'none'}, max colour pixels {maxchroma} "
                                    f"({'expect colour' if model == 'cgb' else 'expect 4 grey shades only'})"})
    audio_ok = bool(audio_peaks) and min(audio_peaks) > 1000
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": f"APU output peak per run (0..32767): {audio_peaks}; SFX checked by `expect audio.peak` "
                                "in play.txt on each emulator"})
    ok = all(s["ok"] for s in scenarios)
    result = {
        "contract": 1, "kit": "gameboy", "target": target, "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact, captures and logs are relative to the game directory; game is relative to the repo root",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"gbdk-2020": GBDK["version"], "pyboy": "2.9.0", "mgba-libretro": MGBA["version"]},
        "commands": commands,
        "artifact": {"path": rel(rom, g), "sha256": info["sha256"], "bytes": info["bytes"],
                     "cgb_flag": info["cgb_flag"], "title": info["title"]},
        "launch": f"Open {rel(rom, g)} in a GB/GBC emulator (mGBA, SameBoy). Controls: D-pad, B undo, SELECT restart, START.",
        "scenarios": scenarios,
        "scope": ("Real ROM booted headless on PyBoy 2.9.0 and mGBA 0.10.5 (libretro), scripted pad input, read-only "
                  "debug-block reads at the .noi symbol _dbg, screenshots inspected for blankness and colour use, APU "
                  "output peaks. " + ("The .gbc also ran in DMG mode (fallback). " if target == "gbc" else "")
                  + "Not covered: real hardware, link cable, save RAM (the starter has none)."),
        "captures": captures,
        "audio": {"checked": True, "ok": audio_ok, "detail": f"peaks {audio_peaks}"},
        "blockers": blockers,
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    return result


def cmd_test(a):
    g, meta = load_game(a.game)
    require_tools()
    targets = pick_targets(a, meta)
    worst = 0
    for t in targets:
        out = Path(a.out) if a.out and len(targets) == 1 else (Path(a.out) / t if a.out else g / "build" / "test" / t)
        out = prepare_out(out)
        res = test_target(g, meta, t, out)
        for s in res["scenarios"]:
            log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:160]}")
        n_ok = sum(s["ok"] for s in res["scenarios"])
        print(f"{'PASS' if res['ok'] else 'FAIL'} {meta['slug']} [{t}] {n_ok}/{len(res['scenarios'])} scenarios -> {out / 'result.json'}")
        worst = worst or (0 if res["ok"] else 1)
    return worst


def cmd_preview(a):
    g, meta = load_game(a.game)
    require_tools()
    targets = pick_targets(a, meta) if a.target else list(TARGETS)
    pv = g / "preview"
    pv.mkdir(exist_ok=True)
    wanted = ["title@3x.png", "level1_start@3x.png", "pushed@3x.png", "level1_clear@3x.png",
              "level3_start@3x.png", "level3_bloom@3x.png", "end@3x.png", "solve.gif"]
    copied = []
    for t in targets:
        out = prepare_out(g / "build" / "preview-run" / t)
        res = test_target(g, meta, t, out)
        if not res["ok"]:
            raise KitError(f"preview: {t} test failed; previews not updated (see {out / 'result.json'})")
        model = "cgb" if t == "gbc" else "dmg"
        for d in sorted(out.glob(f"*.pyboy.{model}")):
            for f in wanted:
                if (d / f).is_file():
                    dst = pv / f"{t}-{f.replace('@3x', '')}"
                    shutil.copyfile(d / f, dst)
                    copied.append(dst)
    for p in copied:
        print(p)
    return 0


def cmd_release(a):
    g, meta = load_game(a.game)
    require_tools()
    targets = pick_targets(a, meta) if a.target else list(TARGETS)
    results = {}
    for t in targets:
        out = prepare_out(g / "build" / "release-run" / t)
        res = test_target(g, meta, t, out)
        results[t] = res
        if not res["ok"]:
            raise KitError(f"release gate failed for {t}; dist/ left untouched (see {out / 'result.json'})")
    dist = g / "dist"
    dist.mkdir(exist_ok=True)
    rel_meta = {"slug": meta["slug"], "released": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                "source": results[targets[0]]["source"], "artifacts": {}}
    for t in targets:
        rom = artifact(g, meta, t)
        if sha256(rom) != results[t]["artifact"]["sha256"]:
            raise KitError(f"{rom} changed after it was tested; not releasing")
        dst = dist / rom.name
        tmp = dst.with_suffix(dst.suffix + ".part")
        shutil.copyfile(rom, tmp)
        tmp.replace(dst)
        rel_meta["artifacts"][t] = {"path": rel(dst, g), "sha256": results[t]["artifact"]["sha256"],
                                    "scenarios": f"{sum(s['ok'] for s in results[t]['scenarios'])}/{len(results[t]['scenarios'])}"}
        print(dst)
    (dist / "RELEASE.json").write_text(json.dumps(rel_meta, indent=1) + "\n")
    return 0


# ---- selftest ---------------------------------------------------------------------------
def cmd_selftest(a):
    import selftest  # tools/selftest.py
    return selftest.main(a, sys.modules[__name__])


def main(argv=None):
    ap = argparse.ArgumentParser(prog="platforms/gameboy/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="install GBDK-2020, the PyBoy venv and the mGBA core into .cache/kits/gameboy")
    p = sub.add_parser("new", help="create a game from a starter")
    p.add_argument("dest")
    p.add_argument("--slug", required=True)
    p.add_argument("--target")
    p.add_argument("--recipe")
    for name, h in (("build", "build ROMs into GAME/build/out/"), ("play", "print how to play"),
                    ("test", "build, replay on two emulators, write result.json"),
                    ("preview", "captures into GAME/preview/"),
                    ("release", "gate, then copy verified ROMs to GAME/dist/")):
        p = sub.add_parser(name, help=h)
        p.add_argument("game")
        p.add_argument("--target", help="dmg, gbc or all (default: the game's target; preview/release: all)")
        if name == "test":
            p.add_argument("--out")
    p = sub.add_parser("selftest", help="fresh project in scratch, both targets, negative tests, status.json")
    p.add_argument("--scratch")
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 2 if e.code else 0
    try:
        return {"doctor": cmd_doctor, "setup": cmd_setup, "new": cmd_new, "build": cmd_build, "play": cmd_play,
                "test": cmd_test, "preview": cmd_preview, "release": cmd_release, "selftest": cmd_selftest}[a.cmd](a)
    except KitError as e:
        log(f"kit: {e}")
        if e.code == 4:
            log("run: ./gametime setup --kit gameboy   (or platforms/gameboy/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return 1


if __name__ == "__main__":
    sys.exit(main())
