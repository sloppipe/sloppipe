"""Master System / Game Gear kit (GBDK-2020, Z80): the `platforms/sms/kit` entry point.

Subcommands follow docs/KIT-CONTRACT.md: doctor, setup, new, build, play, test, preview, release,
selftest. Only `setup` downloads or builds anything. Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).
Runs on the host python3 (stdlib only); Pillow/numpy work happens in the kit venv via subprocesses.
Two targets from one source tree, tested separately: `sms` (Master System, 256x192, 6-bit colour)
and `gg` (Game Gear, 160x144 window, 12-bit colour). Every replay runs on two emulators: the
Genesis Plus GX and Gearsystem libretro cores, both built from pinned sources by `setup`.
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

CACHE = Path(os.environ.get("SMS_KIT_CACHE") or ROOT / ".cache" / "kits" / "sms")   # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")
SCREEN = {"sms": (256, 192), "gg": (160, 144)}

# ---- pins (also in VERSIONS.md) -----------------------------------------------------------
GBDK = {"version": "4.6.0",
        "url": "https://github.com/gbdk-2020/gbdk-2020/releases/download/4.6.0/gbdk-linux64.tar.gz",
        "sha256": "c033dac026b99c080f07c2a659eb25976f65ca114cb15d1570bbb23c99c27e35"}   # GitHub asset digest
# The gameboy kit pins the same tarball; setup copies its verified download instead of fetching again.
GBDK_SIBLING_TGZ = ROOT / ".cache" / "kits" / "gameboy" / "dl" / "gbdk-linux64.tar.gz"
CORES = {
    "gpgx": {"title": "Genesis Plus GX", "commit": "51348f65738b0c75f4b8b4488fbc67645e3769af", "date": "2026-11-25",
             "url": "https://github.com/libretro/Genesis-Plus-GX/archive/51348f65738b0c75f4b8b4488fbc67645e3769af.tar.gz",
             "sha256": "b7714f7956e36403f4c064af7c78b903c975e6fb5f2e373c14389b92c2f49848",
             "make": ["-f", "Makefile.libretro", "HAVE_CHD=0"], "subdir": ".", "so": "genesis_plus_gx_libretro.so"},
    "gearsystem": {"title": "Gearsystem 3.9.27", "commit": "7babc530c30b5bfd06f300a899e44074f8cadcbc",
                   "date": "2026-11-29",
                   "url": "https://github.com/drhelius/Gearsystem/archive/7babc530c30b5bfd06f300a899e44074f8cadcbc.tar.gz",
                   "sha256": "3108376e37db3dafaaf30f6eb2e30823bf451bff969a6a41c348768abd25ba16",
                   "make": ["GIT_VERSION=3.9.27"], "subdir": "platforms/libretro", "so": "gearsystem_libretro.so"},
}
PY_PINS = ["pillow==13.0.0", "numpy==2.5.5"]
PYTHON_VERSION = "3.14"

GBDK_DIR = CACHE / f"gbdk-{GBDK['version']}" / "gbdk"
VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
CORE_DIR = CACHE / "cores"
HARNESS = KIT_DIR / "harness" / "replay.py"
EMUS = ("gpgx", "gearsystem")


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
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", "platforms/sms", ":!platforms/sms/status.json"],
            capture=True)   # status.json is the selftest's own output
    return rev, bool(d.stdout.strip()) if d.returncode == 0 else True


def core_path(name):
    return CORE_DIR / CORES[name]["so"]


def core_stamp(name):
    """A core is valid when built from the pinned archive with the current make arguments."""
    c = CORES[name]
    return " ".join([c["sha256"], *c["make"]])


def no_git_env(src):
    """Build env that keeps upstream Makefiles from stamping this repo's git revision: git may look
    inside the source tree but never climbs out of it (the ceiling is the tree's parent)."""
    env = dict(os.environ)
    env["GIT_CEILING_DIRECTORIES"] = str(Path(src).parent)
    return env


# ---- doctor / setup ---------------------------------------------------------------------
def gbdk_ok():
    return all((GBDK_DIR / p).exists() for p in ("bin/lcc", "lib/sms/sms.lib", "lib/gg/gg.lib", "include/sms/sms.h")) \
        and stamp_ok(CACHE / ".gbdk.stamp", GBDK["sha256"])


def tool_status():
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": ok, "detail": detail, "required": required})

    ok = gbdk_ok()
    ver = None
    if ok:
        r = run([GBDK_DIR / "bin" / "sdcc", "--version"], capture=True)
        m = re.search(r"(\d+\.\d+\.\d+ #\d+)", r.stdout or "") if r.returncode == 0 else None
        ver = m.group(1) if m else None
        ok = ver is not None
    add("gbdk-2020 (lcc, sdcc z80, sms.lib, gg.lib)", ok,
        f"{GBDK['version']} (SDCC {ver})" if ok else None, rel(GBDK_DIR) if ok else "not installed")
    py_ok, pver = False, None
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PY_PINS)):
        r = run([VPY, "-I", "-c", "import importlib.metadata as m, PIL, numpy;"
                 "print(m.version('pillow'), m.version('numpy'))"], capture=True)
        if r.returncode == 0:
            py_ok, pver = True, r.stdout.strip().splitlines()[-1]
    add("venv (pillow numpy)", py_ok, pver, rel(VENV) if py_ok else "not installed")
    for name, c in CORES.items():
        ok = core_path(name).is_file() and stamp_ok(CORE_DIR / f".{name}.stamp", core_stamp(name))
        add(f"{name} libretro core", ok, c["commit"][:12] if ok else None, rel(core_path(name)) if ok else "not built")
    for exe, req, why in (("make", True, "game builds"), ("gcc", False, "setup: building Genesis Plus GX"),
                          ("g++", False, "setup: building Gearsystem"), ("uv", False, "setup: creating the venv")):
        p = shutil.which(exe)
        add(exe, bool(p), None, f"{p or 'missing'} ({why})", required=req)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": "sms", "ok": not missing, "tools": tools, "missing": missing,
                          "setup": "platforms/sms/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:42s} "
                  f"{t['version'] or '':34.34s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + " -> run: platforms/sms/kit setup")
    return 4 if missing else 0


