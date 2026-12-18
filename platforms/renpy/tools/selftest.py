"""`kit selftest`: prove the Ren'Py kit end to end on fresh projects and write platforms/renpy/status.json.

Every step drives the real `platforms/renpy/kit` entry point as a subprocess, the way the root CLI
and an agent do. Scratch (default .cache/scratch/renpy-selftest/) is wiped only if it carries the
kit's run marker. Steps:
  doctor; a second setup that only reuses; refusals (bad slug, '..', overwrite, wrong kit in
  game.json -> 2; empty tool cache -> 4); `new` in a path with a space; build of all three
  packages; `kit test` for linux (every testcase in the distributed build) and the packaged-only
  windows/mac targets; a deliberately failing assertion that must make `kit test` exit 1; a script
  edit -> rebuild -> a testcase that sees the new line in the rebuilt distribution; a clean copy in
  another path that rebuilds (asset bytes compared, archive differences reported) and passes the
  full suite again; ~/.renpy untouched throughout.
"""
import datetime as dt
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import time
from pathlib import Path

MARK = ".renpy-kit-run"
EDIT_FROM = '"11:52 PM. Radio Kestrel, the smallest station on the coast, is on the air with an audience of one."'
EDIT_TO = '"11:52 PM. Radio Kestrel is on the air, and tonight a selftest is listening."'
EDIT_CASE = '''## Written by the renpy kit selftest: the rebuilt distribution must show the edited first line.
testsuite selftest_edit:
    setup:
        $ import os
        $ _test.screenshot_directory = os.environ.get("GT_SHOTS", "tests/screenshots")

    testcase edit_check:
        description "Script edit -> rebuild -> the new first line is on screen"
        assert screen "main_menu" timeout 60
        click "Start"
        assert "tonight a selftest is listening" timeout 15.0
        assert not "with an audience of one"
        pause 1.0
        screenshot "edited_line.png"
'''


def tree_hashes(root, subdirs):
    out = {}
    for sd in subdirs:
        base = root / sd
        for p in sorted(base.rglob("*")) if base.is_dir() else []:
            if p.is_file() and p.name != ".gen-hash":
                out[str(p.relative_to(root))] = hashlib.sha256(p.read_bytes()).hexdigest()
    return out


