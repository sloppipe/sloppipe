"""Atari 2600 kit (batari Basic 1.8 + DASM, Stella libretro): the `platforms/atari2600/kit` entry point.

Subcommands follow docs/KIT-CONTRACT.md: doctor, setup, new, build, play, test, preview, release,
selftest. Only `setup` downloads or builds anything. Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).
Runs on the host python3 (stdlib only); Pillow/numpy work happens in the kit venv via subprocesses.
One target, `a2600` (NTSC, 4 KiB cartridge, no bankswitching). Tests run every replay on two
emulators: the Stella 7.0 and stella2014 (Stella 3.9.3) libretro cores, both built from pinned
sources by `setup`.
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
CACHE = Path(os.environ.get("A2600_KIT_CACHE") or ROOT / ".cache" / "kits" / "atari2600")   # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")
NAME = "atari2600"

# ---- pins (also in VERSIONS.md) -----------------------------------------------------------
BB = {"version": "1.8", "date": "2025-06-15",
      "url": "https://github.com/batari-Basic/batari-Basic/releases/download/v1.8/bB-1.8-linux-x64.tar.gz",
      "sha256": "0e113cb0c9c95d99dc400a282ba515108908131956568d2e1328073de9c772d3"}   # = GitHub release asset digest
CORES = {
    "stella": {"version": "7.0", "commit": "tag 7.0", "date": "2024-10-05",
               "url": "https://github.com/stella-emu/stella/archive/refs/tags/7.0.tar.gz",
               "sha256": "cc8c650110e040e093dce2eecc0516309004f25794ef110d2c8959c301f292c2",
               "make": [], "subdir": "src/os/libretro", "so": "stella_libretro.so"},
    "stella2014": {"version": "3.9.3", "commit": "7d1361e407e63f29e52892655069e5fb4096e691", "date": "2026-09-04",
                   "url": "https://github.com/libretro/stella2014-libretro/archive/"
                          "7d1361e407e63f29e52892655069e5fb4096e691.tar.gz",
                   "sha256": "c0f5e53f3c21e7760e434784634d44a02e57a30917da5279cfd3add4736afd82",
                   "make": [], "subdir": ".", "so": "stella2014_libretro.so"},
}
PY_PINS = ["pillow==13.0.0", "numpy==2.5.5"]
PYTHON_VERSION = "3.14"

BB_DIR = CACHE / f"bB-{BB['version']}"
VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
CORE_DIR = CACHE / "cores"
HARNESS = KIT_DIR / "harness" / "replay.py"
EMUS = ("stella", "stella2014")
BB_TOOLS = ("preprocess", "2600basic", "postprocess", "dasm")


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
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", f"platforms/{NAME}", f":!platforms/{NAME}/status.json"],
            capture=True)   # status.json is the selftest's own output
    return rev, bool(d.stdout.strip()) if d.returncode == 0 else True


def core_path(name):
    return CORE_DIR / CORES[name]["so"]


def no_git_env(src):
    """Build env that keeps upstream Makefiles from stamping this repo's git revision."""
    env = dict(os.environ)
    env["GIT_CEILING_DIRECTORIES"] = str(Path(src).parent)
    return env


# ---- doctor / setup ---------------------------------------------------------------------
def tool_status():
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": ok, "detail": detail, "required": required})

    bb_ok = all(os.access(BB_DIR / t, os.X_OK) for t in BB_TOOLS) and (BB_DIR / "includes" / "std_kernel.asm").is_file() \
        and stamp_ok(CACHE / ".bB.stamp", BB["sha256"])
    ver = None
    if bb_ok:
        r = run([BB_DIR / "dasm"], capture=True)                # prints its banner, exits 1
        ver = next((ln for ln in (r.stdout or "").splitlines() if ln.startswith("DASM")), None)
        bb_ok = ver is not None
    add("batari Basic (preprocess, 2600basic, postprocess, dasm)", bb_ok,
        f"{BB['version']} ({ver})" if bb_ok else None, rel(BB_DIR) if bb_ok else "not installed")
    py_ok, pver = False, None
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PY_PINS)):
        r = run([VPY, "-I", "-c", "import importlib.metadata as m, PIL, numpy;"
                 "print(m.version('pillow'), m.version('numpy'))"], capture=True)
        if r.returncode == 0:
            py_ok, pver = True, r.stdout.strip().splitlines()[-1]
    add("venv (pillow numpy)", py_ok, pver, rel(VENV) if py_ok else "not installed")
    for name, c in CORES.items():
        ok = core_path(name).is_file() and stamp_ok(CORE_DIR / f".{name}.stamp", c["sha256"])
        add(f"{name} libretro core", ok, f"{c['version']} ({c['commit'][:12]})" if ok else None,
            rel(core_path(name)) if ok else "not built")
    for exe, req, why in (("make", True, "game builds"), ("timeout", True, "game builds"),
                          ("gcc", False, "setup: building stella2014"), ("g++", False, "setup: building the cores"),
                          ("uv", False, "setup: creating the venv")):
        p = shutil.which(exe)
        add(exe, bool(p), None, f"{p or 'missing'} ({why})", required=req)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": NAME, "ok": not missing, "tools": tools, "missing": missing,
                          "setup": f"platforms/{NAME}/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:56s} "
                  f"{t['version'] or '':34.34s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + f" -> run: platforms/{NAME}/kit setup")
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