def download(url, dest, want_sha, sibling=None):
    """Fetch url to dest unless dest (or a sibling kit's copy of the same pinned file) already has
    the pinned sha256. Every byte that ends up in dest is verified."""
    if dest.is_file() and sha256(dest) == want_sha:
        log(f"setup: reuse {dest.name} (sha256 ok)")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    if sibling and Path(sibling).is_file():
        shutil.copyfile(sibling, tmp)
        if sha256(tmp) == want_sha:
            tmp.rename(dest)
            log(f"setup: copied the verified {dest.name} from {rel(sibling)} (sha256 ok, no download)")
            return
        tmp.unlink()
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
    dest.parent.mkdir(parents=True, exist_ok=True)
    tops[0].rename(dest)
    tmp.rmdir()


def jobs():
    return str(max(1, min(6, (os.cpu_count() or 2) // 2)))


def setup_gbdk():
    if gbdk_ok():
        log(f"setup: reuse GBDK-2020 {GBDK['version']}")
        return
    tgz = CACHE / "dl" / "gbdk-linux64.tar.gz"
    download(GBDK["url"], tgz, GBDK["sha256"], sibling=GBDK_SIBLING_TGZ)
    extract_single(tgz, GBDK_DIR)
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


def setup_core(name):
    c = CORES[name]
    stamp = CORE_DIR / f".{name}.stamp"
    if core_path(name).is_file() and stamp_ok(stamp, core_stamp(name)):
        log(f"setup: reuse {name} libretro core {c['commit'][:12]}")
        return
    for exe in ("gcc", "g++", "make"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build the {name} libretro core", 4)
    tgz = CACHE / "dl" / f"{name}-{c['commit'][:12]}.tar.gz"
    download(c["url"], tgz, c["sha256"])
    src = CACHE / "src" / f"{name}-{c['commit'][:12]}"
    extract_single(tgz, src)
    log(f"setup: building the {c['title']} libretro core (a few minutes on a busy host)")
    r = run(["make", "-C", src / c["subdir"], *c["make"], "-j", jobs()], env=no_git_env(src), capture=True,
            timeout=3600)
    built = src / c["subdir"] / c["so"]
    if r.returncode or not built.is_file():
        raise KitError(f"{name} libretro build failed:\n" + r.stdout[-1500:])
    CORE_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(built, core_path(name))
    shutil.rmtree(src)                                   # keep only the core and the verified archive
    stamp.write_text(core_stamp(name) + "\n")
    log(f"setup: built {name} libretro core -> {rel(core_path(name))}")


def cmd_setup(a):
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        setup_gbdk()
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
        raise KitError(f"missing: {', '.join(missing)}. Run: platforms/sms/kit setup", 4)


# ---- games ------------------------------------------------------------------------------
def load_game(game_dir):
    g = Path(game_dir).resolve()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not an sms kit game)", 2)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", 2)
    if not isinstance(meta, dict) or meta.get("kit") != "sms":
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not 'sms'", 2)
    if not SLUG_RE.match(str(meta.get("slug", ""))):
        raise KitError(f"{meta_p}: bad slug {meta.get('slug')!r}", 2)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", 2)
    if not (g / "Makefile").is_file():
        raise KitError(f"{g}: no Makefile", 2)
    return g, meta


def pick_targets(a, meta, default_all=False):
    t = getattr(a, "target", None)
    if t in (None, ""):
        return list(TARGETS) if default_all else [meta["target"]]
    if t == "all":
        return list(TARGETS)
    if t not in TARGETS:
        raise KitError(f"unknown target {t!r} (have: {', '.join(TARGETS)}, all)", 2)
    return [t]


def make_args(meta):
    return [f"GBDK={GBDK_DIR}", f"PYTHON={VPY}", f"NAME={meta['slug']}"]


def artifact(g, meta, target):
    return g / "build" / "out" / f"{meta['slug']}.{target}"


def build_target(g, meta, target, quiet=False):
    argv = ["make", "-C", g, *make_args(meta), target]
    r = run(argv, capture=quiet, timeout=900)
    if r.returncode:
        if quiet:
            log(r.stdout[-3000:])
        raise KitError(f"build failed ({target}; see the make output above; budget problems are listed by "
                       "tools/levels.py and tools/tiles.py)", 1)
    rom = artifact(g, meta, target)
    checks, info = romcheck.check(rom.read_bytes(), target)
    bad = [c for c in checks if not c["ok"]]
    if bad:
        raise KitError(f"ROM check failed for {rom}: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
    budget_p = g / "build" / target / "budget.json"
    budget = json.loads(budget_p.read_text()) if budget_p.is_file() else {}
    return rom, argv, checks, info, budget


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
        raise KitError(f"unknown target {target!r} (have: {', '.join(TARGETS)})", 2)
    if recipe not in KIT["recipes"]:
        raise KitError(f"unknown recipe {recipe!r} (have: {', '.join(KIT['recipes'])})", 2)
    starter = KIT_DIR / "starters" / recipe
    rev, dirty = git_rev()
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(starter, dest, ignore=shutil.ignore_patterns("build", "dist", "preview", "__pycache__", "*.pyc",
                                                                 "config.mk"))
    meta = {"contract": 1, "slug": a.slug, "kit": "sms", "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(),
            "starter": {"kit": "sms", "path": f"starters/{recipe}", "version": rev, "dirty": dirty,
                        "update": "Diff platforms/sms/starters/" + recipe + " between this version and HEAD "
                                  "(git diff <version> HEAD -- platforms/sms/starters/" + recipe + "), "
                                  "apply what you want by hand, rebuild, rerun `kit test --target all`."}}
    (dest / "game.json").write_text(json.dumps(meta, indent=1) + "\n")
    (dest / "config.mk").write_text(f"# Written by `kit new`. Native builds read this; the kit passes the same value.\n"
                                    f"NAME = {a.slug}\n")
    for p in (dest / "README.md", dest / "PLAY-ME.md"):
        if p.is_file():
            p.write_text(p.read_text().replace("{{SLUG}}", a.slug))
    if all(t["ok"] for t in tool_status() if t["required"]):
        r = run(["make", "-C", dest, *make_args(meta), "gen"], capture=True)
        if r.returncode:
            log(r.stdout[-2000:])
            raise KitError("created, but regenerating sources failed (see above)")
        log("new: generated sources in build/gen/ (art, tiles, palettes, levels)")
    else:
        log("new: toolchain not installed, so generated sources were not regenerated (run kit setup, then build)")
    print(dest)
    return 0


def cmd_build(a):
    g, meta = load_game(a.game)
    targets = pick_targets(a, meta)
    require_tools()
    for t in targets:
        rom, _, _, info, budget = build_target(g, meta, t)
        print(rom)
        log(f"build: {rel(rom, g)} {info['bytes']} bytes sha256 {info['sha256']} ({info['region']}, checksum "
            f"{info['checksum']}; ROM used {budget.get('rom', {}).get('pct')}%)")
    return 0


def cmd_play(a):
    g, meta = load_game(a.game)
    for t in pick_targets(a, meta):
        dist = g / "dist" / f"{meta['slug']}.{t}"
        rom = dist if dist.is_file() else artifact(g, meta, t)
        state = "released" if dist.is_file() else ("built, not yet released" if rom.is_file() else "not built yet: run kit build")
        print(f"{TARGETS[t]['title']}: {rom} ({state})")
        print("  Play it in any Master System / Game Gear emulator, for example:")
        print(f"    retroarch -L genesis_plus_gx_libretro.so '{rom}'    gearsystem '{rom}'    emulicious '{rom}'")
        print("  Controls: D-pad walk/push, button 1 start/continue/retry, button 2 restart the level "
              "(GG Start / SMS Pause also start).")
        print("  Headless here: there is no display on this host, so nothing is launched.")
    return 0


# ---- test -------------------------------------------------------------------------------
RUN_MARK = ".sms-kit-run"


def prepare_out(out):
    out = Path(out)
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", 2)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text("scratch output of platforms/sms/kit; safe to delete\n")
    return out


def test_target(g, meta, target, out):
    rev, dirty = git_rev()
    t0 = time.time()
    scenarios, captures, commands = [], [], []
    rom, argv, checks, info, budget = build_target(g, meta, target, quiet=True)
    commands.append([rel(x) if isinstance(x, Path) else x for x in argv])
    scenarios.append({"name": "rom-header", "ok": True, "detail": "; ".join(f"{c['name']} {c['detail']}" for c in checks)})
    scenarios.append({"name": "budget", "ok": bool(budget.get("ok")),
                      "detail": f"ROM {budget.get('rom', {}).get('used')}/{budget.get('rom', {}).get('size')} bytes, "
                                f"RAM {budget.get('ram', {}).get('used')}/{budget.get('ram', {}).get('size')}, "
                                f"tiles {budget.get('tiles', {}).get('used')}/{budget.get('tiles', {}).get('size')}, "
                                f"palette {budget.get('palette', {})}"
                                + (f"; problems: {budget.get('problems')}" if budget.get("problems") else "")})
    noi = g / "build" / target / f"{meta['slug']}.noi"
    fields = g / "tests" / "dbgfields.txt"
    scripts = sorted((g / "tests" / "replays").glob("*.txt"))
    if not scripts:
        scenarios.append({"name": "replays", "ok": False, "detail": "no tests/replays/*.txt"})
    audio = []
    w, h = SCREEN[target]
    for s in scripts:
        for emu in EMUS:
            name = f"{s.stem}.{emu}"
            d = out / name
            argv = [VPY, "-I", HARNESS, "--rom", rom, "--noi", noi, "--fields", fields, "--script", s,
                    "--out", d, "--core", core_path(emu), "--target", target, "--json", d / "summary.json"]
            if s.stem == "play":
                argv.append("--wav")
            commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
            try:
                r = run(argv, capture=True, timeout=900)
                d.mkdir(parents=True, exist_ok=True)
                (d / "stdout.txt").write_text(r.stdout)
                sm = json.loads((d / "summary.json").read_text()) if (d / "summary.json").is_file() else None
            except subprocess.TimeoutExpired:
                sm = None
            if not sm:
                scenarios.append({"name": name, "ok": False, "detail": "harness did not finish (setup error or timeout)",
                                  "log": rel(d / "stdout.txt", g)})
                continue
            fails = "; ".join(f"line {f['line']}: {f['detail']}" for f in sm["fails"][:3])
            scenarios.append({"name": name, "ok": sm["ok"],
                              "detail": f"{sm['checks']} expects, {sm['frames']} frames on {sm['emu_version']}"
                                        + (f"; {fails}" if fails else ""),
                              "last_good_frame": rel(d / sm["last_good_frame"], g) if sm["last_good_frame"] else None,
                              "log": rel(d / "log.txt", g)})
            captures += [rel(d / c, g) for c in sm["captures"]]
            # Visual gate: every capture is the target's real screen size, none is blank, the
            # colours are the target's (sms: every pixel on the 2-bit-per-channel grid; gg: the
            # 12-bit palette is really in use, i.e. some colours the SMS cannot show), and the
            # 8-sprites-per-scanline limit held on every frame (measured from shadow OAM).
            stats = sm.get("capture_stats", {})
            blank = [c for c, st in stats.items() if st["colors"] < 3]
            wrong = [c for c, st in stats.items() if (st["w"], st["h"]) != (w, h)]
            offgrid = max((st["off_sms_grid"] for st in stats.values()), default=0)
            colour_ok = offgrid == 0 if target == "sms" else offgrid >= 4
            scenarios.append({"name": f"{name}.visual",
                              "ok": (not stats or (not blank and not wrong and colour_ok)) and sm["oam_max_line"] <= 8,
                              "detail": f"{len(stats)} captures at {w}x{h} (wrong size: {wrong or 'none'}), blank: "
                                        f"{blank or 'none'}; most colours off the SMS 6-bit grid in one capture: "
                                        f"{offgrid} (want {'0' if target == 'sms' else '>= 4: 12-bit GG colour in use'}); "
                                        f"at most {sm['oam_max_line']} sprites on one scanline (limit 8)"})
            audio.append((name, sm["audio_peak_max"], sm["audio_clip_samples"], sm["audio_samples"]))
    shots = [c for c in captures if c.endswith(".png") and "@3x" not in c and "fail_line" not in c]
    scenarios.append({"name": "captures", "ok": bool(shots),
                      "detail": f"{len(shots)} screenshots across the replays (a replay without shots is checked "
                                "for sprites per scanline only; at least one replay must take screenshots)"})
    # Audio gate: no run clips, and on each core the replays as a whole are audible. Specific
    # sounds are asserted inside the replays with `expect last_sfx` / `expect audio.peak`.
    loud = {emu: max((p for n, p, _, _ in audio if n.endswith("." + emu)), default=0) for emu in EMUS}
    audio_ok = bool(audio) and all(c == 0 for _, _, c, _ in audio) and all(v > 1000 for v in loud.values())
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": "PSG output per run (peak 0..32767 / samples at full scale): "
                                + ", ".join(f"{n} {p}/{c}" for n, p, c, _ in audio)
                                + f"; loudest per core {loud}; sound effects asserted in the replays"})
    ok = all(s["ok"] for s in scenarios)
    result = {
        "contract": 1, "kit": "sms", "target": target, "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact, captures and logs are relative to the game directory; game is relative to the repo root",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"gbdk-2020": GBDK["version"], **{f"{k}-libretro": v["commit"][:12] for k, v in CORES.items()}},
        "commands": commands,
        "artifact": {"path": rel(rom, g), "sha256": info["sha256"], "bytes": info["bytes"], "region": info["region"],
                     "checksum": info["checksum"], "size_code": info["size_code"]},
        "launch": f"Open {rel(rom, g)} in any {'Master System' if target == 'sms' else 'Game Gear'} emulator "
                  "(Genesis Plus GX, Gearsystem, Emulicious). D-pad, button 1 start/retry, button 2 restart level.",
        "scenarios": scenarios,
        "scope": (f"Real {target.upper()} ROM booted headless on two libretro cores (Genesis Plus GX and Gearsystem, "
                  "pinned source builds, no BIOS) with scripted pad input, read-only debug-block reads at the .noi "
                  "symbol _dbg, sprites per scanline from GBDK's shadow OAM every frame, screenshots checked for size, "
                  "blankness and the target's colour space, PSG output peaks and clipping. "
                  "Not covered: real hardware, PAL timing, the SMS BIOS boot path, Game Gear LCD ghosting."),
        "captures": captures,
        "audio": {"checked": True, "ok": audio_ok, "detail": f"{[(n, p, c) for n, p, c, _ in audio]}"},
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
    targets = pick_targets(a, meta)
    require_tools()
    worst = 0
    for t in targets:
        out = Path(a.out) if a.out and len(targets) == 1 else (Path(a.out) / t if a.out else g / "build" / "test" / t)
        out = prepare_out(out)
        res = test_target(g, meta, t, out)
        for s in res["scenarios"]:
            log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:170]}")
        n_ok = sum(s["ok"] for s in res["scenarios"])
        print(f"{'PASS' if res['ok'] else 'FAIL'} {meta['slug']} [{t}] {n_ok}/{len(res['scenarios'])} scenarios "
              f"-> {out / 'result.json'}")
        worst = worst or (0 if res["ok"] else 1)
    return worst


