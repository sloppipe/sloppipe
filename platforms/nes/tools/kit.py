"""NES kit (cc65, NROM): the `platforms/nes/kit` entry point.

Subcommands follow docs/KIT-CONTRACT.md: doctor, setup, new, build, play, test, preview, release,
selftest. Only `setup` downloads or builds anything. Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).
Runs on the host python3 (stdlib only); Pillow/numpy work happens in the kit venv via subprocesses.
One target, `nes` (NTSC, iNES mapper 0). Tests run every replay on two emulators: the FCEUmm and
Mesen libretro cores, both built from pinned sources by `setup`.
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

CACHE = Path(os.environ.get("NES_KIT_CACHE") or ROOT / ".cache" / "kits" / "nes")   # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")

# ---- pins (also in VERSIONS.md) -----------------------------------------------------------
CC65 = {"version": "2.19",
        "url": "https://github.com/cc65/cc65/archive/refs/tags/V2.19.tar.gz",
        "sha256": "157b8051aed7f534e5093471e734e7a95e509c577324099c3c81324ed9d0de77"}   # computed on first download
CORES = {
    "fceumm": {"commit": "fb919fb6fa881aaa6279b765d480220579e5c606", "date": "2026-11-22",
               "url": "https://github.com/libretro/libretro-fceumm/archive/fb919fb6fa881aaa6279b765d480220579e5c606.tar.gz",
               "sha256": "2e4c1dd61f20d5686d1dc6f7484ff7bad1e8140c5b17254b59c846e908f689a2",
               "make": ["-f", "Makefile.libretro"], "subdir": ".", "so": "fceumm_libretro.so"},
    "mesen": {"commit": "db07fcfce64cb09e95b4c61bff39d94c457eeddb", "date": "2026-11-25",
              "url": "https://github.com/libretro/Mesen/archive/db07fcfce64cb09e95b4c61bff39d94c457eeddb.tar.gz",
              "sha256": "3060a8dc05e27291a3c997a6f823c1969540e54eb7523489f5392a1b9f47a527",
              "make": [], "subdir": "Libretro", "so": "mesen_libretro.so"},
}
PY_PINS = ["pillow==13.0.0", "numpy==2.5.5"]
PYTHON_VERSION = "3.14"

CC65_DIR = CACHE / f"cc65-{CC65['version']}"
VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
CORE_DIR = CACHE / "cores"
HARNESS = KIT_DIR / "harness" / "replay.py"
EMUS = ("fceumm", "mesen")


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
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", "platforms/nes", ":!platforms/nes/status.json"],
            capture=True)   # status.json is the selftest's own output
    return rev, bool(d.stdout.strip()) if d.returncode == 0 else True


def core_path(name):
    return CORE_DIR / CORES[name]["so"]


def no_git_env(src):
    """Build env that keeps upstream Makefiles from stamping this repo's git revision: git may look
    inside the source tree but never climbs out of it (the ceiling is the tree's parent)."""
    env = dict(os.environ)
    env["GIT_CEILING_DIRECTORIES"] = str(Path(src).parent)
    return env


# ---- doctor / setup ---------------------------------------------------------------------
def tool_status():
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": ok, "detail": detail, "required": required})

    cc_ok = all((CC65_DIR / p).is_file() for p in ("bin/cc65", "bin/ca65", "bin/ld65", "lib/nes.lib")) \
        and stamp_ok(CACHE / ".cc65.stamp", CC65["sha256"])
    ver = None
    if cc_ok:
        r = run([CC65_DIR / "bin" / "cc65", "--version"], capture=True)
        ver = r.stdout.strip().splitlines()[0] if r.returncode == 0 and r.stdout.strip() else None
        cc_ok = ver is not None
    add("cc65 (cc65, ca65, ld65, nes.lib)", cc_ok, f"V{CC65['version']} ({ver})" if cc_ok else None,
        rel(CC65_DIR) if cc_ok else "not built")
    py_ok, pver = False, None
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PY_PINS)):
        r = run([VPY, "-I", "-c", "import importlib.metadata as m, PIL, numpy;"
                 "print(m.version('pillow'), m.version('numpy'))"], capture=True)
        if r.returncode == 0:
            py_ok, pver = True, r.stdout.strip().splitlines()[-1]
    add("venv (pillow numpy)", py_ok, pver, rel(VENV) if py_ok else "not installed")
    for name, c in CORES.items():
        ok = core_path(name).is_file() and stamp_ok(CORE_DIR / f".{name}.stamp", c["sha256"])
        add(f"{name} libretro core", ok, c["commit"][:12] if ok else None, rel(core_path(name)) if ok else "not built")
    for exe, req, why in (("make", True, "game builds"), ("gcc", False, "setup: building cc65 and FCEUmm"),
                          ("g++", False, "setup: building Mesen"), ("uv", False, "setup: creating the venv")):
        p = shutil.which(exe)
        add(exe, bool(p), None, f"{p or 'missing'} ({why})", required=req)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": "nes", "ok": not missing, "tools": tools, "missing": missing,
                          "setup": "platforms/nes/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:34s} "
                  f"{t['version'] or '':40.40s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + " -> run: platforms/nes/kit setup")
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
    """Extract a GitHub source archive (one top-level dir) so its contents land in dest."""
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


