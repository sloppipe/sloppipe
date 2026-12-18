"""Ren'Py visual-novel kit: the `platforms/renpy/kit` entry point (docs/KIT-CONTRACT.md).

Subcommands: doctor, setup, new, build, play, test, preview, release, selftest.
Only `setup` downloads or installs (into .cache/kits/renpy/). Exit codes: 0 ok, 1 check failed,
2 usage/bad input, 3 unsupported, 4 missing dependency (run `kit setup`).

Every Ren'Py process the kit starts gets its own HOME/XDG dirs and --savedir under the run's
output directory, so nothing is written to the user's ~/.renpy (Ren'Py otherwise writes tokens,
launcher state and script backups there even when --savedir is given). Rendered runs use a private
user-space Xvfb + Mesa llvmpipe (stopped by PID); audio goes to SDL's `disk` driver and is analysed.
Runs on the host python3 (stdlib only); Pillow work happens in the kit venv via subprocesses.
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
import urllib.parse
import urllib.request
import zipfile
from array import array
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parents[1]
ROOT = KIT_DIR.parents[1]
CACHE = Path(os.path.abspath(os.environ.get("RENPY_KIT_CACHE") or ROOT / ".cache" / "kits" / "renpy"))  # override: selftest only
KIT = json.loads((KIT_DIR / "kit.json").read_text())
PINS = json.loads((KIT_DIR / "pins.json").read_text())
TARGETS = {t["id"]: t for t in KIT["targets"]}
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,40}$")
OK, FAIL, USAGE, UNSUPPORTED, MISSING = 0, 1, 2, 3, 4

RV = PINS["renpy"]
SDK_DIR = CACHE / RV["sdk"]["top"]
RENPY_SH = SDK_DIR / "renpy.sh"
VENV = CACHE / "venv"
VPY = VENV / "bin" / "python"
SYSROOT = CACHE / "sysroot"
SYSLIB = SYSROOT / "usr" / "lib" / "x86_64-linux-gnu"
XVFB = SYSROOT / PINS["render_sysroot"]["xvfb_patch"]["output"]
XRUN = CACHE / "xrun"
GNUPG = CACHE / "gnupg"
DL = CACHE / "dl"
PACKAGE = {"linux": "linux", "windows": "win", "mac": "mac"}
RUN_MARK = ".renpy-kit-run"


class KitError(Exception):
    def __init__(self, msg, code=FAIL):
        super().__init__(msg)
        self.code = code


def log(msg):
    print(msg, file=sys.stderr, flush=True)


def now_iso():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def rel(p, base=ROOT):
    """Portable relative path (symlinks not resolved: the repo's .cache may be a symlink)."""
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


def run(argv, cwd=None, timeout=900, env=None, capture=True):
    """argv-safe subprocess; stdout+stderr captured as text."""
    return subprocess.run([str(a) for a in argv], cwd=cwd, timeout=timeout, env=env,
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.STDOUT if capture else None, text=True, errors="replace")


def git_rev():
    r = run(["git", "-C", ROOT, "rev-parse", "--short=12", "HEAD"])
    rev = r.stdout.strip() if r.returncode == 0 else "unknown"
    d = run(["git", "-C", ROOT, "status", "--porcelain", "--", "platforms/renpy", ":!platforms/renpy/status.json"])
    return {"rev": rev, "dirty": bool(d.stdout.strip()) if d.returncode == 0 else True}


def stamp_ok(path, value):
    return path.is_file() and path.read_text().strip() == value


# ---------------------------------------------------------------- environment for Ren'Py processes
def renpy_env(home, display=None, audio_file=None, shots=None):
    """Clean environment: private HOME/XDG, no inherited SDL_/RENPY_ settings, software GL with a display."""
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("SDL_", "RENPY_", "XDG_", "LIBGL_", "GALLIUM_", "__GLX", "__EGL", "MESA_"))
           and k not in ("DISPLAY", "WAYLAND_DISPLAY", "LD_LIBRARY_PATH", "GT_SHOTS")}
    home = Path(home)
    for d in ("", ".config", ".local/share", ".cache"):
        (home / d).mkdir(parents=True, exist_ok=True)
    env.update(HOME=str(home), XDG_CONFIG_HOME=str(home / ".config"), XDG_DATA_HOME=str(home / ".local/share"),
               XDG_CACHE_HOME=str(home / ".cache"), RENPY_NO_STEAM="1", RENPY_SCREENSHOT_CLIPBOARD="0")
    if display:
        env.update(DISPLAY=display, LD_LIBRARY_PATH=str(SYSLIB), LIBGL_DRIVERS_PATH=str(SYSLIB / "dri"),
                   __GLX_VENDOR_LIBRARY_NAME="mesa", LIBGL_ALWAYS_SOFTWARE="1", GALLIUM_DRIVER="llvmpipe",
                   __EGL_VENDOR_LIBRARY_DIRS=str(SYSROOT / "usr" / "share" / "glvnd" / "egl_vendor.d"),
                   MESA_SHADER_CACHE_DIR=str(home / ".cache" / "mesa"))
    if audio_file:
        env.update(SDL_AUDIO_DRIVER="disk", SDL_AUDIO_DISK_OUTPUT_FILE=str(audio_file))
    else:
        env["SDL_AUDIO_DRIVER"] = "dummy"
    if shots:
        env["GT_SHOTS"] = str(shots)
    return env


class Xvfb:
    """A private user-space Xvfb (software only) for the lifetime of a `with` block; stopped by PID."""

    def __init__(self):
        self.proc = None
        self.display = ""

    def __enter__(self):
        require("xvfb", "mesa")
        XRUN.mkdir(parents=True, exist_ok=True)
        rfd, wfd = os.pipe()
        env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LD_LIBRARY_PATH": str(SYSLIB),
               "LIBGL_DRIVERS_PATH": str(SYSLIB / "dri")}
        logf = open(XRUN / "xvfb.log", "ab")
        self.proc = subprocess.Popen(
            [str(XVFB), "-displayfd", str(wfd), "-screen", "0", "1280x720x24", "-nolisten", "tcp", "-noreset",
             "-xkbdir", "/usr/share/X11/xkb"],
            cwd=str(XRUN), env=env, pass_fds=(wfd,), stdout=logf, stderr=logf, start_new_session=True)
        os.close(wfd)
        logf.close()
        buf = b""
        deadline = time.time() + 20
        os.set_blocking(rfd, False)
        while time.time() < deadline and b"\n" not in buf:
            try:
                chunk = os.read(rfd, 64)
                if chunk:
                    buf += chunk
                elif self.proc.poll() is not None:
                    break
            except BlockingIOError:
                if self.proc.poll() is not None:
                    break
                time.sleep(0.05)
        os.close(rfd)
        if not buf.strip():
            self.__exit__()
            raise KitError(f"Xvfb did not start; see {rel(XRUN / 'xvfb.log')}")
        self.display = ":" + buf.decode().strip()
        return self

    def __exit__(self, *_exc):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()
                self.proc.wait(5)