PREVIEW = ["title@3x.png", "level1_start@3x.png", "bump@3x.png", "caught@3x.png", "retry@3x.png", "pushed@3x.png",
           "level1_clear@3x.png", "level1_bonus@3x.png", "level2_start@3x.png", "restarted@3x.png",
           "timeout@3x.png", "level3_two@3x.png", "end@3x.png", "level1.gif"]
PREVIEW_FROM = ["play", "timeout", "full"]        # replays whose Genesis Plus GX captures feed preview/


def cmd_preview(a):
    g, meta = load_game(a.game)
    targets = pick_targets(a, meta, default_all=True)
    require_tools()
    pv = g / "preview"
    pv.mkdir(exist_ok=True)
    copied = []
    for t in targets:
        out = prepare_out(g / "build" / "preview-run" / t)
        res = test_target(g, meta, t, out)
        if not res["ok"]:
            raise KitError(f"preview: {t} test failed; previews not updated (see {out / 'result.json'})")
        for f in PREVIEW:
            src = next((out / f"{r}.gpgx" / f for r in PREVIEW_FROM if (out / f"{r}.gpgx" / f).is_file()), None)
            if src:
                dst = pv / f"{t}-{f.replace('@3x', '')}"
                shutil.copyfile(src, dst)
                copied.append(dst)
        contact = g / "build" / t / "contact.png"
        if contact.is_file():
            shutil.copyfile(contact, pv / f"{t}-art-contact.png")
            copied.append(pv / f"{t}-art-contact.png")
    for p in copied:
        print(p)
    return 0