def setup_cc65():
    if all((CC65_DIR / p).is_file() for p in ("bin/cc65", "lib/nes.lib")) and stamp_ok(CACHE / ".cc65.stamp", CC65["sha256"]):
        log(f"setup: reuse cc65 V{CC65['version']}")
        return
    for exe in ("gcc", "make"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build cc65", 4)
    tgz = CACHE / "dl" / f"cc65-V{CC65['version']}.tar.gz"
    download(CC65["url"], tgz, CC65["sha256"])
    extract_single(tgz, CC65_DIR)
    env = no_git_env(CC65_DIR)
    r = run(["make", "-C", CC65_DIR, "-j", jobs(), "bin"], env=env, capture=True, timeout=1800)
    if r.returncode:
        raise KitError("cc65 build (make bin) failed:\n" + r.stdout[-1500:])
    r = run(["make", "-C", CC65_DIR, "-j", jobs(), "lib", "TARGETS=nes"], env=env, capture=True, timeout=1800)
    if r.returncode or not (CC65_DIR / "lib" / "nes.lib").is_file():
        raise KitError("cc65 runtime library (make lib TARGETS=nes) failed:\n" + r.stdout[-1500:])
    (CACHE / ".cc65.stamp").write_text(CC65["sha256"] + "\n")
    log(f"setup: built cc65 V{CC65['version']} -> {rel(CC65_DIR)}")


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
        log(f"setup: reuse {name} libretro core {c['commit'][:12]}")
        return
    for exe in ("gcc", "g++", "make"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build the {name} libretro core", 4)
    tgz = CACHE / "dl" / f"{name}-{c['commit'][:12]}.tar.gz"
    download(c["url"], tgz, c["sha256"])
    src = CACHE / "src" / f"{name}-{c['commit'][:12]}"
    extract_single(tgz, src)
    log(f"setup: building {name} libretro core (Mesen takes a minute or two)")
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
        setup_cc65()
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
        raise KitError(f"missing: {', '.join(missing)}. Run: platforms/nes/kit setup", 4)


# ---- games ------------------------------------------------------------------------------
def load_game(game_dir):
    g = Path(game_dir).resolve()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not a nes kit game)", 2)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", 2)
    if not isinstance(meta, dict) or meta.get("kit") != "nes":
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not 'nes'", 2)
    if not SLUG_RE.match(str(meta.get("slug", ""))):
        raise KitError(f"{meta_p}: bad slug {meta.get('slug')!r}", 2)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", 2)
    if not (g / "Makefile").is_file():
        raise KitError(f"{g}: no Makefile", 2)
    return g, meta


def check_target(a):
    t = getattr(a, "target", None)
    if t not in (None, "", "nes", "all"):
        raise KitError(f"unknown target {t!r} (this kit has one: nes)", 2)
    return "nes"


def make_args(meta):
    return [f"CC65={CC65_DIR}", f"PYTHON={VPY}", f"NAME={meta['slug']}"]


def artifact(g, meta):
    return g / "build" / "out" / f"{meta['slug']}.nes"


