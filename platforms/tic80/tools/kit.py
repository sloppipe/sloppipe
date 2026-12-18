"""TIC-80 kit: the `platforms/tic80/kit` entry point.

Subcommands follow docs/KIT-CONTRACT.md: doctor, setup, new, build, play, test, preview, release,
selftest. Only `setup` downloads or builds anything. Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).
Runs on the host python3 (stdlib only); Pillow/numpy work happens in the kit venv via subprocesses.
One target, `tic80`: a .tic cart for TIC-80 1.4. The editable source is the game's `cart.lua`, a
TIC-80 text cart (Lua code plus TILES/WAVES/SFX/PATTERNS/TRACKS sections). `prj2cart` (TIC-80's
own converter, compiled by `setup` against the same core) packs it into the .tic; tests boot that
.tic in the TIC-80 libretro core built from the same pinned source.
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
import cartcheck  # noqa: E402  (our own module next to this file)

CACHE = Path(os.environ.get("TIC80_KIT_CACHE") or ROOT / ".cache" / "kits" / "tic80")   # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")

# ---- pins (also in VERSIONS.md) -----------------------------------------------------------
TIC80 = {"version": "1.4.1", "commit": "b3dbd597eecfe6742f64001c2fe5ba6c1afe55d9", "date": "2026-10-27",
         "url": "https://github.com/nesbox/TIC-80/archive/b3dbd597eecfe6742f64001c2fe5ba6c1afe55d9.tar.gz",
         "sha256": "d5d95c1e591602ce9574d363fadaab60cc5433e368c07a1745a288040c21e569"}
# Submodules a Lua-only static build needs, at the commits the v1.4.1 tree pins (vendor/ gitlinks).
SUBMODULES = {
    "lua": ("lua/lua", "75ea9ccbea7c4886f30da147fb67b693b2624c26",
            "9f2f625653b8a6ce9e4489385370256831e71fe2fc15801d9b738aadde45e98d"),
    "blip-buf": ("nesbox/blip-buf", "330226d9b55ecbeea644e17b5e0f096a165ca07e",
                 "e86870ecb4b7c3feac6afbf5ddd0aff809e14b2d16d9bde251b712fd4ecd6d99"),
    "zlib": ("madler/zlib", "51b7f2abdade71cd9bb0e7a373ef2610ec6f9daf",
             "d9e270d46252734aa49770fbc544125391617956266f220bd63216c834f3a522"),
    "zip": ("kuba--/zip", "296ff2421b6bdb82575dd943fb8b5d7d5d443903",
            "62d9fde7c175654d9d10f76460aae441b355b37cbec2263ef63dc9d149449269"),
    "giflib": ("nesbox/giflib", "1aa11b06d0025eda77b56aec8254130654d4397b",
               "0061d8b362e1edce6d47c2cf6df218c3d7d4494bacae98d2f0552b8bb1ebc319"),
    "libpng": ("glennrp/libpng", "ed217e3e601d8e462f7fd1e04bed43ac42212429",
               "3179215477e554acc3630b8a508488ade049a359c75253e377e136add1252c9d"),
    "argparse": ("cofyc/argparse", "0d5f5d0745df14a3f373f7eed85bf524714f4524",
                 "b14cfe4b95a4cd1cf148eeecf0dba94ebf5b4312de12f5f5254e7040017477f1"),
    "jsmn": ("zserge/jsmn", "25647e692c7906b96ffd2b05ca54c097948e879c",
             "02ac62537ea34ee33b55efa41a832b78086548715298a454b6f304e29a7c9d43"),
    "naett": ("erkkah/naett", "5f695cfa9fcbf30668a4d3ac4b4abf1cd89a1302",
              "65b68d645290ecd7478747d52feebf73b390021137a10897cc2a692bf6446afe"),
}
CMAKE_FLAGS = ["-G", "Ninja", "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SOKOL=OFF", "-DBUILD_SDL=OFF",
               "-DBUILD_LIBRETRO=ON", "-DBUILD_STATIC=ON", "-DBUILD_WITH_ALL=OFF", "-DBUILD_WITH_LUA=ON",
               "-DBUILD_EDITORS=OFF", "-DBUILD_SURF=OFF", "-DBUILD_PLAYER=OFF"]
PY_PINS = ["pillow==13.0.0", "numpy==2.5.5", "cmake==4.5.1", "ninja==1.13.2"]
PYTHON_VERSION = "3.14"
# Bug fixes applied to the pinned source before building (unified diffs, `patch -p1`); see VERSIONS.md.
PATCHES = sorted((KIT_DIR / "patches").glob("*.patch"))
BUILD_ID = hashlib.sha256(json.dumps([TIC80, SUBMODULES, CMAKE_FLAGS, "tools-v1",
                                      [hashlib.sha256(p.read_bytes()).hexdigest() for p in PATCHES]]).encode()
                          ).hexdigest()[:16]

VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
BIN = CACHE / "bin"
CORE = BIN / "tic80_libretro.so"
PRJ2CART = BIN / "prj2cart"
CART2PRJ = BIN / "cart2prj"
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
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", "platforms/tic80", ":!platforms/tic80/status.json"],
            capture=True)   # status.json is the selftest's own output
    return rev, bool(d.stdout.strip()) if d.returncode == 0 else True


# ---- doctor / setup ---------------------------------------------------------------------
def tool_status():
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": ok, "detail": detail, "required": required})

    py_ok, pver = False, None
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PY_PINS)):
        r = run([VPY, "-I", "-c", "import importlib.metadata as m, PIL, numpy;"
                 "print(*(m.version(x) for x in ('pillow', 'numpy', 'cmake', 'ninja')))"], capture=True)
        if r.returncode == 0:
            py_ok, pver = True, r.stdout.strip().splitlines()[-1]
    add("venv (pillow numpy cmake ninja)", py_ok, pver, rel(VENV) if py_ok else "not installed")
    built = all(p.is_file() for p in (CORE, PRJ2CART, CART2PRJ)) and stamp_ok(CACHE / ".tic80.stamp", BUILD_ID)
    for name, p in (("TIC-80 libretro core", CORE), ("prj2cart (text cart -> .tic)", PRJ2CART),
                    ("cart2prj (.tic -> text cart)", CART2PRJ)):
        add(name, built and p.is_file(), f"{TIC80['version']} ({TIC80['commit'][:12]})" if built else None,
            rel(p) if built else "not built")
    for exe, req, why in (("gcc", False, "setup: building TIC-80"), ("patch", False, "setup: kit bug-fix patches"),
                          ("uv", False, "setup: creating the venv")):
        p = shutil.which(exe)
        add(exe, bool(p), None, f"{p or 'missing'} ({why})", required=req)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": "tic80", "ok": not missing, "tools": tools, "missing": missing,
                          "setup": "platforms/tic80/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:34s} "
                  f"{t['version'] or '':40.40s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + " -> run: platforms/tic80/kit setup")
    return 4 if missing else 0


def download(url, dest, want_sha):
    if dest.is_file() and sha256(dest) == want_sha:
        return False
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
    return True


def extract_into(tgz, dest):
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
    dest.parent.mkdir(parents=True, exist_ok=True)
    tops[0].rename(dest)
    tmp.rmdir()


def jobs():
    return str(max(1, min(6, (os.cpu_count() or 2) // 2)))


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


def setup_tic80():
    if all(p.is_file() for p in (CORE, PRJ2CART, CART2PRJ)) and stamp_ok(CACHE / ".tic80.stamp", BUILD_ID):
        log(f"setup: reuse TIC-80 {TIC80['version']} core + tools")
        return
    for exe in ("gcc", "g++", "patch"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to build TIC-80", 4)
    dl = CACHE / "dl"
    download(TIC80["url"], dl / f"tic80-{TIC80['commit'][:12]}.tar.gz", TIC80["sha256"])
    src = CACHE / "src" / f"tic80-{TIC80['commit'][:12]}"
    extract_into(dl / f"tic80-{TIC80['commit'][:12]}.tar.gz", src)
    for name, (repo, commit, sha) in SUBMODULES.items():
        tgz = dl / f"{name}-{commit[:12]}.tar.gz"
        download(f"https://github.com/{repo}/archive/{commit}.tar.gz", tgz, sha)
        vend = src / "vendor" / name
        if vend.exists():
            shutil.rmtree(vend)
        extract_into(tgz, vend)
    for pf in PATCHES:
        r = run(["patch", "-p1", "--forward", "--batch", "-d", src, "-i", pf], capture=True, timeout=60)
        if r.returncode:
            raise KitError(f"patch {pf.name} does not apply to TIC-80 {TIC80['version']}:\n{r.stdout[-800:]}")
        log(f"setup: applied {pf.name}")
    build = CACHE / "src" / "build"
    if build.exists():
        shutil.rmtree(build)
    env = dict(os.environ)
    env["PATH"] = f"{VENV / 'bin'}{os.pathsep}{env.get('PATH', '')}"
    env["GIT_CEILING_DIRECTORIES"] = str(src.parent)   # never let CMake's git calls see this repo
    log("setup: configuring TIC-80 (Lua only, static, libretro core; ~1 min to build)")
    r = run([VENV / "bin" / "cmake", "-S", src, "-B", build, *CMAKE_FLAGS], env=env, capture=True, timeout=600)
    if r.returncode:
        raise KitError("TIC-80 cmake configure failed:\n" + r.stdout[-2000:])
    r = run([VENV / "bin" / "ninja", "-C", build, "-j", jobs(), "tic80_libretro"], env=env, capture=True, timeout=3600)
    if r.returncode or not (build / "bin" / "tic80_libretro.so").is_file():
        raise KitError("TIC-80 libretro build failed:\n" + r.stdout[-2000:])
    # prj2cart/cart2prj: upstream's BUILD_TOOLS insists on every language (so a multi-language tool
    # never writes a code-only cart); against this Lua-only core they convert Lua carts, which
    # `kit build` then verifies chunk by chunk (tools/cartcheck.py).
    lib = build / "lib"
    libs = [lib / f"lib{n}.a" for n in ("tic80core", "luaapi", "lua", "png", "zlib", "blipbuf", "giflib")]
    BIN.mkdir(parents=True, exist_ok=True)
    for tool in ("prj2cart", "cart2prj"):
        out = build / "bin" / tool
        r = run(["gcc", "-O2", "-DTIC_RUNTIME_STATIC", "-DTIC_BUILD_WITH_LUA=1", "-DBUILD_DEPRECATED",
                 "-I", src / "src", "-I", src / "include", "-I", build, "-I", src / "vendor" / "zlib",
                 "-o", out, src / "build" / "tools" / f"{tool}.c", src / "src" / "studio" / "project.c",
                 "-Wl,--start-group", *libs, "-Wl,--end-group", "-lm", "-ldl"], capture=True, timeout=600)
        if r.returncode or not out.is_file():
            raise KitError(f"compiling {tool} failed:\n" + r.stdout[-2000:])
    for f in ("tic80_libretro.so", "prj2cart", "cart2prj"):
        shutil.copy2(build / "bin" / f, BIN / f)
    shutil.rmtree(CACHE / "src")                         # keep only the binaries and the verified archives
    (CACHE / ".tic80.stamp").write_text(BUILD_ID + "\n")
    log(f"setup: built TIC-80 {TIC80['version']} core + prj2cart + cart2prj -> {rel(BIN)}")


def cmd_setup(a):
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        setup_venv()
        setup_tic80()
    except OSError as e:
        raise KitError(f"setup failed (network or disk): {e}")
    return cmd_doctor(argparse.Namespace(json=False))


def require_tools():
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if missing:
        raise KitError(f"missing: {', '.join(missing)}. Run: platforms/tic80/kit setup", 4)


# ---- games ------------------------------------------------------------------------------
def load_game(game_dir):
    g = Path(game_dir).resolve()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not a tic80 kit game)", 2)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", 2)
    if not isinstance(meta, dict) or meta.get("kit") != "tic80":
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not 'tic80'", 2)
    if not SLUG_RE.match(str(meta.get("slug", ""))):
        raise KitError(f"{meta_p}: bad slug {meta.get('slug')!r}", 2)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", 2)
    if not (g / "cart.lua").is_file():
        raise KitError(f"{g}: no cart.lua (the editable TIC-80 text cart)", 2)
    return g, meta


def check_target(a):
    t = getattr(a, "target", None)
    if t not in (None, "", "tic80", "all"):
        raise KitError(f"unknown target {t!r} (this kit has one: tic80)", 2)
    return "tic80"


def artifact(g, meta):
    return g / "build" / f"{meta['slug']}.tic"


def build(g, meta):
    """cart.lua -> build/<slug>.tic, with source and artifact checks. Returns (path, argv, checks, info)."""
    src_text = (g / "cart.lua").read_text()
    fields = g / "tests" / "dbgfields.txt"
    checks = cartcheck.check_source(src_text, fields if fields.is_file() else None)
    bad = [c for c in checks if not c["ok"]]
    if bad:
        raise KitError("source cart check failed: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
    out = artifact(g, meta)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_suffix(".tic.part")
    argv = [PRJ2CART, g / "cart.lua", tmp]
    r = run(argv, capture=True, timeout=120)
    if r.returncode or not tmp.is_file():
        raise KitError(f"prj2cart failed: {r.stdout.strip()[-800:]}")
    data = tmp.read_bytes()
    tchecks, info = cartcheck.check_tic(data, src_text)
    # Round trip through TIC-80's own reader: the .tic must expand back to the same text cart.
    rt = out.with_suffix(".roundtrip.lua")
    r = run([CART2PRJ, tmp, rt], capture=True, timeout=120)
    same = r.returncode == 0 and rt.is_file() and sorted(filter(None, rt.read_text().split("\n"))) == \
        sorted(filter(None, src_text.split("\n")))
    tchecks.append({"name": "tic-roundtrip", "ok": same,
                    "detail": "cart2prj(.tic) has the same lines as cart.lua" if same
                    else f"cart2prj output differs from cart.lua (see {rel(rt, g)})"})
    if same:
        rt.unlink()
    checks += tchecks
    bad = [c for c in tchecks if not c["ok"]]
    if bad:
        tmp.unlink()
        raise KitError(f"cart check failed for {out.name}: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
    tmp.replace(out)
    return out, argv, checks, info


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
    meta = {"contract": 1, "slug": a.slug, "kit": "tic80", "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(),
            "starter": {"kit": "tic80", "path": f"starters/{recipe}", "version": rev, "dirty": dirty,
                        "update": "Diff platforms/tic80/starters/" + recipe + " between this version and HEAD "
                                  "(git diff <version> HEAD -- platforms/tic80/starters/" + recipe + "), "
                                  "apply what you want by hand, rebuild, rerun `kit test`."}}
    (dest / "game.json").write_text(json.dumps(meta, indent=1) + "\n")
    for p in (dest / "README.md", dest / "PLAY-ME.md"):
        if p.is_file():
            p.write_text(p.read_text().replace("{{SLUG}}", a.slug))
    log("new: nothing to generate (cart.lua is the whole source); run kit build")
    print(dest)
    return 0


def cmd_build(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    out, _, _, info = build(g, meta)
    print(out)
    log(f"build: {rel(out, g)} {info['bytes']} bytes sha256 {info['sha256']} ({', '.join(info['chunks'])})")
    return 0


def cmd_play(a):
    g, meta = load_game(a.game)
    check_target(a)
    dist = g / "dist" / f"{meta['slug']}.tic"
    cart = dist if dist.is_file() else artifact(g, meta)
    state = "released" if dist.is_file() else ("built, not yet released" if cart.is_file() else "not built yet: run kit build")
    print(f"{TARGETS['tic80']['title']}: {cart} ({state})")
    print("  Play it in TIC-80 1.4 (https://tic80.com, MIT; Linux/Windows/macOS/Android builds):")
    print(f"    tic80 --skip '{cart}'          # or drag the .tic onto the TIC-80 window")
    print(f"    retroarch -L <tic80_libretro.so> '{cart}'")
    print(f"  Edit it in TIC-80 itself: tic80 --fs '{g}' then `load cart.lua` (code, sprite, sfx and music editors;")
    print("  `save` writes the text cart back).")
    print("  Controls: arrows move, Z (A) start / dash / retry.")
    print("  Headless here: there is no display on this host, so nothing is launched.")
    return 0


# ---- test -------------------------------------------------------------------------------
RUN_MARK = ".tic80-kit-run"


def prepare_out(out):
    out = Path(out)
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", 2)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text("scratch output of platforms/tic80/kit; safe to delete\n")
    return out


def run_replay(cart, fields, script, d, wav=False):
    argv = [VPY, "-I", HARNESS, "--cart", cart, "--fields", fields, "--script", script,
            "--out", d, "--core", CORE, "--json", d / "summary.json"]
    if wav:
        argv.append("--wav")
    try:
        r = run(argv, capture=True, timeout=900)
        d.mkdir(parents=True, exist_ok=True)
        (d / "stdout.txt").write_text(r.stdout)
        sm = json.loads((d / "summary.json").read_text()) if (d / "summary.json").is_file() else None
    except subprocess.TimeoutExpired:
        sm = None
    return argv, sm


def test_game(g, meta, out):
    rev, dirty = git_rev()
    t0 = time.time()
    scenarios, captures, commands = [], [], []
    cart, argv, checks, info = build(g, meta)
    commands.append([rel(x) if isinstance(x, Path) else x for x in argv])
    scenarios.append({"name": "cart", "ok": True, "detail": "; ".join(f"{c['name']}: {c['detail']}" for c in checks)})
    fields = g / "tests" / "dbgfields.txt"
    scripts = sorted((g / "tests" / "replays").glob("*.txt"))
    if not scripts:
        scenarios.append({"name": "replays", "ok": False, "detail": "no tests/replays/*.txt"})
    audio, digests = [], {}
    for s in scripts:
        d = out / s.stem
        argv, sm = run_replay(cart, fields, s, d, wav=s.stem == "play")
        commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
        if not sm:
            scenarios.append({"name": s.stem, "ok": False, "detail": "harness did not finish (setup error or timeout)",
                              "log": rel(d / "stdout.txt", g)})
            continue
        digests[s.stem] = sm["digest"]
        fails = "; ".join(f"line {f['line']}: {f['detail']}" for f in sm["fails"][:3])
        scenarios.append({"name": s.stem, "ok": sm["ok"],
                          "detail": f"{sm['checks']} expects, {sm['frames']} frames on {sm['emu_version']}"
                                    + (f"; {fails}" if fails else ""),
                          "last_good_frame": rel(d / sm["last_good_frame"], g) if sm["last_good_frame"] else None,
                          "log": rel(d / "log.txt", g)})
        captures += [rel(d / c, g) for c in sm["captures"]]
        stats = sm.get("capture_stats", {})
        blank = [c for c, st in stats.items() if st["colors"] < 3]
        wrong = [c for c, st in stats.items() if st["size"] != [240, 136]]
        scenarios.append({"name": f"{s.stem}.visual", "ok": bool(stats) and not blank and not wrong,
                          "detail": f"{len(stats)} captures at 240x136, blank: {blank or 'none'}"
                                    + (f", wrong size: {wrong}" if wrong else "")})
        audio.append((s.stem, sm["audio_peak_max"], sm["audio_clip_samples"]))
    # Determinism: the play replay again on a fresh core must give the same run digest (every
    # frame's picture, audio samples and debug block).
    if "play" in digests:
        d = out / "play.rerun"
        argv, sm = run_replay(cart, fields, g / "tests" / "replays" / "play.txt", d)
        commands.append([rel(x) if isinstance(x, Path) else str(x) for x in argv])
        same = bool(sm) and sm["digest"] == digests["play"]
        scenarios.append({"name": "determinism", "ok": same,
                          "detail": f"play replay run twice: digest {digests['play'][:16]} vs "
                                    f"{(sm or {}).get('digest', 'none')[:16]} over {(sm or {}).get('frames')} frames "
                                    "(picture + audio + debug block per frame)"})
    loud = max((p for _, p, _ in audio), default=0)
    audio_ok = bool(audio) and all(c == 0 for _, _, c in audio) and loud > 1000
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": "output per run (peak 0..32767 / samples at full scale): "
                                + ", ".join(f"{n} {p}/{c}" for n, p, c in audio)
                                + "; sound effects asserted by id in the replays (last_sfx)"})
    ok = all(s["ok"] for s in scenarios)
    result = {
        "contract": 1, "kit": "tic80", "target": "tic80", "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact, captures and logs are relative to the game directory; game is relative to the repo root",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"tic80": f"{TIC80['version']} ({TIC80['commit'][:12]})", "tic80-libretro": TIC80["version"],
                  "prj2cart": TIC80["version"]},
        "commands": commands,
        "artifact": {"path": rel(cart, g), "sha256": info["sha256"], "bytes": info["bytes"], "chunks": info["chunks"]},
        "launch": f"Open {rel(cart, g)} in TIC-80 1.4 (tic80 --skip <cart>). Arrows move, Z start/dash/retry.",
        "scenarios": scenarios,
        "scope": ("Real .tic packed by TIC-80's prj2cart, chunk-checked and round-tripped, booted headless in the "
                  "TIC-80 1.4.1 libretro core (pinned source build, fixed 1/60 s clock) with scripted gamepad input, "
                  "read-only debug-block reads from free RAM, screenshots checked for blankness and size, audio "
                  "peaks/clipping, and a run-twice determinism digest. One runtime only: TIC-80 has no independent "
                  "second implementation. Not covered: the SDL/sokol desktop player, the web player, real keyboards."),
        "captures": captures,
        "audio": {"checked": True, "ok": audio_ok, "detail": f"{audio}"},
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
    out = prepare_out(Path(a.out) if a.out else g / "build" / "test" / "tic80")
    res = test_game(g, meta, out)
    for s in res["scenarios"]:
        log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:170]}")
    n_ok = sum(s["ok"] for s in res["scenarios"])
    print(f"{'PASS' if res['ok'] else 'FAIL'} {meta['slug']} [tic80] {n_ok}/{len(res['scenarios'])} scenarios -> {out / 'result.json'}")
    return 0 if res["ok"] else 1


PREVIEW = [("play", "title@3x.png"), ("play", "chain@3x.png"), ("play", "gold@3x.png"), ("play", "hit@3x.png"),
           ("play", "game_over@3x.png"), ("play", "game_over.gif"), ("survive", "tier4@3x.png"),
           ("survive", "time_up@3x.png")]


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
    for run_name, f in PREVIEW:
        if (out / run_name / f).is_file():
            dst = pv / f.replace("@3x", "")
            shutil.copyfile(out / run_name / f, dst)
            print(dst)
    return 0


def cmd_release(a):
    g, meta = load_game(a.game)
    check_target(a)
    require_tools()
    out = prepare_out(g / "build" / "release-run")
    res = test_game(g, meta, out)
    if not res["ok"]:
        raise KitError(f"release gate failed; dist/ left untouched (see {out / 'result.json'})")
    cart = artifact(g, meta)
    if sha256(cart) != res["artifact"]["sha256"]:
        raise KitError(f"{cart} changed after it was tested; not releasing")
    dist = g / "dist"
    dist.mkdir(exist_ok=True)
    dst = dist / cart.name
    tmp = dst.with_suffix(".part")
    shutil.copyfile(cart, tmp)
    tmp.replace(dst)
    rel_meta = {"slug": meta["slug"], "released": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
                "source": res["source"], "artifacts": {"tic80": {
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
    ap = argparse.ArgumentParser(prog="platforms/tic80/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="build the TIC-80 libretro core, prj2cart, cart2prj and the venv into .cache/kits/tic80")
    p = sub.add_parser("new", help="create a game from a starter")
    p.add_argument("dest")
    p.add_argument("--slug", required=True)
    p.add_argument("--target")
    p.add_argument("--recipe")
    for name, h in (("build", "pack cart.lua into GAME/build/<slug>.tic"), ("play", "print how to play"),
                    ("test", "build, replay in the TIC-80 core, write result.json"),
                    ("preview", "captures into GAME/preview/"),
                    ("release", "gate, then copy the verified cart to GAME/dist/")):
        p = sub.add_parser(name, help=h)
        p.add_argument("game")
        p.add_argument("--target", help="tic80 (the only target)")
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
            log("run: ./gametime setup --kit tic80   (or platforms/tic80/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return 1


if __name__ == "__main__":
    sys.exit(main())