def extract_single(tgz, dest):
    """Extract an archive with one top-level dir so its contents land in dest."""
    tmp = dest.with_name(dest.name + ".extract")
    for d in (tmp, dest):
        if d.exists():
            shutil.rmtree(d)
    tmp.mkdir(parents=True)
    with tarfile.open(tgz) as t:
        t.extractall(tmp, filter="data")     # refuses absolute paths, '..' and escaping links
    tops = list(tmp.iterdir())
    if len(tops) != 1 or not tops[0].is_dir():
        raise KitError(f"{tgz.name}: expected one top-level directory")
    tops[0].rename(dest)
    tmp.rmdir()


def jobs():
    return str(max(1, min(6, (os.cpu_count() or 2) // 2)))


def setup_bb():
    stamp = CACHE / ".bB.stamp"
    if all(os.access(BB_DIR / t, os.X_OK) for t in BB_TOOLS) and stamp_ok(stamp, BB["sha256"]):
        log(f"setup: reuse batari Basic {BB['version']}")
        return
    tgz = CACHE / "dl" / Path(BB["url"]).name
    download(BB["url"], tgz, BB["sha256"])
    extract_single(tgz, BB_DIR)
    for t in BB_TOOLS:
        if not os.access(BB_DIR / t, os.X_OK):
            raise KitError(f"batari Basic archive has no executable {t}")
    r = run([BB_DIR / "dasm"], capture=True)
    if "DASM" not in (r.stdout or ""):
        raise KitError("the bundled dasm does not run on this host:\n" + (r.stdout or "")[-800:])
    stamp.write_text(BB["sha256"] + "\n")
    log(f"setup: installed batari Basic {BB['version']} (Linux x64 release binaries, bundled DASM) -> {rel(BB_DIR)}")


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


def setup_core(name):
    c = CORES[name]
    stamp = CORE_DIR / f".{name}.stamp"
    if core_path(name).is_file() and stamp_ok(stamp, c["sha256"]):
        log(f"setup: reuse {name} libretro core {c['version']}")
        return
    for exe in ("gcc", "g++", "make"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build the {name} libretro core", 4)
    tgz = CACHE / "dl" / f"{name}-{c['version']}-{c['sha256'][:12]}.tar.gz"
    download(c["url"], tgz, c["sha256"])
    src = CACHE / "src" / f"{name}-{c['sha256'][:12]}"
    extract_single(tgz, src)
    log(f"setup: building {name} libretro core (Stella 7 takes about 1.5 min)")
    r = run(["make", "-C", src / c["subdir"], *c["make"], "-j", jobs()], env=no_git_env(src), capture=True,
            timeout=3600)
    built = src / c["subdir"] / c["so"]
    if r.returncode or not built.is_file():
        raise KitError(f"{name} libretro build failed:\n" + r.stdout[-1500:])
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(built, core_path(name))
    shutil.rmtree(src)                                   # keep only the core and the verified archive
    stamp.write_text(c["sha256"] + "\n")
    log(f"setup: built {name} libretro core -> {rel(core_path(name))}")


def cmd_setup(a):
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        setup_bb()
        setup_venv()
        for name in CORES:
            setup_core(name)
    except OSError as e:
        raise KitError(f"setup failed (network or disk): {e}")
    return cmd_doctor(argparse.Namespace(json=False))


def require_tools():
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if missing:
        raise KitError(f"missing: {', '.join(missing)}. Run: platforms/{NAME}/kit setup", 4)


# ---- games ------------------------------------------------------------------------------
def load_game(game_dir):
    g = Path(game_dir).resolve()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not an {NAME} kit game)", 2)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", 2)
    if not isinstance(meta, dict) or meta.get("kit") != NAME:
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not {NAME!r}", 2)
    if not SLUG_RE.match(str(meta.get("slug", ""))):
        raise KitError(f"{meta_p}: bad slug {meta.get('slug')!r}", 2)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", 2)
    if not (g / "Makefile").is_file() or not (g / "src" / "game.bas").is_file():
        raise KitError(f"{g}: no Makefile or src/game.bas", 2)
    return g, meta


def check_target(a):
    t = getattr(a, "target", None)
    if t not in (None, "", "a2600", "all"):
        raise KitError(f"unknown target {t!r} (this kit has one: a2600)", 2)
    return "a2600"


def make_args(meta):
    return [f"BB={BB_DIR}", f"PYTHON={sys.executable}", f"NAME={meta['slug']}"]


def artifact(g, meta):
    return g / "build" / "out" / f"{meta['slug']}.bin"


def build(g, meta, quiet=False):
    """Clean build every time (bB writes fixed temp names; a stale build dir must never leak in)."""
    argv = ["make", "-C", g, *make_args(meta)]
    rom = artifact(g, meta)
    if rom.exists():
        rom.unlink()
    r = run(argv, capture=quiet, timeout=600)
    if r.returncode:
        if quiet:
            log(r.stdout[-3000:])
        raise KitError("build failed (see the make output above; 2600 limits are listed by tools/romcheck.py)",
                       4 if r.returncode == 4 else 1)
    budget = json.loads((g / "build" / "budget.json").read_text())
    if not budget.get("ok"):
        raise KitError(f"ROM check failed for {rom}: {budget.get('problems')}")
    return rom, argv, budget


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
    shutil.copytree(starter, dest, ignore=shutil.ignore_patterns("build", "dist", "preview", "__pycache__", "*.pyc",
                                                                 "config.mk"))
    meta = {"contract": 1, "slug": a.slug, "kit": NAME, "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(),
            "starter": {"kit": NAME, "path": f"starters/{recipe}", "version": rev, "dirty": dirty,
                        "update": f"Diff platforms/{NAME}/starters/{recipe} between this version and HEAD "
                                  f"(git diff <version> HEAD -- platforms/{NAME}/starters/{recipe}), "
                                  "apply what you want by hand, rebuild, rerun `kit test`."}}
    (dest / "game.json").write_text(json.dumps(meta, indent=1) + "\n")
    (dest / "config.mk").write_text(f"# Written by `kit new`. Native builds read this; the kit passes the same value.\n"
                                    f"NAME = {a.slug}\n")
    for p in (dest / "README.md", dest / "PLAY-ME.md"):
        if p.is_file():
            p.write_text(p.read_text().replace("{{SLUG}}", a.slug))
    log("new: copied the starter (batari Basic source; nothing is generated before the build)")
    print(dest)
    return 0


def cmd_build(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    rom, _, budget = build(g, meta)
    print(rom)
    log(f"build: {rel(rom, g)} {budget['rom']['bytes']} bytes sha256 {budget['rom']['sha256']} "
        f"({budget['rom']['free']} bytes ROM free, reset {budget['rom']['vectors'].get('reset')}, "
        f"RAM a-z {budget['ram']['user_bytes_used']}/{budget['ram']['user_bytes']})")
    return 0


def cmd_play(a):
    g, meta = load_game(a.game)
    check_target(a)
    dist = g / "dist" / f"{meta['slug']}.bin"
    rom = dist if dist.is_file() else artifact(g, meta)
    state = "released" if dist.is_file() else ("built, not yet released" if rom.is_file() else "not built yet: run kit build")
    print(f"{TARGETS['a2600']['title']}: {rom} ({state})")
    print("  Play it in any Atari 2600 emulator, for example:")
    print(f"    stella '{rom}'     retroarch -L <stella core> '{rom}'     or Javatari / 8bitworkshop in a browser")
    print("  Controls: joystick left/right walk, fire starts; console RESET restarts any time, SELECT on the title")
    print("  picks the storm (1-3). In Stella: arrows + space, F2 = RESET, F1 = SELECT.")
    print("  Headless here: there is no display on this host, so nothing is launched.")
    return 0


# ---- test -------------------------------------------------------------------------------
RUN_MARK = ".a2600-kit-run"


def prepare_out(out):
    out = Path(out)
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", 2)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text(f"scratch output of platforms/{NAME}/kit; safe to delete\n")
    return out


def harness_argv(rom, g, meta, script, d, emu, wav):
    argv = [VPY, "-I", HARNESS, "--rom", rom, "--sym", g / "build" / f"{meta['slug']}.sym",
            "--fields", g / "tests" / "dbgfields.txt", "--script", script, "--out", d,
            "--core", core_path(emu), "--json", d / "summary.json"]
    return argv + (["--wav"] if wav else [])


def run_harness(argv, d):
    try:
        r = run(argv, capture=True, timeout=600)
        d.mkdir(parents=True, exist_ok=True)
        (d / "stdout.txt").write_text(r.stdout)
        return json.loads((d / "summary.json").read_text()) if (d / "summary.json").is_file() else None
    except subprocess.TimeoutExpired:
        return None


def test_game(g, meta, out):
    rev, dirty = git_rev()
    t0 = time.time()
    scenarios, captures, commands = [], [], []
    rom, argv, budget = build(g, meta, quiet=True)
    commands.append([rel(x) if isinstance(x, Path) else x for x in argv])
    rb = budget["rom"]
    scenarios.append({"name": "rom-check", "ok": budget["ok"],
                      "detail": f"{rb['bytes']} bytes (4 KiB, no bankswitching), reset {rb['vectors'].get('reset')}, "
                                f"irq {rb['vectors'].get('irq')}, {rb['free']} bytes ROM free; RAM a-z "
                                f"{budget['ram']['user_bytes_used']}/{budget['ram']['user_bytes']} used"
                                + (f"; warnings: {budget['warnings']}" if budget["warnings"] else "")})
    scripts = sorted((g / "tests" / "replays").glob("*.txt"))
    if not scripts:
        scenarios.append({"name": "replays", "ok": False, "detail": "no tests/replays/*.txt"})
    audio, digests = [], {}
    for s in scripts:
        for emu in EMUS:
            name = f"{s.stem}.{emu}"
            d = out / name
            argv = harness_argv(rom, g, meta, s, d, emu, s.stem == "play")
            commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
            sm = run_harness(argv, d)
            if not sm:
                scenarios.append({"name": name, "ok": False, "detail": "harness did not finish (setup error or timeout)",
                                  "log": rel(d / "stdout.txt", g)})
                continue
            digests[name] = sm["digest"]
            fails = "; ".join(f"line {f['line']}: {f['detail']}" for f in sm["fails"][:3])
            scenarios.append({"name": name, "ok": sm["ok"],
                              "detail": f"{sm['checks']} expects, {sm['frames']} frames on {sm['emu_version']}, "
                                        f"digest {sm['digest'][:12]}" + (f"; {fails}" if fails else ""),
                              "last_good_frame": rel(d / sm["last_good_frame"], g) if sm["last_good_frame"] else None,
                              "log": rel(d / "log.txt", g)})
            captures += [rel(d / c, g) for c in sm["captures"]]
            stats = sm.get("capture_stats", {})
            blank = [c for c, st in stats.items() if st["colors"] < 3]
            scenarios.append({"name": f"{name}.visual", "ok": bool(stats) and not blank,
                              "detail": f"{len(stats)} captures ({sm['video'][0]}x{sm['video'][1]} core output), "
                                        f"blank: {blank or 'none'}"})
            audio.append((name, sm["audio_peak_max"], sm["audio_clip_samples"]))
    # Audio gate: no run clips, and on each core the replays as a whole are audible. Specific sounds
    # are asserted inside the replays (`expect audio.peak`, `expect lastsfx`).
    loud = {emu: max((p for n, p, _ in audio if n.endswith("." + emu)), default=0) for emu in EMUS}
    audio_ok = bool(audio) and all(c == 0 for _, _, c in audio) and all(v > 1000 for v in loud.values())
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": "TIA output per run (peak 0..32767 / samples at full scale): "
                                + ", ".join(f"{n} {p}/{c}" for n, p, c in audio)
                                + f"; loudest per core {loud}; sound effects asserted in the replays"})
    ok = all(s["ok"] for s in scenarios)
    result = {
        "contract": 1, "kit": NAME, "target": "a2600", "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact, captures and logs are relative to the game directory; game is relative to the repo root",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"batari-basic": BB["version"], **{f"{k}-libretro": v["version"] for k, v in CORES.items()}},
        "commands": commands,
        "artifact": {"path": rel(rom, g), "sha256": rb["sha256"], "bytes": rb["bytes"], "rom_free": rb["free"],
                     "vectors": rb["vectors"]},
        "launch": f"Open {rel(rom, g)} in any Atari 2600 emulator (Stella, Javatari). Joystick left/right, fire "
                  "starts, RESET restarts, SELECT on the title picks the storm.",
        "scenarios": scenarios,
        "scope": ("Real 4 KiB 2600 ROM booted headless on two libretro cores (Stella 7.0 and stella2014, pinned "
                  "source builds) with scripted joystick, fire and console-switch input, read-only RIOT RAM reads "
                  "by DASM symbol, screenshots checked for blankness, TIA audio peaks and clipping. Not covered: "
                  "real hardware, PAL/SECAM, scanline-count stability (a frame that runs long rolls the picture "
                  "on a TV; look at the captures)."),
        "captures": captures,
        "audio": {"checked": True, "ok": audio_ok, "detail": f"{audio}"},
        "digests": digests,
        "budget": budget,
        "blockers": [],
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    return result


def cmd_test(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    out = prepare_out(Path(a.out) if a.out else g / "build" / "test" / "a2600")
    res = test_game(g, meta, out)
    for s in res["scenarios"]:
        log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:170]}")
    n_ok = sum(s["ok"] for s in res["scenarios"])
    print(f"{'PASS' if res['ok'] else 'FAIL'} {meta['slug']} [a2600] {n_ok}/{len(res['scenarios'])} scenarios -> {out / 'result.json'}")
    return 0 if res["ok"] else 1