# ---------------------------------------------------------------- doctor / setup
def installed():
    return {
        "sdk": RENPY_SH.is_file() and stamp_ok(CACHE / ".sdk.stamp", RV["sdk"]["sha256"]),
        "venv": VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", " ".join(PINS["python"]["packages"])),
        "xvfb": XVFB.is_file() and (XRUN / "xkbbin").exists(),
        "mesa": (SYSLIB / "libGLX_mesa.so.0").exists() and (SYSLIB / "dri" / "swrast_dri.so").exists(),
    }


def require(*parts):
    st = installed()
    missing = [p for p in parts if not st[p]]
    if missing:
        raise KitError(f"missing: {', '.join(missing)}. Run: ./gametime setup --kit renpy  (or platforms/renpy/kit setup)", MISSING)


def deb_version(pkg):
    m = SYSROOT / "manifest.json"
    if m.is_file():
        for d in json.loads(m.read_text()).get("debs", []):
            if d["package"] == pkg:
                return urllib.parse.unquote(d["file"].split("_")[1]) if "_" in d["file"] else None
    return None


def tool_status():
    st = installed()
    tools = []

    def add(name, ok, version, detail, required=True):
        tools.append({"name": name, "version": version, "ok": bool(ok), "detail": detail, "required": required})

    add("renpy-sdk", st["sdk"], RV["full_version"] if st["sdk"] else None,
        rel(SDK_DIR) + " (sha256 from the PGP-signed checksums.txt)" if st["sdk"] else "not installed")
    add("venv (pillow)", st["venv"], " ".join(PINS["python"]["packages"]) if st["venv"] else None,
        rel(VENV) if st["venv"] else "not installed")
    add("xvfb (user-space, patched xkbcomp dir)", st["xvfb"], deb_version("xvfb"), rel(XVFB) if st["xvfb"] else "not installed")
    add("mesa llvmpipe (user-space GL)", st["mesa"], deb_version("libglx-mesa0"), rel(SYSLIB) if st["mesa"] else "not installed")
    for exe, why in (("gpg", "setup: verify the signed checksums"), ("uv", "setup: create the venv"),
                     ("apt-get", "setup: download the Xvfb/Mesa debs"), ("dpkg", "setup: extract them")):
        p = shutil.which(exe)
        add(exe, p, None, f"{p or 'missing'} ({why})", required=False)
    return tools


def cmd_doctor(a):
    tools = tool_status()
    missing = [t["name"] for t in tools if t["required"] and not t["ok"]]
    if a.json:
        print(json.dumps({"kit": "renpy", "ok": not missing, "tools": tools, "missing": missing,
                          "setup": "platforms/renpy/kit setup"}, indent=1))
    else:
        for t in tools:
            print(f"{'ok  ' if t['ok'] else ('MISS' if t['required'] else 'opt ')} {t['name']:40s} "
                  f"{t['version'] or '':26s} {t['detail']}")
        if missing:
            print("missing: " + ", ".join(missing) + " -> run: platforms/renpy/kit setup")
    return MISSING if missing else OK


