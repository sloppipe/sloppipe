"""`kit selftest` for the Godot kit: fresh games from every starter in scratch (path with a space),
full test per recipe (logic, rendered project replays, exported-binary replays, audio), negative
checks, Windows cross-build, clean rebuild comparison, a level edit -> re-record loop, and the
tooling refusals. Writes platforms/godot/status.json.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path


def selftest(k, a) -> int:  # k = the kit module
    t0 = time.time()
    root = Path(os.path.abspath(a.scratch)) if a.scratch else k.REPO / ".cache" / "scratch" / "godot-selftest"
    if root.exists():
        if not (root / ".godot-selftest").exists() and root.resolve() != (k.REPO / ".cache" / "scratch" / "godot-selftest").resolve():
            raise k.KitError(k.USAGE, f"{root} exists and is not a godot selftest scratch dir; refusing to delete it")
        shutil.rmtree(root)
    work = root / "with space"
    work.mkdir(parents=True)
    (root / ".godot-selftest").touch()
    kit = [sys.executable, str(k.KIT_DIR / "kit")]
    tooling: list[dict] = []
    targets: dict = {}
    recipes_out: dict = {}
    all_scen: list[dict] = []
    captures: list[str] = []
    audio_out: dict = {}

    def run(args: list[str], env: dict | None = None, timeout: int = 3600) -> tuple[int, str]:
        e = dict(os.environ)
        e.update(env or {})
        r = subprocess.run(kit + args, cwd=str(k.REPO), env=e, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout + r.stderr

    def add(lst: list, name: str, ok: bool, detail: str) -> None:
        lst.append({"name": name, "ok": bool(ok), "detail": detail})
        k.log(f"[selftest] {'PASS' if ok else 'FAIL'} {name}: {detail}")

    # ---- install state
    code, out = run(["doctor", "--json"])
    add(tooling, "doctor", code == 0, "all required tools present" if code == 0 else out[-300:])
    if code != 0:
        raise k.KitError(k.MISSING, "kit not installed; run ./gametime setup --kit godot")
    code, out = run(["setup"])
    reuse = all(f"{p}: reuse" in out for p in ("godot", "templates", "sysroot"))
    add(tooling, "setup rerun reuses installs", code == 0 and reuse, "godot, templates and sysroot reused; render probe ok" if reuse else out[-400:])

    # ---- tooling refusals
    code, _ = run(["new", str(work / "bad"), "--slug", "Bad_Slug!", "--recipe", "topdown-delivery"])
    add(tooling, "invalid slug refused", code == 2, f"exit {code}")
    empty = root / "no-kit-cache"
    empty.mkdir()
    code, out = run(["doctor", "--json"], env={"GT_GODOT_CACHE": str(empty)})
    add(tooling, "missing dependency -> exit 4", code == 4 and '"ok": false' in out, f"doctor exit {code} with an empty cache")

    for recipe in (a.recipe or k.KIT_META["recipes"]):
        slug = "st-" + recipe
        game = work / slug
        rs: list[dict] = []
        code, out = run(["new", str(game), "--slug", slug, "--recipe", recipe, "--target", "linux"])
        gj = game / "game.json"
        add(rs, "new", code == 0 and gj.is_file(), f"fresh project at {k.rel(game)}" if code == 0 else out[-400:])
        if code != 0:
            recipes_out[recipe] = {"ok": False, "scenarios": rs}
            continue
        code, _ = run(["new", str(game), "--slug", slug, "--recipe", recipe])
        add(rs, "overwrite refused", code == 2, f"exit {code}")
        tdir = game / "build" / "test" / "linux"
        code, out = run(["test", str(game), "--target", "linux"])
        try:
            res = json.loads((tdir / "result.json").read_text())
        except (FileNotFoundError, json.JSONDecodeError):
            res = {"scenarios": [], "captures": [], "audio": {}}
        for s in res["scenarios"]:
            add(rs, s["name"], s["ok"], s.get("detail", ""))
        add(rs, "test exit code", code == 0, f"exit {code}")
        captures += res.get("captures", [])
        audio_out[recipe] = res.get("audio", {})
        art = res.get("artifact", {})
        # negative: a replay whose assertion can never hold must fail on the exported binary
        neg = k.KIT_DIR / "selftest" / "negative.replay"
        code, out = run(["test", str(game), "--target", "linux", "--only", "export", "--replay-file", str(neg), "--out", str(game / "build" / "neg")])
        add(rs, "failing assertion exits nonzero", code == 1, f"exit {code} on the exported binary")
        # bad metadata
        bad = work / (slug + "-badmeta")
        shutil.copytree(game, bad, ignore=shutil.ignore_patterns("build", ".godot"))
        (bad / "game.json").write_text("{not json")
        code, _ = run(["build", str(bad), "--target", "linux"])
        add(rs, "bad game.json refused", code == 2, f"exit {code}")
        shutil.rmtree(bad)
        # windows cross-build
        code, out = run(["test", str(game), "--target", "windows", "--out", str(game / "build" / "test-windows")])
        add(rs, "windows cross-build (not run)", code == 3 and (game / "build" / "windows" / (slug + ".exe")).is_file(),
            f"exit {code} (3 = built and validated, running unsupported)")
        # clean rebuild from a copy without generated state
        clean = work / (slug + "-clean")
        shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build", ".godot", "*.uid", "*.import", "assets"))  # regenerate everything
        code, out = run(["build", str(clean), "--target", "linux"])
        try:
            b2 = json.loads((clean / "build" / "linux" / "build.json").read_text())
            pck_same = b2["pck_sha256"] == art.get("pck_sha256")
            bin_same = b2["binary_sha256"] == art.get("sha256")
            detail = (f"binary {'identical' if bin_same else 'differs'} (it is the unmodified release template: "
                      f"{b2['template_sha256_matches']}); pck {'byte-identical' if pck_same else 'differs'} "
                      f"({b2['pck_bytes']} vs {art.get('pck_bytes')} bytes)")
            add(rs, "clean rebuild", code == 0 and bin_same, detail + ("" if pck_same else "; pck nondeterminism is reported, not hidden"))
            rs[-1]["note"] = "clean copy drops build/, .godot/, *.uid, *.import and generated assets/, then regenerates and re-exports"
            rs[-1]["pck_identical"] = pck_same
        except (FileNotFoundError, json.JSONDecodeError, KeyError):
            add(rs, "clean rebuild", False, out[-400:])
        if recipe == "topdown-delivery":
            _level_edit_loop(k, run, add, rs, clean)
        elif recipe in CONTENT_EDITS:
            _content_edit_loop(k, run, add, rs, clean, recipe)
        shutil.rmtree(clean, ignore_errors=True)
        ok = all(s["ok"] for s in rs)
        recipes_out[recipe] = {"ok": ok, "scenarios": rs, "game": k.rel(game),
                               "artifact": art, "audio": res.get("audio", {})}
        all_scen += [dict(s, name=f"{recipe}:{s['name']}") for s in rs]

    lin = [s for s in all_scen if "windows" not in s["name"]]
    win = [s for s in all_scen if "windows" in s["name"]]
    targets["linux"] = {"ok": bool(lin) and all(s["ok"] for s in lin), "scenarios": f"{sum(s['ok'] for s in lin)}/{len(lin)}",
                        "scope": "fresh projects; logic + rendered (Xvfb/llvmpipe) replays in the editor runtime and the exported release binary; audio via Movie Maker PCM"}
    targets["windows"] = {"ok": bool(win) and all(s["ok"] for s in win), "scenarios": f"{sum(s['ok'] for s in win)}/{len(win)}",
                          "scope": "export-only: cross-built and PE/pck validated, never run"}
    ok = all(s["ok"] for s in tooling) and all(r["ok"] for r in recipes_out.values())
    status = {
        "contract": 1, "kit": "godot", "target": "linux", "recipe": ",".join(recipes_out), "game": "(selftest scratch)",
        "paths": "relative to the repo root",
        "source": k.git_rev(), "tools": {"godot": k.GV["version"], "xvfb": k._deb_version("xvfb"), "mesa": k._deb_version("libglx-mesa0")},
        "commands": [["./gametime", "selftest", "--kit", "godot"]],
        "artifact": {}, "launch": "see each recipe's artifact",
        "scenarios": [dict(s, name="tooling:" + s["name"]) for s in tooling] + all_scen,
        "scope": "Fresh games in scratch (path with a space) from every starter; headless logic tests; rendered replays with real "
                 "input event injection (keys, pad buttons and axes, mouse) and read-only state checks under user-space Xvfb + Mesa llvmpipe, in the editor runtime "
                 "and in the exported Linux release binary; Movie Maker PCM audio check; Windows export validated but not run. "
                 "Not proven: hardware GPU rendering, real audio device, physical gamepads and mice, Windows runtime.",
        "captures": captures, "audio": audio_out, "blockers": [], "limits": ["Windows builds are cross-built only (no Windows runtime here)"],
        "timestamp": k.now_iso(), "seconds": round(time.time() - t0),
        "targets": targets, "recipes": recipes_out,
    }
    (k.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    for s in status["scenarios"]:
        print(f"{'PASS' if s['ok'] else 'FAIL'}  {s['name']:55} {s.get('detail', '')[:110]}")
    print(f"selftest {'OK' if ok else 'FAILED'} in {status['seconds']} s; status: {k.rel(k.KIT_DIR / 'status.json')}")
    return k.OK if ok else k.FAIL


def _level_edit_loop(k, run, add, rs: list, game: Path) -> None:
    """Content workflow: edit the ASCII level, rebuild, see the old replay desync, re-record, pass."""
    lvl = game / "levels" / "level1.txt"
    rows = lvl.read_text().splitlines()
    # swap doors 1 and 2: same layout, different targets -> the recorded route no longer fits
    text = "\n".join(rows).replace("1", "@").replace("2", "1").replace("@", "2") + "\n"
    lvl.write_text(text)
    out = game / "build" / "edit-check"
    k.do_import(game)
    old = k.run_replay(game, game / "tests" / "replays" / "full_run.replay", out / "old", mode="logic", display=None)
    add(rs, "level edit: old replay detects the change", not old["ok"], "fails as expected: " + old["detail"][:120])
    code, outp = run(["record", str(game), str(game / "tests" / "replays" / "plans" / "full_run.plan")])
    rec = [ln for ln in outp.splitlines() if ln.startswith("recorded ")]
    add(rs, "level edit: plan re-recorded", code == 0, rec[0] if rec else f"exit {code}")
    if code == 0:
        code, outp = run(["test", str(game), "--target", "linux", "--only", "project", "--replay", "full_run", "--no-movie",
                          "--out", str(out / "new")])
        add(rs, "level edit: new replay passes rendered", code == 0, f"exit {code}")


def _pf_grid_edit(text: str, cells: list[tuple[int, int]], ch: str) -> str:
    """Set grid cells (x, y; rows counted after the `;` note lines) of a platformer level."""
    lines = text.splitlines()
    grid = [i for i, ln in enumerate(lines) if ln and not ln.startswith(";")]
    for x, y in cells:
        row = list(lines[grid[y]])
        row[x] = ch
        lines[grid[y]] = "".join(row)
    return "\n".join(lines) + "\n"


def _ts_waves_edit(text: str, broken: bool) -> str:
    data = json.loads(text)
    if broken:
        data["waves"][0]["spawns"][0]["enemy"] = "no-such-enemy"
    else:
        data["waves"][0]["spawns"][0]["count"] = int(data["waves"][0]["spawns"][0]["count"]) + 3
    return json.dumps(data, indent=1) + "\n"


# Per-recipe content workflow: which data file to edit, how (a playable edit that moves the
# recorded timing, and a broken one the validators must catch), and which replay to re-record.
CONTENT_EDITS = {
    "platformer": {"file": "levels/level1.txt", "replay": "mechanics",
                   "what": "a two-tile rock added at column 27 of stage 1",
                   "edit": lambda t: _pf_grid_edit(t, [(26, 16), (26, 17)], "#"),
                   "broken": lambda t: _pf_grid_edit(t, [(20, 17)], "P")},
    "twin-stick": {"file": "data/waves.json", "replay": "mechanics",
                   "what": "three more enemies in wave 1",
                   "edit": lambda t: _ts_waves_edit(t, False),
                   "broken": lambda t: _ts_waves_edit(t, True)},
}


def _content_edit_loop(k, run, add, rs: list, game: Path, recipe: str) -> None:
    """Content workflow: edit a data file, see the old replay desync, re-record, pass rendered;
    then a broken edit must fail the logic tests (the validators)."""
    spec = CONTENT_EDITS[recipe]
    path = game / spec["file"]
    orig = path.read_text()
    path.write_text(spec["edit"](orig))
    out = game / "build" / "edit-check"
    replay = game / "tests" / "replays" / (spec["replay"] + ".replay")
    k.do_import(game)
    old = k.run_replay(game, replay, out / "old", mode="logic", display=None)
    add(rs, "content edit: old replay detects the change", not old["ok"],
        spec["what"] + "; fails as expected: " + old["detail"][:110] if not old["ok"] else spec["what"] + "; old replay still passed")
    code, outp = run(["record", str(game), str(game / "tests" / "replays" / "plans" / (spec["replay"] + ".plan"))])
    rec = [ln for ln in outp.splitlines() if ln.startswith("recorded ")]
    add(rs, "content edit: plan re-recorded", code == 0, rec[0] if rec else f"exit {code}: {outp[-200:]}")
    if code == 0:
        code, outp = run(["test", str(game), "--target", "linux", "--only", "project", "--replay", spec["replay"], "--no-movie",
                          "--out", str(out / "new")])
        add(rs, "content edit: new replay passes rendered", code == 0, f"exit {code}")
    path.write_text(spec["broken"](orig))
    code, outp = run(["test", str(game), "--target", "linux", "--only", "logic", "--out", str(out / "broken")])
    fails = [ln.strip() for ln in outp.splitlines() if ln.startswith("FAIL")]
    add(rs, "broken content fails the logic tests", code == 1, f"exit {code}: " + (fails[0][:140] if fails else outp[-140:]))
    path.write_text(orig)