def build(g, meta, quiet=False):
    argv = ["make", "-C", g, *make_args(meta)]
    r = run(argv, capture=quiet, timeout=600)
    if r.returncode:
        if quiet:
            log(r.stdout[-3000:])
        raise KitError("build failed (see the make output above; budget problems are listed by tools/budget.py)", 1)
    rom = artifact(g, meta)
    checks, info = romcheck.check(rom.read_bytes())
    bad = [c for c in checks if not c["ok"]]
    if bad:
        raise KitError(f"ROM check failed for {rom}: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
    budget_p = g / "build" / "gen" / "budget.json"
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
        raise KitError(f"unknown target {target!r}", 2)
    if recipe not in KIT["recipes"]:
        raise KitError(f"unknown recipe {recipe!r} (have: {', '.join(KIT['recipes'])})", 2)
    starter = KIT_DIR / "starters" / recipe
    rev, dirty = git_rev()
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(starter, dest, ignore=shutil.ignore_patterns("build", "dist", "preview", "__pycache__", "*.pyc",
                                                                 "config.mk"))
    meta = {"contract": 1, "slug": a.slug, "kit": "nes", "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(),
            "starter": {"kit": "nes", "path": f"starters/{recipe}", "version": rev, "dirty": dirty,
                        "update": "Diff platforms/nes/starters/" + recipe + " between this version and HEAD "
                                  "(git diff <version> HEAD -- platforms/nes/starters/" + recipe + "), "
                                  "apply what you want by hand, rebuild, rerun `kit test`."}}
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
        log("new: generated sources in build/gen/ (art, CHR, levels)")
    else:
        log("new: toolchain not installed, so generated sources were not regenerated (run kit setup, then build)")
    print(dest)
    return 0


def cmd_build(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    rom, _, _, info, budget = build(g, meta)
    print(rom)
    log(f"build: {rel(rom, g)} {info['bytes']} bytes sha256 {info['sha256']} (mapper {info['mapper']}, "
        f"PRG {info['prg_kib']} KiB, CHR {info['chr_kib']} KiB, {info['mirroring']} mirroring; "
        f"PRG used {budget.get('prg', {}).get('pct')}%)")
    return 0


def cmd_play(a):
    g, meta = load_game(a.game)
    check_target(a)
    dist = g / "dist" / f"{meta['slug']}.nes"
    rom = dist if dist.is_file() else artifact(g, meta)
    state = "released" if dist.is_file() else ("built, not yet released" if rom.is_file() else "not built yet: run kit build")
    print(f"{TARGETS['nes']['title']}: {rom} ({state})")
    print("  Play it in any NES emulator, for example:")
    print(f"    mesen '{rom}'     fceux '{rom}'     retroarch -L <nes core> '{rom}'   or a browser NES emulator")
    print("  Controls: D-pad left/right run, A jump (hold for height), SELECT restart level, START start/skip.")
    print("  Headless here: there is no display on this host, so nothing is launched.")
    return 0


# ---- test -------------------------------------------------------------------------------
RUN_MARK = ".nes-kit-run"


def prepare_out(out):
    out = Path(out)
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", 2)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text("scratch output of platforms/nes/kit; safe to delete\n")
    return out


def test_game(g, meta, out):
    rev, dirty = git_rev()
    t0 = time.time()
    scenarios, captures, commands = [], [], []
    rom, argv, checks, info, budget = build(g, meta, quiet=True)
    commands.append([rel(x) if isinstance(x, Path) else x for x in argv])
    scenarios.append({"name": "rom-header", "ok": True, "detail": "; ".join(f"{c['name']} {c['detail']}" for c in checks)})
    scenarios.append({"name": "nes-budget", "ok": bool(budget.get("ok")),
                      "detail": f"PRG {budget.get('prg', {}).get('used')}/{budget.get('prg', {}).get('size')} bytes, "
                                f"RAM {budget.get('ram', {}).get('used')}/{budget.get('ram', {}).get('size')}, "
                                f"CHR {budget.get('chr', {}).get('bg_tiles')}+{budget.get('chr', {}).get('spr_tiles')} tiles, "
                                f"palettes {budget.get('palettes', {}).get('bg')}+{budget.get('palettes', {}).get('spr')}, "
                                f"attribute areas checked on title + {len(budget.get('levels', []))} levels, "
                                f"static worst sprites/line {budget.get('sprites_per_line_worst')}"
                                + (f"; problems: {budget.get('problems')}" if budget.get("problems") else "")})
    labels = g / "build" / f"{meta['slug']}.labels"
    fields = g / "tests" / "dbgfields.txt"
    scripts = sorted((g / "tests" / "replays").glob("*.txt"))
    if not scripts:
        scenarios.append({"name": "replays", "ok": False, "detail": "no tests/replays/*.txt"})
    audio = []
    for s in scripts:
        for emu in EMUS:
            name = f"{s.stem}.{emu}"
            d = out / name
            argv = [VPY, "-I", HARNESS, "--rom", rom, "--labels", labels, "--fields", fields, "--script", s,
                    "--out", d, "--core", core_path(emu), "--json", d / "summary.json"]
            if s.stem == "play":
                argv.append("--wav")
            commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
            try:
                r = run(argv, capture=True, timeout=600)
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
            # Visual gate: captures exist and none is blank. NES gate: never more than 8 sprites on a line.
            stats = sm.get("capture_stats", {})
            blank = [c for c, st in stats.items() if st["colors"] < 3]
            scenarios.append({"name": f"{name}.visual", "ok": bool(stats) and not blank and sm["oam_max_line"] <= 8,
                              "detail": f"{len(stats)} captures, blank: {blank or 'none'}; at most "
                                        f"{sm['oam_max_line']} sprites on one scanline (limit 8, measured every frame "
                                        f"from shadow OAM)"})
            audio.append((name, sm["audio_peak_max"], sm["audio_clip_samples"], sm["audio_samples"]))
    # Audio gate: no run clips, and on each core the replays as a whole are audible. Short replays
    # may legitimately stay silent (the title has no music); specific sounds are asserted inside
    # the replays with `expect audio.peak` and `expect last_sfx`.
    loud = {emu: max((p for n, p, _, _ in audio if n.endswith("." + emu)), default=0) for emu in EMUS}
    audio_ok = bool(audio) and all(c == 0 for _, _, c, _ in audio) and all(v > 1000 for v in loud.values())
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": "APU output per run (peak 0..32767 / samples at full scale): "
                                + ", ".join(f"{n} {p}/{c}" for n, p, c, _ in audio)
                                + f"; loudest per core {loud}; sound effects asserted in the replays"})
    ok = all(s["ok"] for s in scenarios)
    result = {
        "contract": 1, "kit": "nes", "target": "nes", "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact, captures and logs are relative to the game directory; game is relative to the repo root",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"cc65": CC65["version"], **{f"{k}-libretro": v["commit"][:12] for k, v in CORES.items()}},
        "commands": commands,
        "artifact": {"path": rel(rom, g), "sha256": info["sha256"], "bytes": info["bytes"], "mapper": info["mapper"],
                     "prg_kib": info["prg_kib"], "chr_kib": info["chr_kib"], "mirroring": info["mirroring"]},
        "launch": f"Open {rel(rom, g)} in any NES emulator (Mesen, FCEUX, Nestopia). D-pad run, A jump, SELECT restart, START.",
        "scenarios": scenarios,
        "scope": ("Real iNES ROM booted headless on two libretro cores (FCEUmm and Mesen, pinned source builds) with "
                  "scripted pad input, read-only debug-block reads at the ld65 label _dbg, sprites-per-scanline from "
                  "shadow OAM every frame, screenshots checked for blankness, APU output peaks and clipping. "
                  "Not covered: real hardware, PAL timing, a CRT's overscan (captures show all 240 lines)."),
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
    check_target(a)
    require_tools()
    out = prepare_out(Path(a.out) if a.out else g / "build" / "test" / "nes")
    res = test_game(g, meta, out)
    for s in res["scenarios"]:
        log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:170]}")
    n_ok = sum(s["ok"] for s in res["scenarios"])
    print(f"{'PASS' if res['ok'] else 'FAIL'} {meta['slug']} [nes] {n_ok}/{len(res['scenarios'])} scenarios -> {out / 'result.json'}")
    return 0 if res["ok"] else 1


