"""`kit selftest`: prove the kit end to end on a fresh project and write platforms/gameboy/status.json.

Every step drives the real `platforms/gameboy/kit` entry point as a subprocess, the way the root
CLI and an agent do. Scratch (default .cache/scratch/gameboy-selftest/) is wiped only if it carries
the kit's run marker. Steps:
  doctor, second setup run reuses everything, refusals (bad slug, '..', overwrite, bad game.json,
  missing toolchain -> exit 4), new game in a path with spaces, build + ROM check for dmg and gbc,
  `kit test` per target (PyBoy + mGBA replays, DMG fallback for .gbc, visual and audio gates),
  a deliberately failing replay that must make `kit test` exit 1, a clean rebuild from a copy in a
  different path that must give identical ROM bytes, and a human level edit -> rebuild -> replay
  that must observe the edited map's hash in the running ROM.
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

MARK = ".gameboy-kit-run"
EDIT_FROM = " #  .   #"
EDIT_TO = " #  .  ##"


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "gameboy-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("gameboy kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks = []
    t0 = time.time()

    def k(*args, env=None, timeout=1200):
        e = dict(os.environ)
        e.pop("GAMEBOY_KIT_CACHE", None)
        if env:
            e.update(env)
        r = subprocess.run([entry, *[str(x) for x in args]], cwd=root, env=e, timeout=timeout,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        return r.returncode, r.stdout

    def check(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        kit.log(f"{'PASS' if ok else 'FAIL'} selftest {name}: {detail}")
        return ok

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError("toolchain missing: run platforms/gameboy/kit setup", 4)
    rc, out = k("setup")
    reused = out.count("setup: reuse")
    check("setup-idempotent", rc == 0 and reused == 3 and "download" not in out,
          f"second setup: exit {rc}, {reused}/3 components reused, no downloads")

    games = scratch / "my games"                       # a path with a space in it
    game = games / "pocket-garden"
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    rc, out = k("new", game, "--slug", "pocket-garden", "--target", "gbc", "--recipe", "puzzle")
    meta = json.loads((game / "game.json").read_text()) if (game / "game.json").is_file() else {}
    check("new", rc == 0 and meta.get("slug") == "pocket-garden" and meta.get("kit") == "gameboy",
          f"exit {rc}, game.json {'ok' if meta else 'missing'}, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", "pocket-garden")
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = scratch / "bad-meta"
    shutil.copytree(game, bad, ignore=shutil.ignore_patterns("build"))
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "genesis"}))
    rc, _ = k("build", bad, "--target", "dmg")
    check("refuse-bad-metadata", rc == 2, f"build with kit=genesis in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, "--target", "dmg", env={"GAMEBOY_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"GAMEBOY_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4, f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    hashes, targets = {}, {}
    for t in ("dmg", "gbc"):
        rc, out = k("build", game, "--target", t)
        rom = kit.artifact(game, meta, t)
        ok = rc == 0 and rom.is_file()
        hashes[t] = kit.sha256(rom) if ok else None
        check(f"build-{t}", ok, f"exit {rc}, {kit.rel(rom)} sha256 {hashes[t]}")
        rc, out = k("test", game, "--target", t)
        res_p = game / "build" / "test" / t / "result.json"
        res = json.loads(res_p.read_text()) if res_p.is_file() else {}
        n_ok = sum(s["ok"] for s in res.get("scenarios", []))
        n = len(res.get("scenarios", []))
        check(f"test-{t}", rc == 0 and res.get("ok"), f"exit {rc}, {n_ok}/{n} scenarios")
        targets[t] = {"ok": rc == 0 and bool(res.get("ok")), "scenarios": f"{n_ok}/{n}",
                      "artifact": {"path": kit.rel(rom), **{k_: res.get("artifact", {}).get(k_) for k_ in
                                                            ("sha256", "bytes", "cgb_flag", "title")}},
                      "result": kit.rel(res_p),
                      "captures": [kit.rel(game / c) for c in res.get("captures", []) if c.endswith("@3x.png")
                                   or c.endswith(".gif") or c.endswith(".wav")],
                      "scenario_results": [{"name": s["name"], "ok": s["ok"]} for s in res.get("scenarios", [])]}

    neg = scratch / "negative" / "pocket-garden"
    shutil.copytree(game, neg, ignore=shutil.ignore_patterns("build"))
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail.txt", neg / "tests" / "replays" / "zz_fail.txt")
    rc, out = k("test", neg, "--target", "dmg")
    res_p = neg / "build" / "test" / "dmg" / "result.json"
    res = json.loads(res_p.read_text()) if res_p.is_file() else {}
    failed = [s["name"] for s in res.get("scenarios", []) if not s["ok"]]
    check("failing-replay-exits-nonzero", rc == 1 and failed and all(n.startswith("zz_fail") for n in failed),
          f"exit {rc} (want 1), failing scenarios {failed}")

    clean = scratch / "clean-copy" / "pocket-garden"
    shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build"))
    same = []
    for t in ("dmg", "gbc"):
        rc, _ = k("build", clean, "--target", t)
        h = kit.sha256(kit.artifact(clean, meta, t)) if rc == 0 else None
        same.append(h == hashes[t] and h is not None)
    check("clean-rebuild-identical", all(same),
          f"rebuilt from scratch in a different path (no spaces): dmg {'identical' if same[0] else 'DIFFERENT'}, "
          f"gbc {'identical' if same[1] else 'DIFFERENT'}")

    ed = scratch / "level-edit" / "pocket-garden"
    shutil.copytree(game, ed, ignore=shutil.ignore_patterns("build"))
    lv = ed / "levels" / "02-two-pots.txt"
    txt = lv.read_text()
    old = json.loads((game / "build" / "gen" / "solutions.json").read_text())
    if EDIT_FROM not in txt:
        check("level-edit", False, f"expected row {EDIT_FROM!r} not in {lv.name}; update selftest EDIT_FROM")
    else:
        lv.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))     # a human edit: one new wall in level 2
        rc, _ = k("build", ed, "--target", "gbc")
        new = json.loads((ed / "build" / "gen" / "solutions.json").read_text()) if rc == 0 else {}
        nh = new.get("hash", {}).get("2")
        (ed / "tests" / "replays" / "edit_check.txt").write_text(
            "# Written by the kit selftest: the running ROM must hold the edited level 2.\n"
            "idle busy == 0\nuntil scene == 0 600\npress START\nuntil scene == 1 120\nmoves @1\n"
            "until scene == 1 300\nexpect level == 2\n"
            f"expect level_hash == {nh}\nwait 2\nshot3x edited_level2\nmoves @2\nuntil scene == 2 30\n"
            "expect solved == 2\n")
        rc, _ = k("test", ed, "--target", "gbc")
        res_p = ed / "build" / "test" / "gbc" / "result.json"
        res = json.loads(res_p.read_text()) if res_p.is_file() else {}
        cap = ed / "build" / "test" / "gbc" / "edit_check.pyboy.cgb" / "edited_level2@3x.png"
        check("level-edit-rebuild-replay", rc == 0 and nh is not None and nh != old["hash"]["2"] and cap.is_file(),
              f"level 2 hash 0x{old['hash']['2']:04X} -> 0x{(nh or 0):04X}, par {len(old['solutions']['2'])} -> "
              f"{len(new.get('solutions', {}).get('2', ''))}; `kit test` exit {rc}; ROM showed the edited map "
              f"(expect level_hash) on PyBoy and mGBA; capture {kit.rel(cap)}")

    rev, dirty = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": "gameboy", "target": "dmg+gbc", "recipe": "puzzle",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"gbdk-2020": kit.GBDK["version"], "sdcc": "4.6.2 (bundled)", "pyboy": "2.9.0",
                  "mgba-libretro": kit.MGBA["version"], "pillow": "13.0.0"},
        "commands": [["platforms/gameboy/kit", "selftest"]],
        "artifact": targets.get("gbc", {}).get("artifact"),
        "launch": "Open the .gbc (or .gb) in any GB/GBC emulator; D-pad, B undo, SELECT restart, START.",
        "scenarios": checks,
        "scope": "Fresh project from the starter, built for both targets, header-checked, replayed headless on "
                 "PyBoy and mGBA with read-only debug-block observation, screenshots and APU peaks; the .gbc also "
                 "in DMG mode. Not covered: real hardware, SameBoy, link cable, save RAM.",
        "captures": [c for t in targets.values() for c in t["captures"]],
        "audio": {"checked": True, "detail": "APU peaks checked per replay run (see per-target results)"},
        "blockers": [],
        "targets": targets,
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} gameboy selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/gameboy/status.json")
    return 0 if ok else 1