def cmd_release(a):
    g, meta = load_game(a.game)
    targets = pick_targets(a, meta, default_all=True)
    require_tools()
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
                                    "scenarios": f"{sum(s['ok'] for s in results[t]['scenarios'])}/"
                                                 f"{len(results[t]['scenarios'])}"}
        print(dst)
    (dist / "RELEASE.json").write_text(json.dumps(rel_meta, indent=1) + "\n")
    return 0


# ---- selftest ---------------------------------------------------------------------------
def cmd_selftest(a):
    import selftest  # tools/selftest.py
    return selftest.main(a, sys.modules[__name__])


def main(argv=None):
    ap = argparse.ArgumentParser(prog="platforms/sms/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="install GBDK-2020, build the Genesis Plus GX and Gearsystem cores, make the venv")
    p = sub.add_parser("new", help="create a game from a starter")
    p.add_argument("dest")
    p.add_argument("--slug", required=True)
    p.add_argument("--target")
    p.add_argument("--recipe")
    for name, h in (("build", "build ROMs into GAME/build/out/"), ("play", "print how to play"),
                    ("test", "build, replay on two emulators, write result.json per target"),
                    ("preview", "captures into GAME/preview/ (default: both targets)"),
                    ("release", "gate, then copy verified ROMs to GAME/dist/ (default: both targets)")):
        p = sub.add_parser(name, help=h)
        p.add_argument("game")
        p.add_argument("--target", help="sms, gg or all (default: the game's target; preview/release: all)")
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
            log("run: ./gametime setup --kit sms   (or platforms/sms/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return 1


if __name__ == "__main__":
    sys.exit(main())