def download(url, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    log(f"setup: download {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "gametime-kit-setup"})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f)
    tmp.replace(dest)


def verified_sdk_sha256():
    """Fetch checksums.txt, verify its PGP signature against the pinned key fingerprint, return the SDK's sha256."""
    fp = RV["signing_key"]["fingerprint"]
    sums = DL / RV["checksums"]["file"]
    if not sums.is_file():
        download(f"{RV['base_url']}/{RV['checksums']['file']}", sums)
    gpg = shutil.which("gpg")
    if not gpg:
        raise KitError("gpg not found: needed to verify Ren'Py's signed checksums.txt", MISSING)
    GNUPG.mkdir(parents=True, exist_ok=True)
    GNUPG.chmod(0o700)
    g = [gpg, "--homedir", GNUPG, "--batch", "--no-tty", "--no-autostart"]
    have = run([*g, "--with-colons", "--fingerprint", fp])
    if f"fpr:::::::::{fp}:" not in have.stdout:
        key = DL / f"{fp}.asc"
        if not key.is_file():
            download(RV["signing_key"]["origin"], key)
        r = run([*g, "--import", key])
        have = run([*g, "--with-colons", "--fingerprint", fp])
        if f"fpr:::::::::{fp}:" not in have.stdout:
            raise KitError(f"signing key import failed or fingerprint differs from the pin {fp}:\n{r.stdout[-600:]}")
    r = run([*g, "--status-fd", "1", "--verify", sums])
    valid = [ln for ln in r.stdout.splitlines() if ln.startswith("[GNUPG:] VALIDSIG ")]
    if r.returncode != 0 or not valid or valid[0].split()[-1] != fp:
        raise KitError(f"PGP signature check of {sums.name} failed (want a VALIDSIG by {fp}):\n{r.stdout[-800:]}")
    want = None
    section = None
    for ln in sums.read_text().splitlines():
        if ln.startswith("# "):
            section = ln[2:].strip()
        elif section == "sha256" and ln.endswith(" " + RV["sdk"]["file"]):
            want = ln.split()[0]
    if want != RV["sdk"]["sha256"]:
        raise KitError(f"signed checksums.txt lists sha256 {want} for {RV['sdk']['file']}, pin is {RV['sdk']['sha256']}")
    log(f"setup: checksums.txt signature ok (key {fp[-16:]}); SDK sha256 matches the pin")
    return want


def setup_sdk():
    if installed()["sdk"]:
        log(f"setup: reuse Ren'Py SDK {RV['version']}")
        return
    want = verified_sdk_sha256()
    tar = DL / RV["sdk"]["file"]
    if not (tar.is_file() and sha256(tar) == want):
        download(f"{RV['base_url']}/{RV['sdk']['file']}", tar)
        got = sha256(tar)
        if got != want:
            tar.unlink()
            raise KitError(f"checksum mismatch for {tar.name}: got {got}, signed list says {want}")
    else:
        log(f"setup: reuse downloaded {tar.name} (sha256 ok)")
    tmp = CACHE / "sdk-extract.tmp"
    if tmp.exists():
        shutil.rmtree(tmp)
    tmp.mkdir(parents=True)
    log(f"setup: extract {tar.name}")
    with tarfile.open(tar) as t:
        t.extractall(tmp, filter="data")
    if SDK_DIR.exists():
        shutil.rmtree(SDK_DIR)
    (tmp / RV["sdk"]["top"]).rename(SDK_DIR)
    shutil.rmtree(tmp)
    home = CACHE / "home-setup"
    r = run([RENPY_SH, "--version"], env=renpy_env(home), timeout=120)
    if r.returncode != 0 or RV["version"] not in r.stdout:
        raise KitError(f"renpy.sh --version failed: {r.stdout[-400:]}")
    shutil.rmtree(home, ignore_errors=True)
    (CACHE / ".sdk.stamp").write_text(RV["sdk"]["sha256"] + "\n")
    log(f"setup: installed {r.stdout.strip()} -> {rel(SDK_DIR)}")


def setup_venv():
    want = " ".join(PINS["python"]["packages"])
    if VPY.is_file() and stamp_ok(CACHE / ".venv.stamp", want):
        log("setup: reuse venv")
        return
    uv = shutil.which("uv")
    if not uv:
        raise KitError("uv not found on PATH (https://docs.astral.sh/uv/); needed to create the kit venv", MISSING)
    if not VPY.is_file():
        if run([uv, "venv", "-q", "--python", PINS["python"]["version"], VENV]).returncode:
            raise KitError("uv venv failed")
    r = run([uv, "pip", "install", "-q", "--python", VPY, *PINS["python"]["packages"]])
    if r.returncode:
        raise KitError("uv pip install failed:\n" + r.stdout[-800:])
    (CACHE / ".venv.stamp").write_text(want + "\n")
    log(f"setup: venv ready ({want})")


def setup_sysroot():
    """User-space Xvfb + Mesa (apt-get download + dpkg -x; same pins and Xvfb patch as platforms/godot)."""
    st = installed()
    if st["xvfb"] and st["mesa"]:
        log("setup: reuse render sysroot (Xvfb + Mesa)")
        return
    for exe in ("apt-get", "dpkg"):
        if not shutil.which(exe):
            raise KitError(f"{exe} not found: needed to fetch the Xvfb/Mesa packages without root", MISSING)
    debs = CACHE / "debs"
    debs.mkdir(parents=True, exist_ok=True)
    manifest = []
    for d in PINS["render_sysroot"]["debs"]:
        match = [f for f in debs.glob(d["package"] + "_*.deb") if sha256(f) == d["sha256"]]
        if not match:
            r = run(["apt-get", "download", f"{d['package']}={d['version']}"], cwd=debs)
            if r.returncode != 0:
                log(f"setup: pinned {d['package']}={d['version']} unavailable; fetching the current version")
                r = run(["apt-get", "download", d["package"]], cwd=debs)
                if r.returncode != 0:
                    raise KitError(f"apt-get download {d['package']} failed: {r.stdout.strip()[-300:]}")
            cand = sorted(debs.glob(d["package"] + "_*.deb"), key=lambda p: p.stat().st_mtime)
            match = [f for f in cand if sha256(f) == d["sha256"]] or cand[-1:]
        f = match[0]
        manifest.append({"package": d["package"], "file": f.name, "pinned": sha256(f) == d["sha256"]})
        if run(["dpkg", "-x", f, SYSROOT]).returncode:
            raise KitError(f"dpkg -x {f.name} failed")
    patch = PINS["render_sysroot"]["xvfb_patch"]
    blob = bytearray((SYSROOT / patch["binary"]).read_bytes())
    find = patch["find"].encode()
    i = blob.find(find)
    if i < 0 or blob.find(find, i + 1) >= 0:
        raise KitError("Xvfb patch anchor not found exactly once (different xserver build?)")
    start = i + len(b"-ar2\0")
    new = patch["replace_dir"].encode()
    blob[start:start + 9] = new + b"\0" * (9 - len(new))   # "/usr/bin" (8 bytes + NUL) -> relative "xkbbin"
    XVFB.write_bytes(bytes(blob))
    XVFB.chmod(0o755)
    XRUN.mkdir(parents=True, exist_ok=True)
    link = XRUN / "xkbbin"
    if link.is_symlink() or link.exists():
        link.unlink()
    # relative, so the link stays valid whichever checkout or worktree path ran setup
    link.symlink_to(os.path.relpath(SYSROOT / "usr" / "bin", XRUN))
    (SYSROOT / "manifest.json").write_text(json.dumps({"debs": manifest, "xvfb_sha256": sha256(XVFB)}, indent=1) + "\n")
    log(f"setup: render sysroot ready ({len(manifest)} debs, unpinned: {[m['package'] for m in manifest if not m['pinned']]})")


def cmd_setup(a):
    CACHE.mkdir(parents=True, exist_ok=True)
    try:
        setup_sdk()
        setup_venv()
        setup_sysroot()
    except OSError as e:
        raise KitError(f"setup failed (network or disk): {e}")
    return cmd_doctor(argparse.Namespace(json=False))


def require_tools():
    require("sdk", "venv", "xvfb", "mesa")


# ---------------------------------------------------------------- games
def load_game(game_dir):
    g = Path(game_dir).absolute()
    meta_p = g / "game.json"
    if not meta_p.is_file():
        raise KitError(f"{g}: no game.json (not a renpy kit game)", USAGE)
    try:
        meta = json.loads(meta_p.read_text())
    except json.JSONDecodeError as e:
        raise KitError(f"{meta_p}: bad JSON: {e}", USAGE)
    if not isinstance(meta, dict) or meta.get("kit") != "renpy":
        raise KitError(f"{meta_p}: kit is {meta.get('kit') if isinstance(meta, dict) else '?'!r}, not 'renpy'", USAGE)
    if not SLUG_RE.match(str(meta.get("slug", ""))):
        raise KitError(f"{meta_p}: bad slug {meta.get('slug')!r}", USAGE)
    if meta.get("target") not in TARGETS:
        raise KitError(f"{meta_p}: unknown target {meta.get('target')!r}", USAGE)
    opts = g / "game" / "options.rpy"
    if not opts.is_file():
        raise KitError(f"{g}: no game/options.rpy (not a Ren'Py project)", USAGE)
    return g, meta


def build_identity(g):
    """build.name and config.version, read as data (regex) from game/options.rpy; never executed."""
    text = (g / "game" / "options.rpy").read_text(encoding="utf-8-sig")
    name = re.search(r'^define\s+build\.name\s*=\s*"([A-Za-z0-9_.-]+)"', text, re.M)
    ver = re.search(r'^define\s+config\.version\s*=\s*"([A-Za-z0-9_.-]+)"', text, re.M)
    if not name or not ver:
        raise KitError(f"{g / 'game' / 'options.rpy'}: needs `define build.name = \"...\"` and `define config.version = \"...\"`", USAGE)
    return name.group(1), ver.group(1)


def artifact_name(name, ver, target):
    return {"linux": f"{name}-{ver}-linux.tar.bz2", "windows": f"{name}-{ver}-win.zip",
            "mac": f"{name}-{ver}-mac.zip"}[target]


def pick_targets(a, meta, default_all=False):
    t = getattr(a, "target", None)
    if t in (None, ""):
        return list(TARGETS) if default_all else [meta["target"]]
    if t == "all":
        return list(TARGETS)
    if t not in TARGETS:
        raise KitError(f"unknown target {t!r} (have: {', '.join(TARGETS)}, all)", USAGE)
    return [t]


GENERATORS = (("art", "art/make_art.py", "game/images/gen"), ("audio", "audio/make_audio.py", "game/audio/gen"))


def generate_assets(g, force=False):
    """Run the game's asset generators when their sources changed (hash stamp in the output dir)."""
    did = []
    for kind, script, outdir in GENERATORS:
        src = g / script
        if not src.is_file():
            continue
        h = hashlib.sha256()
        for f in sorted(src.parent.glob("*.py")):
            h.update(f.name.encode() + b"\0" + f.read_bytes())
        h.update(" ".join(PINS["python"]["packages"]).encode())
        stamp = g / outdir / ".gen-hash"
        if not force and stamp_ok(stamp, h.hexdigest()):
            continue
        r = run([VPY, "-I", src, g], cwd=g, timeout=600)
        if r.returncode:
            raise KitError(f"{script} failed:\n{r.stdout[-2000:]}")
        stamp.parent.mkdir(parents=True, exist_ok=True)
        stamp.write_text(h.hexdigest() + "\n")
        did.append(kind)
    return did


def lint(g, work):
    """`renpy.sh GAME lint FILE --error-code`; returns (ok, report text, stats)."""
    work.mkdir(parents=True, exist_ok=True)
    out = work / "lint.txt"
    r = run([RENPY_SH, "--savedir", work / "saves", g, "lint", out, "--error-code"],
            env=renpy_env(work / "home"), timeout=300)
    text = out.read_text(encoding="utf-8-sig", errors="replace") if out.is_file() else r.stdout
    m = re.search(r"contains ([\d,]+) dialogue blocks, containing ([\d,]+) words", text)
    m2 = re.search(r"contains (\d+) menus, (\d+) images, and (\d+) screens", text)
    stats = {}
    if m:
        stats.update(dialogue_blocks=int(m.group(1).replace(",", "")), words=int(m.group(2).replace(",", "")))
    if m2:
        stats.update(menus=int(m2.group(1)), images=int(m2.group(2)), screens=int(m2.group(3)))
    return r.returncode == 0, (text if r.returncode == 0 else r.stdout + "\n" + text), stats


def validate(target, path, name, ver):
    """Check a distribution's layout: launcher, engine, compiled scripts, generated assets; no dev files."""
    checks = []

    def chk(n, ok, detail):
        checks.append({"name": n, "ok": bool(ok), "detail": detail})

    if target == "linux":
        with tarfile.open(path) as t:
            members = {m.name: m for m in t.getmembers()}
        top = f"{name}-{ver}-linux"
        names = list(members)
        exe = {top + "/" + n for n in (f"{name}.sh", f"lib/py3-linux-x86_64/{name}")}
        chk("launchers-executable", all(n in members and members[n].mode & 0o111 for n in exe),
            f"{', '.join(sorted(x[len(top) + 1:] for x in exe))} present with exec bits")
        gamedir = top + "/game/"
    elif target == "windows":
        names = zipfile.ZipFile(path).namelist()
        top = f"{name}-{ver}-win"
        need = [f"{top}/{name}.exe", f"{top}/lib/py3-windows-x86_64/python.exe", f"{top}/lib/py3-windows-x86_64/librenpython.dll"]
        chk("launchers", all(n in names for n in need), ", ".join(n[len(top) + 1:] for n in need))
        gamedir = top + "/game/"
    else:
        names = zipfile.ZipFile(path).namelist()
        top = f"{name}.app"
        need = [f"{top}/Contents/Info.plist", f"{top}/Contents/MacOS/{name}", f"{top}/Contents/MacOS/librenpython.dylib"]
        chk("launchers", all(n in names for n in need), ", ".join(need))
        gamedir = top + "/Contents/Resources/autorun/game/"
    chk("single-top-dir", all(n == top or n.startswith(top + "/") for n in names) and
        not any(n.startswith("/") or "/../" in "/" + n for n in names), f"every member under {top}/, no absolute or '..' paths")
    want = ["script.rpyc", "testcases.rpyc", "options.rpyc", "screens.rpyc", "gui/textbox.png", "gui/main_menu.png",
            "images/gen/bg_booth.png", "images/gen/mira_neutral.png", "audio/gen/theme.wav"]
    missing = [w for w in want if gamedir + w not in names]
    chk("game-files", not missing, f"compiled scripts, GUI, generated art and audio present" + (f"; missing {missing}" if missing else ""))
    base = gamedir[:-len("game/")]                       # the project's base dir inside the package
    banned = [base + d for d in ("art/", "audio/", "build/", "dist/", "preview/", "docs/", "tests/", "game.json",
                                 "README.md", "PLAY-ME.md", "game/saves/")]
    dev = [n for n in names if any(n == b.rstrip("/") or n.startswith(b) for b in banned)]
    chk("no-dev-files", not dev, f"no generator sources, build output, game.json or saves shipped" + (f"; found {dev[:3]}" if dev else ""))
    return checks, len(names)


def build(g, meta, targets, work):
    """Generate assets, lint, `launcher distribute` once for all targets, validate each artifact."""
    commands = []
    did = generate_assets(g)
    if did:
        log(f"build: regenerated {', '.join(did)}")
    commands.append(["(asset generators)", *[s for _, s, _ in GENERATORS]])
    ok, report, stats = lint(g, work / "lint")
    (work / "lint" / "report.txt").write_text(report)
    commands.append(["renpy.sh", "<game>", "lint", "--error-code"])
    if not ok:
        log(report[-3000:])
        raise KitError(f"lint failed (report: {rel(work / 'lint' / 'report.txt')})")
    name, ver = build_identity(g)
    dist = g / "build" / "dist"
    dist.mkdir(parents=True, exist_ok=True)
    for t in targets:
        p = dist / artifact_name(name, ver, t)
        if p.exists():
            p.unlink()
    argv = [RENPY_SH, "--savedir", work / "dist-saves", SDK_DIR / "launcher", "distribute", g, "--destination", dist, "--no-update"]
    for t in targets:
        argv += ["--package", PACKAGE[t]]
    commands.append(["renpy.sh", "launcher", "distribute", "<game>", "--destination", "build/dist", "--no-update",
                     *[x for t in targets for x in ("--package", PACKAGE[t])]])
    t0 = time.time()
    r = run(argv, env=renpy_env(work / "dist-home"), timeout=1800)
    (work / "distribute.log").write_text(r.stdout.replace("\r", "\n"))
    out = {}
    for t in targets:
        p = dist / artifact_name(name, ver, t)
        if r.returncode or not p.is_file():
            raise KitError(f"launcher distribute failed for {t} (exit {r.returncode}); log {rel(work / 'distribute.log')}")
        checks, n = validate(t, p, name, ver)
        bad = [c for c in checks if not c["ok"]]
        if bad:
            raise KitError(f"artifact check failed for {p.name}: " + "; ".join(f"{c['name']}: {c['detail']}" for c in bad))
        out[t] = {"path": p, "sha256": sha256(p), "bytes": p.stat().st_size, "members": n, "checks": checks}
    log(f"build: lint ok ({stats.get('words', '?')} words, {stats.get('menus', '?')} menus); "
        f"distribute {', '.join(targets)} in {time.time() - t0:.0f} s")
    return out, commands, stats


def cmd_new(a):
    dest = Path(a.dest).absolute()
    if not SLUG_RE.match(a.slug or ""):
        raise KitError(f"bad slug {a.slug!r}: use lowercase letters, digits and '-' (2-41 chars)", USAGE)
    if ".." in Path(a.dest).parts:
        raise KitError("destination may not contain '..'", USAGE)
    if dest.exists():
        raise KitError(f"{dest} already exists; refusing to overwrite", USAGE)
    target = a.target or KIT["default_target"]
    recipe = a.recipe or KIT["default_recipe"]
    if target not in TARGETS:
        raise KitError(f"unknown target {target!r}", USAGE)
    if recipe not in KIT["recipes"]:
        raise KitError(f"unknown recipe {recipe!r} (have: {', '.join(KIT['recipes'])})", USAGE)
    starter = KIT_DIR / "starters" / recipe
    rev = git_rev()
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(starter, dest, ignore=shutil.ignore_patterns(
        "build", "dist", "preview", "__pycache__", "*.pyc", "*.rpyc", "cache", "saves", "gen", "gui", "log.txt",
        "errors.txt", "traceback.txt"))
    for p in [dest / "game" / "options.rpy", dest / "README.md", dest / "PLAY-ME.md"]:
        if p.is_file():
            p.write_text(p.read_text(encoding="utf-8").replace("{{SLUG}}", a.slug))
    meta = {"contract": 1, "slug": a.slug, "kit": "renpy", "target": target, "recipe": recipe,
            "created": dt.date.today().isoformat(),
            "starter": {"kit": "renpy", "path": f"starters/{recipe}", "version": rev["rev"], "dirty": rev["dirty"],
                        "renpy": RV["full_version"],
                        "update": f"Diff platforms/renpy/starters/{recipe} between this version and HEAD "
                                  f"(git diff <version> HEAD -- platforms/renpy/starters/{recipe}), apply what you "
                                  "want by hand, then `kit test`."}}
    (dest / "game.json").write_text(json.dumps(meta, indent=1) + "\n")
    if installed()["venv"]:
        generate_assets(dest, force=True)
        log("new: generated art, GUI and audio from art/ and audio/")
    else:
        log("new: kit venv not installed, so art/audio were not generated yet (run kit setup, then kit build)")
    print(dest)
    return OK


def cmd_build(a):
    g, meta = load_game(a.game)
    require_tools()
    work = g / "build" / "work"
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    arts, _, _ = build(g, meta, pick_targets(a, meta), work)
    for t, art in arts.items():
        print(art["path"])
        log(f"build: {t}: {rel(art['path'], g)} {art['bytes']} bytes, {art['members']} files, sha256 {art['sha256'][:16]}...")
    return OK


def cmd_play(a):
    g, meta = load_game(a.game)
    name, ver = build_identity(g)
    for t in pick_targets(a, meta):
        rel_p = g / "dist" / artifact_name(name, ver, t)
        built = g / "build" / "dist" / artifact_name(name, ver, t)
        p = rel_p if rel_p.is_file() else built
        state = "released" if rel_p.is_file() else ("built" if built.is_file() else "not built yet: run kit build")
        print(f"{TARGETS[t]['title']}: {p} ({state})")
        if t == "linux":
            print(f"  tar xjf '{p}' && ./{name}-{ver}-linux/{name}.sh")
        elif t == "windows":
            print(f"  unzip the file, then run {name}-{ver}-win\\{name}.exe")
        else:
            print(f"  unzip the file, then open {name}.app (unsigned: right-click > Open the first time)")
    print(f"  From source with the SDK (any desktop): {rel(RENPY_SH)} '{g}'")
    print("  Controls: click / Enter / Space advance, right-click or Esc opens the game menu, mouse wheel up rolls back.")
    if a.launch:
        if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
            raise KitError("no display on this host; --launch needs DISPLAY or WAYLAND_DISPLAY", UNSUPPORTED)
        require("sdk")
        subprocess.Popen([str(RENPY_SH), str(g)], start_new_session=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        print("  launched (detached).")
    else:
        print("  Headless here: nothing is launched (use --launch on a machine with a display).")
    return OK


# ---------------------------------------------------------------- test
def prepare_out(out):
    out = Path(out).absolute()
    if out.exists():
        if not (out / RUN_MARK).is_file() and any(out.iterdir()):
            raise KitError(f"{out} exists and is not an earlier kit run dir; refusing to clear it", USAGE)
        shutil.rmtree(out)
    out.mkdir(parents=True)
    (out / RUN_MARK).write_text("scratch output of platforms/renpy/kit; safe to delete\n")
    return out


def list_cases(app, launcher):
    r = run([launcher, "--savedir", app.parent / "list-saves", app, "test", "--list"],
            env=renpy_env(app.parent / "list-home"), timeout=300)
    names = [ln.strip() for ln in r.stdout.splitlines() if re.fullmatch(r"[A-Za-z0-9_.]+", ln.strip() or "-")]
    leaves = [n for n in names if not any(o.startswith(n + ".") for o in names)]
    if r.returncode or not leaves:
        raise KitError(f"`test --list` found no testcases (exit {r.returncode}):\n{r.stdout[-800:]}")
    return leaves


def audio_stats(raw, log_text):
    m = re.search(r"format=(\w+) channels=(\d+) freq=(\d+)", log_text)
    fmt, ch, rate = (m.group(1), int(m.group(2)), int(m.group(3))) if m else ("F32LE", 2, 48000)
    if not raw.is_file() or fmt != "F32LE":
        return {"ok": False, "detail": f"no audio capture ({fmt if raw.is_file() else 'missing file'})"}
    a = array("f")
    a.frombytes(raw.read_bytes()[: (raw.stat().st_size // 4) * 4])
    if sys.byteorder != "little":
        a.byteswap()
    n = len(a)
    seconds = n / ch / rate
    peak = max((abs(x) for x in a), default=0.0)
    clipped = sum(1 for x in a if abs(x) >= 0.999)
    win = rate * ch // 2
    loud = 0
    for i in range(0, n - win + 1, win):
        seg = a[i:i + win]
        if (sum(x * x for x in seg[::8]) / max(1, len(seg[::8]))) ** 0.5 > 0.003:
            loud += 1
    return {"ok": True, "seconds": round(seconds, 1), "peak": round(peak, 3), "clipped": clipped,
            "audible_seconds": loud / 2, "format": f"{fmt} {ch}ch {rate} Hz"}


def failure_detail(text):
    keep = [ln.strip() for ln in text.splitlines()
            if re.search(r"(AssertionError|TimeoutError|Exception|Error:)|line \d+, in testcase", ln) and "File \"renpy/" not in ln]
    return " | ".join(dict.fromkeys(keep))[:600] or text.strip()[-400:]


def run_cases(app, launcher, cases, out):
    """Each testcase in its own Ren'Py process: fresh HOME, savedir, game/saves and audio capture."""
    scenarios, captures, audio = [], [], {}
    with Xvfb() as x:
        for case in cases:
            d = out / "cases" / case
            d.mkdir(parents=True)
            shots = d / "shots"
            shots.mkdir()
            shutil.rmtree(app / "game" / "saves", ignore_errors=True)   # Ren'Py mirrors saves into the game dir
            t0 = time.time()
            try:
                r = run([launcher, "--savedir", d / "saves", app, "test", case],
                        env=renpy_env(d / "home", x.display, d / "audio.raw", shots), timeout=600)
                text, rc = r.stdout, r.returncode
            except subprocess.TimeoutExpired as e:
                text, rc = (e.stdout or "") if isinstance(e.stdout, str) else "", "timeout"
            (d / "log.txt").write_text(text)
            passed = rc == 0 and "Status: PASSED" in text
            shot_files = sorted(shots.rglob("*.png"), key=lambda p: p.stat().st_mtime)
            captures += shot_files
            desc = re.search(r"testcase " + re.escape(case.split(".")[-1]) + r":\n\s+description \"([^\"]+)\"",
                             (app / "game" / "testcases.rpy").read_text() if (app / "game" / "testcases.rpy").is_file() else "")
            scenarios.append({"name": case, "ok": passed,
                              "detail": (desc.group(1) + "; " if desc else "") + f"{time.time() - t0:.1f} s"
                                        + ("" if passed else f"; exit {rc}: {failure_detail(text)}"),
                              "last_good_frame": rel(shot_files[-1], out) if shot_files else None,
                              "log": rel(d / "log.txt", out)})
            audio[case] = audio_stats(d / "audio.raw", text)
            (d / "audio.raw").unlink(missing_ok=True)                    # big; the stats are kept
            log(f"{'PASS' if passed else 'FAIL'} {case} ({time.time() - t0:.1f} s)")
    return scenarios, captures, audio


def test_linux(g, meta, out, prebuilt=None, only=None):
    rev = git_rev()
    t0 = time.time()
    real_renpy = Path.home() / ".renpy"
    home_before = real_renpy.exists()
    scenarios, commands, blockers = [], [], []
    if prebuilt:
        arts, commands, stats = prebuilt
    else:
        arts, commands, stats = build(g, meta, ["linux"], out / "build")
    art = arts["linux"]
    scenarios.append({"name": "lint", "ok": True, "detail": f"renpy lint --error-code clean; {stats}"})
    scenarios.append({"name": "artifact", "ok": True,
                      "detail": "; ".join(f"{c['name']}: {c['detail']}" for c in art["checks"]) + f"; {art['members']} files"})
    name, ver = build_identity(g)
    app_parent = out / "app"
    app_parent.mkdir()
    with tarfile.open(art["path"]) as t:
        t.extractall(app_parent, filter="data")
    app = app_parent / f"{name}-{ver}-linux"
    launcher = app / f"{name}.sh"
    cases = list_cases(app, launcher)
    if only:
        unknown = [c for c in only if c not in cases]
        if unknown:
            raise KitError(f"unknown testcase(s) {unknown}; the build has: {', '.join(cases)}", USAGE)
        cases = [c for c in cases if c in only]
    scenarios.append({"name": "testcases-found", "ok": True,
                      "detail": f"{len(cases)} via `{name}.sh test --list`: {', '.join(cases)}"
                                + (" (PARTIAL RUN: --case filter)" if only else "")})
    commands.append([f"{name}.sh", "--savedir", "<run>/saves", "<app>", "test", "<case>"])
    case_sc, captures, audio = run_cases(app, launcher, cases, out)
    scenarios += case_sc
    # save isolation: the save_load case must have written its slot into its own savedir
    sl = [c for c in cases if c.endswith("save_load")]
    if sl:
        slot = out / "cases" / sl[0] / "saves" / "1-1-LT1.save"
        scenarios.append({"name": "save-file-isolated", "ok": slot.is_file(),
                          "detail": f"slot 1 save written to the case's own --savedir ({rel(slot, out)})"
                                    + ("" if slot.is_file() else ": MISSING")})
    home_after = real_renpy.exists()
    scenarios.append({"name": "home-untouched", "ok": home_after == home_before,
                      "detail": f"~/.renpy existed before: {home_before}, after: {home_after} (every process ran with a private HOME)"})
    # visual gate
    stats_img = {}
    if captures:
        r = run([VPY, "-I", KIT_DIR / "tools" / "imgstats.py", *captures], timeout=300)
        stats_img = json.loads(r.stdout) if r.returncode == 0 else {}
    blank = [Path(p).name for p, s in stats_img.items() if s["colors"] < 8 or s["dark"] > 0.97]
    sizes = sorted({f"{s['w']}x{s['h']}" for s in stats_img.values()})
    no_shot = [c["name"] for c in case_sc if not c["last_good_frame"]]
    scenarios.append({"name": "visual", "ok": bool(stats_img) and not blank and sizes == ["1280x720"] and not no_shot,
                      "detail": f"{len(stats_img)} captures at {sizes}; blank or near-black: {blank or 'none'}; "
                                f"cases without a capture: {no_shot or 'none'}; min distinct colours "
                                f"{min((s['colors'] for s in stats_img.values()), default=0)} (of 576 samples)"})
    # audio gate
    au_ok = all(v.get("ok") for v in audio.values())
    peaks = {k.split(".")[-1]: v.get("peak") for k, v in audio.items()}
    clipped = sum(v.get("clipped", 0) for v in audio.values())
    quiet = [k for k, v in audio.items() if not v.get("ok") or v["peak"] < 0.02 or v["audible_seconds"] < 1]
    audio_ok = au_ok and clipped == 0 and not quiet
    scenarios.append({"name": "audio", "ok": audio_ok,
                      "detail": f"SDL disk-driver capture per case; peaks {peaks}; clipped samples {clipped}; "
                                f"silent cases: {quiet or 'none'}"})
    ok = all(s["ok"] for s in scenarios)
    rel_caps = [rel(c, out) for c in captures]
    result = {
        "contract": 1, "kit": "renpy", "target": "linux", "recipe": meta.get("recipe"), "game": rel(g),
        "paths": "artifact is relative to the game directory; captures and logs to this result's directory",
        "source": rev,
        "tools": {"renpy": RV["full_version"], "xvfb": deb_version("xvfb"), "mesa": deb_version("libglx-mesa0"),
                  "pillow": PINS["python"]["packages"][0].split("==")[1]},
        "commands": commands,
        "artifact": {"path": rel(art["path"], g), "sha256": art["sha256"], "bytes": art["bytes"], "files": art["members"]},
        "launch": f"tar xjf {art['path'].name} && ./{name}-{ver}-linux/{name}.sh",
        "scenarios": scenarios,
        "scope": ("The distributed Linux build (launcher distribute) was extracted and each native Ren'Py testcase ran "
                  "in it, one process per case, with real clicks/keysyms through the GUI, read-only store and screen "
                  "assertions, a fresh --savedir, HOME and game/saves per case, under a private Xvfb with Mesa llvmpipe "
                  "(software GL; gl2 renderer). Audio captured with SDL's disk driver. Timing is wall-clock with "
                  "condition waits, not frame-exact. Not covered: GPU drivers, Wayland, real audio devices, Windows/macOS runtime."),
        "captures": rel_caps,
        "capture_stats": {rel(p, out): s for p, s in stats_img.items()},
        "audio": {"checked": True, "ok": audio_ok, "detail": "per-case SDL disk capture (F32LE)", "per_case": audio},
        "blockers": blockers,
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": now_iso(),
    }
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    return result


def test_packaged_only(g, meta, target, out, prebuilt=None):
    """windows/mac: build and validate the package; never run here."""
    rev = git_rev()
    t0 = time.time()
    arts, commands, stats = prebuilt or build(g, meta, [target], out / "build")
    art = arts[target]
    scenarios = [{"name": "lint", "ok": True, "detail": f"renpy lint --error-code clean; {stats}"},
                 {"name": "artifact", "ok": True,
                  "detail": "; ".join(f"{c['name']}: {c['detail']}" for c in art["checks"]) + f"; {art['members']} files"}]
    result = {"contract": 1, "kit": "renpy", "target": target, "recipe": meta.get("recipe"), "game": rel(g),
              "paths": "artifact is relative to the game directory", "source": rev,
              "tools": {"renpy": RV["full_version"]}, "commands": commands,
              "artifact": {"path": rel(art["path"], g), "sha256": art["sha256"], "bytes": art["bytes"], "files": art["members"]},
              "launch": TARGETS[target]["title"], "scenarios": scenarios,
              "scope": f"{target} package built by launcher distribute and its layout checked (launcher, engine, compiled "
                       "scripts, generated assets, no dev files). NOT booted: no such OS on this host. The same game "
                       "scripts run in the Linux build's testcases.",
              "captures": [], "audio": {"checked": False, "detail": "not run on this target"},
              "blockers": [f"no {target} runtime on this host: package never booted"],
              "seconds": round(time.time() - t0, 1), "ok": True, "timestamp": now_iso()}
    (out / "result.json").write_text(json.dumps(result, indent=1) + "\n")
    return result


def test_target(g, meta, target, out, prebuilt=None, only=None):
    if target == "linux":
        return test_linux(g, meta, out, prebuilt, only)
    return test_packaged_only(g, meta, target, out, prebuilt)


def report(res, out, slug):
    for s in res["scenarios"]:
        log(f"{'PASS' if s['ok'] else 'FAIL'} {s['name']}: {s['detail'][:200]}")
    n_ok = sum(s["ok"] for s in res["scenarios"])
    print(f"{'PASS' if res['ok'] else 'FAIL'} {slug} [{res['target']}] {n_ok}/{len(res['scenarios'])} scenarios -> {out / 'result.json'}")


def cmd_test(a):
    g, meta = load_game(a.game)
    require_tools()
    targets = pick_targets(a, meta)
    worst = OK
    for t in targets:
        out = Path(a.out) if a.out and len(targets) == 1 else (Path(a.out) / t if a.out else g / "build" / "test" / t)
        out = prepare_out(out)
        res = test_target(g, meta, t, out, only=a.case)
        report(res, out, meta["slug"])
        worst = worst or (OK if res["ok"] else FAIL)
    return worst


def cmd_preview(a):
    g, meta = load_game(a.game)
    require_tools()
    out = prepare_out(g / "build" / "preview-run")
    res = test_linux(g, meta, out)
    if not res["ok"]:
        raise KitError(f"preview: test failed; previews not updated (see {out / 'result.json'})")
    pv = g / "preview"
    pv.mkdir(exist_ok=True)
    for c in res["captures"]:
        src = out / c
        dst = pv / src.name
        shutil.copyfile(src, dst)
        print(dst)
    contact = g / "build" / "art-contact.png"
    run([VPY, "-I", g / "art" / "make_art.py", g, "--contact"], timeout=600)
    if contact.is_file():
        shutil.copyfile(contact, pv / "art-contact.png")
        print(pv / "art-contact.png")
    return OK


def cmd_release(a):
    g, meta = load_game(a.game)
    require_tools()
    targets = pick_targets(a, meta, default_all=True)
    work = prepare_out(g / "build" / "release-run")
    built = build(g, meta, targets, work / "build")
    results = {}
    for t in targets:
        out = work / t
        out.mkdir()
        res = test_target(g, meta, t, out, prebuilt=built)
        results[t] = res
        report(res, out, meta["slug"])
        if not res["ok"]:
            raise KitError(f"release gate failed for {t}; dist/ left untouched (see {out / 'result.json'})")
    if "linux" not in targets:
        log("release: note: only the linux package is gate-tested by running it; others are layout-checked")
    dist = g / "dist"
    dist.mkdir(exist_ok=True)
    rel_meta = {"slug": meta["slug"], "released": now_iso(), "source": results[targets[0]]["source"],
                "renpy": RV["full_version"], "artifacts": {}}
    for t in targets:
        art = built[0][t]
        if sha256(art["path"]) != art["sha256"]:
            raise KitError(f"{art['path']} changed after it was tested; not releasing")
        dst = dist / art["path"].name
        tmp = dst.with_name(dst.name + ".part")
        shutil.copyfile(art["path"], tmp)
        tmp.replace(dst)
        rel_meta["artifacts"][t] = {"path": rel(dst, g), "sha256": art["sha256"], "bytes": art["bytes"],
                                    "verified": "booted + testcases" if t == "linux" else "layout-checked, not booted",
                                    "scenarios": f"{sum(s['ok'] for s in results[t]['scenarios'])}/{len(results[t]['scenarios'])}"}
        print(dst)
    (dist / "release.json").write_text(json.dumps(rel_meta, indent=1) + "\n")
    return OK


def cmd_selftest(a):
    import selftest  # tools/selftest.py
    return selftest.main(a, sys.modules[__name__])


def main(argv=None):
    sys.path.insert(0, str(KIT_DIR / "tools"))
    ap = argparse.ArgumentParser(prog="platforms/renpy/kit", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("doctor", help="report installed tools (never installs)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("setup", help="install the Ren'Py SDK (signed checksums), Pillow venv and Xvfb/Mesa sysroot")
    p = sub.add_parser("new", help="create a game from a starter")
    p.add_argument("dest")
    p.add_argument("--slug", required=True)
    p.add_argument("--target")
    p.add_argument("--recipe")
    for name, h in (("build", "assets, lint, launcher distribute -> GAME/build/dist/"),
                    ("play", "print how to play (--launch with a display)"),
                    ("test", "build, run every testcase in the distributed build, write result.json"),
                    ("preview", "captures into GAME/preview/"),
                    ("release", "gate, then copy verified packages to GAME/dist/")):
        p = sub.add_parser(name, help=h)
        p.add_argument("game")
        p.add_argument("--target", help="linux, windows, mac or all (default: the game's target; release: all)")
        if name == "test":
            p.add_argument("--out")
            p.add_argument("--case", action="append", help="run only this testcase (repeatable), e.g. story.title")
        if name == "play":
            p.add_argument("--launch", action="store_true")
    p = sub.add_parser("selftest", help="fresh project in scratch, every path, negative tests, status.json")
    p.add_argument("--scratch")
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return USAGE if e.code else OK
    try:
        return {"doctor": cmd_doctor, "setup": cmd_setup, "new": cmd_new, "build": cmd_build, "play": cmd_play,
                "test": cmd_test, "preview": cmd_preview, "release": cmd_release, "selftest": cmd_selftest}[a.cmd](a)
    except KitError as e:
        log(f"kit: {e}")
        if e.code == MISSING:
            log("run: ./gametime setup --kit renpy   (or platforms/renpy/kit setup)")
        return e.code
    except KeyboardInterrupt:
        return FAIL


if __name__ == "__main__":
    sys.exit(main())