def tar_hashes(path):
    out = {}
    with tarfile.open(path) as t:
        for m in t.getmembers():
            if m.isfile():
                name = m.name.split("/", 1)[1] if "/" in m.name else m.name
                out[name] = hashlib.sha256(t.extractfile(m).read()).hexdigest()
    return out


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "renpy-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("renpy kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks, targets = [], {}
    t0 = time.time()
    real_renpy = Path.home() / ".renpy"
    home_before = real_renpy.exists()

    def k(*args, env=None, timeout=3600):
        e = dict(os.environ)
        e.pop("RENPY_KIT_CACHE", None)
        if env:
            e.update(env)
        r = subprocess.run([entry, *[str(x) for x in args]], cwd=root, env=e, timeout=timeout,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
        return r.returncode, r.stdout

    def check(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        kit.log(f"{'PASS' if ok else 'FAIL'} selftest {name}: {detail}")
        return ok

    def result(path):
        return json.loads(path.read_text()) if path.is_file() else {}

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError("toolchain missing: run platforms/renpy/kit setup", 4)
    rc, out = k("setup")
    reused = out.count("setup: reuse")
    fetched = [ln for ln in out.splitlines() if ln.startswith("setup: ") and "reuse" not in ln]
    check("setup-idempotent", rc == 0 and reused == 3 and not fetched,
          f"second setup: exit {rc}, {reused}/3 components reused (SDK, venv, render sysroot), no downloads")

    games = scratch / "my games"                                   # a path with a space in it
    game = games / "static-tea"
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    t1 = time.time()
    rc, out = k("new", game, "--slug", "static-tea", "--target", "linux", "--recipe", "visual-novel")
    meta = result(game / "game.json")
    gen = tree_hashes(game, ["game/images/gen", "game/gui", "game/audio/gen"])
    check("new", rc == 0 and meta.get("slug") == "static-tea" and meta.get("kit") == "renpy" and len(gen) > 80,
          f"exit {rc} in {time.time() - t1:.0f} s, game.json {'ok' if meta else 'missing'}, {len(gen)} generated "
          f"assets, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", "static-tea")
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = scratch / "bad-meta"
    shutil.copytree(game, bad)
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "godot"}))
    rc, _ = k("build", bad)
    check("refuse-bad-metadata", rc == 2, f"build with kit=godot in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, env={"RENPY_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"RENPY_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4, f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    t1 = time.time()
    rc, out = k("build", game, "--target", "all")
    paths = [ln.strip() for ln in out.splitlines() if ln.strip().endswith((".tar.bz2", ".zip"))]
    check("build-all", rc == 0 and len(paths) == 3,
          f"exit {rc} in {time.time() - t1:.0f} s: lint, launcher distribute, layout checks -> "
          + ", ".join(Path(p).name for p in paths))

    base_art = game / "build" / "missing"
    for t in ("linux", "windows", "mac"):
        t1 = time.time()
        rc, out = k("test", game, "--target", t)
        res = result(game / "build" / "test" / t / "result.json")
        sc = res.get("scenarios", [])
        n_ok = sum(s["ok"] for s in sc)
        check(f"test-{t}", rc == 0 and res.get("ok"), f"exit {rc} in {time.time() - t1:.0f} s, {n_ok}/{len(sc)} scenarios"
              + ("" if t == "linux" else " (package built and layout-checked; never booted here)"))
        targets[t] = {"ok": rc == 0 and bool(res.get("ok")), "scenarios": f"{n_ok}/{len(sc)}",
                      "booted": t == "linux",
                      "artifact": res.get("artifact"), "result": kit.rel(game / "build" / "test" / t / "result.json"),
                      "scenario_results": [{"name": s["name"], "ok": s["ok"]} for s in sc]}
        if t == "linux":
            out_dir = game / "build" / "test" / "linux"
            targets[t]["captures"] = [kit.rel(out_dir / c) for c in res.get("captures", [])]
            targets[t]["audio"] = res.get("audio")
            base_art = game / res.get("artifact", {}).get("path", "missing")

    neg = scratch / "negative" / "static-tea"
    shutil.copytree(game, neg, ignore=shutil.ignore_patterns("build"))
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail_case.rpy", neg / "game" / "zz_selftest_fail.rpy")
    rc, out = k("test", neg, "--case", "zz_selftest_must_fail", "--case", "story.title")
    res = result(neg / "build" / "test" / "linux" / "result.json")
    by = {s["name"]: s for s in res.get("scenarios", [])}
    zz = by.get("zz_selftest_must_fail", {})
    check("failing-assertion-exits-nonzero",
          rc == 1 and zz.get("ok") is False and by.get("story.title", {}).get("ok") is True and "ending" in zz.get("detail", ""),
          f"exit {rc} (want 1); zz_selftest_must_fail failed with: {zz.get('detail', 'missing')[:160]}; story.title still passed")

    ed = scratch / "script-edit" / "static-tea"
    shutil.copytree(game, ed, ignore=shutil.ignore_patterns("build"))
    script = ed / "game" / "script.rpy"
    txt = script.read_text()
    if EDIT_FROM not in txt:
        check("script-edit-rebuild-seen", False, f"expected line not in script.rpy; update selftest EDIT_FROM")
    else:
        script.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))         # a human edit: rewrite the first line
        (ed / "game" / "zz_edit_check.rpy").write_text(EDIT_CASE)
        rc, out = k("test", ed, "--case", "selftest_edit.edit_check")
        res = result(ed / "build" / "test" / "linux" / "result.json")
        art = ed / res.get("artifact", {}).get("path", "missing")
        packed = ""
        if art.is_file():
            with tarfile.open(art) as t:
                m = [x for x in t.getmembers() if x.name.endswith("/game/script.rpy")]
                packed = t.extractfile(m[0]).read().decode() if m else ""
        check("script-edit-rebuild-seen", rc == 0 and res.get("ok") and EDIT_TO.strip('"') in packed
              and EDIT_FROM.strip('"') not in packed,
              f"first line rewritten -> `kit test` rebuilt the package (sha256 {res.get('artifact', {}).get('sha256', '?')[:12]}, "
              f"was {kit.sha256(base_art)[:12] if base_art.is_file() else '?'}); packaged script has the new line; "
              f"testcase edit_check saw it on screen and not the old one: exit {rc}")

    clean = scratch / "clean-copy" / "static-tea"
    clean.parent.mkdir(parents=True)
    shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build", "gen", "gui", "*.rpyc", "cache", "saves"))
    t1 = time.time()
    rc, out = k("test", clean)
    res = result(clean / "build" / "test" / "linux" / "result.json")
    gen2 = tree_hashes(clean, ["game/images/gen", "game/gui", "game/audio/gen"])
    same_assets = gen2 == gen
    a1 = tar_hashes(base_art) if base_art.is_file() else {}
    a2 = tar_hashes(clean / res["artifact"]["path"]) if res.get("artifact") else {}
    differ = sorted(n for n in set(a1) | set(a2) if a1.get(n) != a2.get(n))
    same_archive = res.get("artifact", {}).get("sha256") == (kit.sha256(base_art) if base_art.is_file() else None)
    check("clean-rebuild", rc == 0 and res.get("ok") and same_assets and set(a1) == set(a2),
          f"copy without build output or generated assets, other path: regenerated {len(gen2)} assets "
          f"{'byte-identical' if same_assets else 'DIFFERENT'}; package file list identical: {set(a1) == set(a2)}; "
          f"{len(a1) - len(differ)}/{len(a1)} packaged files byte-identical; differing: {differ[:6]}"
          f"{' ...' if len(differ) > 6 else ''}; archive sha256 identical: {same_archive}; "
          f"full suite passed again: exit {rc} in {time.time() - t1:.0f} s")
    determinism = {"generated_assets_identical": same_assets, "archive_identical": same_archive,
                   "packaged_files_differing": differ, "suite_passed_on_both_builds": bool(rc == 0 and res.get("ok"))
                   and targets.get("linux", {}).get("ok", False)}

    home_after = real_renpy.exists()
    check("home-untouched", home_after == home_before,
          f"~/.renpy existed before the selftest: {home_before}, after: {home_after}")

    rev = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": "renpy", "target": "linux+windows+mac", "recipe": "visual-novel",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": rev,
        "tools": {"renpy": kit.RV["full_version"], "xvfb": kit.deb_version("xvfb"),
                  "mesa": kit.deb_version("libglx-mesa0"), "pillow": kit.PINS["python"]["packages"][0].split("==")[1]},
        "commands": [["platforms/renpy/kit", "selftest"]],
        "artifact": targets.get("linux", {}).get("artifact"),
        "launch": "tar xjf static-tea-0.1-linux.tar.bz2 && ./static-tea-0.1-linux/static-tea.sh",
        "scenarios": checks,
        "scope": ("Fresh project from the starter; lint; launcher distribute for linux, windows and mac; the Linux "
                  "package extracted and every native testcase run in it (one process per case, fresh savedir/HOME, "
                  "real GUI clicks and keysyms, read-only assertions) under Xvfb + Mesa llvmpipe with SDL disk-audio "
                  "capture. Windows and macOS packages are layout-checked only, never booted. Not covered: GPU "
                  "drivers, Wayland, audio devices, Android/web/iOS builds (need extra Ren'Py downloads)."),
        "captures": targets.get("linux", {}).get("captures", []),
        "audio": targets.get("linux", {}).get("audio") or {"checked": False},
        "determinism": determinism,
        "blockers": [],
        "limits": ["windows and mac packages are never booted on this host (no such OS)"],
        "targets": targets,
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": kit.now_iso(),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} renpy selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/renpy/status.json")
    return 0 if ok else 1
