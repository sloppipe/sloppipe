"""`kit selftest`: prove the NES kit end to end on a fresh project and write platforms/nes/status.json.

Every step drives the real `platforms/nes/kit` entry point as a subprocess, the way the root CLI
and an agent do. Scratch (default .cache/scratch/nes-selftest/) is wiped only if it carries the
kit's run marker. Steps:
  doctor, second setup run reuses everything, refusals (bad slug, '..', overwrite, bad game.json,
  missing toolchain -> exit 4), new game in a path with spaces, build + iNES check, `kit test`
  (FCEUmm + Mesen replays, visual, sprites-per-scanline and audio gates), a deliberately failing
  replay that must make `kit test` exit 1, a level breaking the NES sprite budget that the build
  must refuse, a clean rebuild from a copy in a different path that must give identical ROM
  bytes, and a human level edit -> rebuild -> replay that must see the edited map in the running
  ROM (its hash, and a walk across where the thorns used to be).
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

MARK = ".nes-kit-run"
LEVEL1 = "01-first-steps.txt"
EDIT_FROM = ".@..*..^^.####*."          # level 1 ground row with the thorns
EDIT_TO = ".@..*.....####*."            # a human removes them
CROWD_ROW = "..bbbb.........."            # 4 beetles in one row: hero + beetles > 8 sprites on a line


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "nes-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("nes kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks = []
    t0 = time.time()

    def k(*args, env=None, timeout=1800):
        e = dict(os.environ)
        e.pop("NES_KIT_CACHE", None)
        if env:
            e.update(env)
        r = subprocess.run([entry, *[str(x) for x in args]], cwd=root, env=e, timeout=timeout,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        return r.returncode, r.stdout

    def check(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        kit.log(f"{'PASS' if ok else 'FAIL'} selftest {name}: {detail}")
        return ok

    def result(game):
        p = game / "build" / "test" / "nes" / "result.json"
        return p, (json.loads(p.read_text()) if p.is_file() else {})

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError("toolchain missing: run platforms/nes/kit setup", 4)
    rc, out = k("setup")
    reused = out.count("setup: reuse")
    check("setup-idempotent", rc == 0 and reused == 4 and "download" not in out,
          f"second setup: exit {rc}, {reused}/4 components reused (cc65, venv, FCEUmm, Mesen), no downloads")

    games = scratch / "my games"                     # a path with a space in it
    game = games / "leafhop"
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    rc, out = k("new", game, "--slug", "leafhop", "--target", "nes", "--recipe", "platformer")
    meta = json.loads((game / "game.json").read_text()) if (game / "game.json").is_file() else {}
    check("new", rc == 0 and meta.get("slug") == "leafhop" and meta.get("kit") == "nes",
          f"exit {rc}, game.json {'ok' if meta else 'missing'}, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", "leafhop")
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = scratch / "bad-meta"
    shutil.copytree(game, bad, ignore=shutil.ignore_patterns("build"))
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "genesis"}))
    rc, _ = k("build", bad)
    check("refuse-bad-metadata", rc == 2, f"build with kit=genesis in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, env={"NES_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"NES_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4, f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    rc, out = k("build", game)
    rom = kit.artifact(game, meta)
    ok = rc == 0 and rom.is_file()
    rom_hash = kit.sha256(rom) if ok else None
    hdr_checks, info = kit.romcheck.check(rom.read_bytes()) if ok else ([], {})
    check("build", ok and all(c["ok"] for c in hdr_checks),
          f"exit {rc}, {kit.rel(rom)} {info.get('bytes')} bytes sha256 {rom_hash}; iNES: mapper {info.get('mapper')}, "
          f"PRG {info.get('prg_kib')} KiB, CHR {info.get('chr_kib')} KiB, {info.get('mirroring')} mirroring, "
          f"vectors {info.get('vectors')}")
    rc, out = k("test", game)
    res_p, res = result(game)
    n_ok = sum(s["ok"] for s in res.get("scenarios", []))
    n = len(res.get("scenarios", []))
    check("test", rc == 0 and res.get("ok"), f"exit {rc}, {n_ok}/{n} scenarios (replays on FCEUmm and Mesen)")
    target = {"ok": rc == 0 and bool(res.get("ok")), "scenarios": f"{n_ok}/{n}",
              "artifact": {"path": kit.rel(rom), **{k_: res.get("artifact", {}).get(k_) for k_ in
                                                    ("sha256", "bytes", "mapper", "prg_kib", "chr_kib", "mirroring")}},
              "result": kit.rel(res_p),
              "captures": [kit.rel(game / c) for c in res.get("captures", [])
                           if c.endswith("@3x.png") or c.endswith(".gif") or c.endswith(".wav")],
              "budget": {key: res.get("budget", {}).get(key) for key in ("prg", "ram", "chr", "palettes",
                                                                         "sprites_per_line_worst")},
              "scenario_results": [{"name": s["name"], "ok": s["ok"]} for s in res.get("scenarios", [])]}

    neg = scratch / "negative" / "leafhop"
    shutil.copytree(game, neg, ignore=shutil.ignore_patterns("build"))
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail.txt", neg / "tests" / "replays" / "zz_fail.txt")
    rc, out = k("test", neg)
    _, nres = result(neg)
    failed = [s["name"] for s in nres.get("scenarios", []) if not s["ok"]]
    check("failing-replay-exits-nonzero", rc == 1 and failed and all(x.startswith("zz_fail") for x in failed),
          f"exit {rc} (want 1), failing scenarios {failed}")

    crowd = scratch / "budget" / "leafhop"
    shutil.copytree(game, crowd, ignore=shutil.ignore_patterns("build"))
    lv = crowd / "levels" / "03-crowd.txt"
    rows = ["................"] * 11 + [CROWD_ROW.replace("..b", ".@b", 1), "################"]
    rows[5] = "..........G....."
    rows[6] = "..........#....."
    lv.write_text("; name: CROWD\n" + "\n".join(rows) + "\n")
    rc, out = k("build", crowd)
    check("budget-violation-refused", rc == 1 and "8 sprites per scanline" in out,
          f"a level with 4 beetles in one row: build exit {rc} (want 1), "
          f"{'names the sprites-per-scanline limit' if '8 sprites per scanline' in out else 'no budget message'}")

    clean = scratch / "clean-copy" / "leafhop"
    shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build"))
    rc, _ = k("build", clean)
    h2 = kit.sha256(kit.artifact(clean, meta)) if rc == 0 else None
    check("clean-rebuild-identical", h2 is not None and h2 == rom_hash,
          f"rebuilt from scratch in a different path (no spaces): {'identical' if h2 == rom_hash else 'DIFFERENT'} "
          f"sha256 {h2}")

    ed = scratch / "level-edit" / "leafhop"
    shutil.copytree(game, ed, ignore=shutil.ignore_patterns("build"))
    lvp = ed / "levels" / LEVEL1
    txt = lvp.read_text()
    old_hash = json.loads((game / "build" / "gen" / "levels.json").read_text())["levels"][0]["hash"]
    if EDIT_FROM not in txt:
        check("level-edit-rebuild-replay", False, f"expected row {EDIT_FROM!r} not in {lvp.name}; update selftest EDIT_FROM")
    else:
        lvp.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))        # a human edit: the thorns are gone
        for p in (ed / "tests" / "replays").glob("*.txt"):
            p.unlink()                                             # the stock replays expect the thorns
        rc, _ = k("build", ed)
        new_hash = json.loads((ed / "build" / "gen" / "levels.json").read_text())["levels"][0]["hash"] if rc == 0 else None
        (ed / "tests" / "replays" / "edit_check.txt").write_text(
            "# Written by the kit selftest: the running ROM must hold the edited level 1 (no thorns).\n"
            "until scene == 0 600\nwait 10\npress START\nuntil scene == 1 120\nwait 2\n"
            f"expect level_hash == {new_hash}\n"
            "holdu RIGHT px >= 144 200\nexpect deaths == 0\nexpect scene == 1\nexpect py == 208\n"
            "wait 2\nshot3x edited_level1\n")
        rc, _ = k("test", ed)
        _, eres = result(ed)
        cap = ed / "build" / "test" / "nes" / "edit_check.mesen" / "edited_level1@3x.png"
        check("level-edit-rebuild-replay", rc == 0 and new_hash is not None and new_hash != old_hash and cap.is_file(),
              f"level 1 hash 0x{old_hash:04X} -> 0x{(new_hash or 0):04X}; `kit test` exit {rc}; on FCEUmm and Mesen "
              f"the ROM reported the edited hash and the hero walked across where the thorns were without dying; "
              f"capture {kit.rel(cap)}")

    rev, dirty = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": "nes", "target": "nes", "recipe": "platformer",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"cc65": kit.CC65["version"], **{f"{n}-libretro": c["commit"][:12] for n, c in kit.CORES.items()},
                  "pillow": "13.0.0"},
        "commands": [["platforms/nes/kit", "selftest"]],
        "artifact": target["artifact"],
        "launch": "Open the .nes in any NES emulator (Mesen, FCEUX, Nestopia); D-pad run, A jump, SELECT restart, START.",
        "scenarios": checks,
        "scope": "Fresh project from the starter, built with cc65 into an NROM-256 iNES ROM, header- and budget-checked, "
                 "replayed headless on FCEUmm and Mesen with read-only debug-block observation, sprites per scanline "
                 "from shadow OAM, screenshots and APU peaks/clipping. Not covered: real hardware, PAL, CRT overscan.",
        "captures": target["captures"],
        "audio": {"checked": True, "detail": "APU peaks and clipping checked per replay run (see the test result)"},
        "blockers": [],
        "targets": {"nes": target},
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} nes selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/nes/status.json")
    return 0 if ok else 1