PREVIEW = ["title@3x.png", "storm3@3x.png", "play_start@3x.png", "dodging@3x.png", "hit@3x.png",
           "game_over@3x.png", "restart@3x.png", "play.gif", "three_in_a_row@3x.png"]


def cmd_preview(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    out = prepare_out(g / "build" / "preview-run")
    res = test_game(g, meta, out)
    if not res["ok"]:
        raise KitError(f"preview: test failed; previews not updated (see {out / 'result.json'})")
    pv = g / "preview"
    pv.mkdir(exist_ok=True)
    copied = []
    for emu in EMUS:
        for d in sorted(out.glob(f"*.{emu}")):           # every replay's run dir on this core
            for f in PREVIEW:
                if (d / f).is_file():
                    dst = pv / f"{emu}-{f.replace('@3x', '')}"
                    shutil.copyfile(d / f, dst)
                    copied.append(dst)
    for p in copied:
        print(p)
    return 0


def cmd_release(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    out = prepare_out(g / "build" / "release-run")
    res = test_game(g, meta, out)
    if not res["ok"]:
        raise KitError(f"release gate failed; dist/ left untouched (see {out / 'result.json'})")
    rom = artifact(g, meta)
    if sha256(rom) != res["artifact"]["sha256"]:
        raise KitError(f"{rom} changed after it was tested; not releasing")
    dist = g / "dist"
    dist.mkdir(exist_ok=True)
    dst = dist / rom.name
    tmp = dst.with_suffix(".part")
    shutil.copyfile(rom, tmp)
    tmp.replace(dst)
    rel_meta = {"slug": meta["slug"], "released": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                "source": res["source"], "artifacts": {"a2600": {
                    "path": rel(dst, g), "sha256": res["artifact"]["sha256"],
                    "scenarios": f"{sum(s['ok'] for s in res['scenarios'])}/{len(res['scenarios'])}"}}}
    (dist / "RELEASE.json").write_text(json.dumps(rel_meta, indent=1) + "\n")
    print(dst)
    return 0


# ---- selftest ---------------------------------------------------------------------------
def cmd_selftest(a):
    sys.path.insert(0, str(KIT_DIR / "tools"))
    import selftest  # tools/selftest.py
    return selftest.main(a, sys.modules[__name__])


def main(argv=None):
    ap = argparse.ArgumentParser(prog=f"platforms/{NAME}/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="install batari Basic, build the Stella cores, make the venv in .cache/kits/atari2600")
    p = sub.add_parser("new", help="create a game from a starter")
    p.add_argument("dest")
    p.add_argument("--slug", required=True)
    p.add_argument("--target")
    p.add_argument("--recipe")
    for name, h in (("build", "build the ROM into GAME/build/out/"), ("play", "print how to play"),
                    ("test", "build, replay on two emulators, write result.json"),
                    ("preview", "captures into GAME/preview/"),
                    ("release", "gate, then copy the verified ROM to GAME/dist/")):
        p = sub.add_parser(name, help=h)
        p.add_argument("game")
        p.add_argument("--target", help="a2600 (the only target)")
        if name == "test":
            p.add_argument("--out")
    p = sub.add_parser("selftest", help="fresh project in scratch, negative tests, determinism, status.json")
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
            log(f"run: ./gametime setup --kit {NAME}   (or platforms/{NAME}/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return 1


if __name__ == "__main__":
    sys.exit(main())