PREVIEW = ["title@3x.png", "level1_start@3x.png", "on_ledge@3x.png", "thorns_death@3x.png", "level1_clear@3x.png",
           "level2_start@3x.png", "level2_clear@3x.png", "end@3x.png", "level1.gif"]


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
        d = out / f"play.{emu}"
        for f in PREVIEW:
            if (d / f).is_file():
                dst = pv / f"{emu}-{f.replace('@3x', '')}"
                shutil.copyfile(d / f, dst)
                copied.append(dst)
    contact = g / "build" / "gen" / "contact.png"
    if contact.is_file():
        shutil.copyfile(contact, pv / "art-contact.png")
        copied.append(pv / "art-contact.png")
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
                "source": res["source"], "artifacts": {"nes": {
                    "path": rel(dst, g), "sha256": res["artifact"]["sha256"],
                    "scenarios": f"{sum(s['ok'] for s in res['scenarios'])}/{len(res['scenarios'])}"}}}
    (dist / "RELEASE.json").write_text(json.dumps(rel_meta, indent=1) + "\n")
    print(dst)
    return 0


# ---- selftest ---------------------------------------------------------------------------
def cmd_selftest(a):
    import selftest  # tools/selftest.py
    return selftest.main(a, sys.modules[__name__])


def main(argv=None):
    ap = argparse.ArgumentParser(prog="platforms/nes/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="build cc65, the FCEUmm and Mesen cores and the venv into .cache/kits/nes")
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
        p.add_argument("--target", help="nes (the only target)")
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
            log("run: ./gametime setup --kit nes   (or platforms/nes/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return 1


if __name__ == "__main__":
    sys.exit(main())
