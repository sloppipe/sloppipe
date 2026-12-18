"""`kit selftest`: prove the SMS/GG kit end to end on a fresh project and write platforms/sms/status.json.

Every step drives the real `platforms/sms/kit` entry point as a subprocess, the way the root CLI
and an agent do. Scratch (default .cache/scratch/sms-selftest/) is wiped only if it carries the
kit's run marker. Steps:
  doctor; a second setup run reuses everything; refusals (bad slug, '..', overwrite, bad
  game.json, unknown target, missing toolchain -> exit 4); a new game in a path with spaces;
  build + Sega header check for BOTH targets; `kit test --target all` (Genesis Plus GX and
  Gearsystem replays, visual gate with screen size and colour space, sprites per scanline, audio
  gate) per target; a deliberately failing replay that must make `kit test` exit 1; a palette
  edit that collapses two Master System colours, which the build must refuse; an unsolvable level
  the level compiler must refuse; a clean rebuild from a copy in a different path that must give
  identical ROM bytes for both targets; and a human level edit -> rebuild -> replay that must see
  the edited map in the running ROM on both targets (its hash, and a push that used to bump).
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

MARK = ".sms-kit-run"
SLUG = "lamplot"
LEVEL1 = "01-first-light.txt"
EDIT_FROM = "##..#.....\n#@..o...x."     # level 1: a wall above the orb (pushing up bumps)
EDIT_TO = "##........\n#@..o...x."       # a human removes it: the same push now moves the orb
COLLAPSE_FROM = "bg 14 text      250 240 210   sms=3,3,2"
COLLAPSE_TO = "bg 14 text      250 240 210   sms=3,3,3"     # same as bg 9 orb_lt on the SMS


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "sms-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("sms kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks = []
    t0 = time.time()

    def k(*args, env=None, timeout=3600):
        e = dict(os.environ)
        e.pop("SMS_KIT_CACHE", None)
        if env:
            e.update(env)
        r = subprocess.run([entry, *[str(x) for x in args]], cwd=root, env=e, timeout=timeout,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        return r.returncode, r.stdout

    def check(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        kit.log(f"{'PASS' if ok else 'FAIL'} selftest {name}: {detail}")
        return ok

    def result(game, t):
        p = game / "build" / "test" / t / "result.json"
        return p, (json.loads(p.read_text()) if p.is_file() else {})

    def copy(name):
        d = scratch / name / SLUG
        shutil.copytree(game, d, ignore=shutil.ignore_patterns("build", "dist", "preview"))
        return d

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError("toolchain missing: run platforms/sms/kit setup", 4)
    rc, out = k("setup")
    lines = out.splitlines()
    reused = sum(ln.startswith("setup: reuse") for ln in lines)
    work = [ln for ln in lines if ln.startswith(("setup: download", "setup: building", "setup: copied"))]
    check("setup-idempotent", rc == 0 and reused == 4 and not work,
          f"second setup: exit {rc}, {reused}/4 components reused (GBDK-2020, venv, Genesis Plus GX, Gearsystem), "
          "no downloads, no core rebuilds")

    games = scratch / "my games"                     # a path with a space in it
    game = games / SLUG
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", games / "y", "--slug", "y-game", "--target", "nes")
    check("refuse-unknown-target", rc == 2, f"new --target nes: exit {rc} (want 2)")
    rc, out = k("new", game, "--slug", SLUG, "--target", "sms", "--recipe", "action-puzzle")
    meta = json.loads((game / "game.json").read_text()) if (game / "game.json").is_file() else {}
    check("new", rc == 0 and meta.get("slug") == SLUG and meta.get("kit") == "sms",
          f"exit {rc}, game.json {'ok' if meta else 'missing'}, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", SLUG)
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = copy("bad-meta")
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "gameboy"}))
    rc, _ = k("build", bad)
    check("refuse-bad-metadata", rc == 2, f"build with kit=gameboy in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, env={"SMS_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"SMS_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4,
          f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    roms, rom_hash = {}, {}
    rc, out = k("build", game, "--target", "all")
    for t in kit.TARGETS:
        rom = kit.artifact(game, meta, t)
        ok = rc == 0 and rom.is_file()
        hdr, info = kit.romcheck.check(rom.read_bytes(), t) if ok else ([], {})
        roms[t], rom_hash[t] = rom, (info.get("sha256") if ok else None)
        check(f"build-{t}", ok and hdr and all(c["ok"] for c in hdr),
              f"exit {rc}, {kit.rel(rom)} {info.get('bytes')} bytes sha256 {rom_hash[t]}; TMR SEGA header: region "
              f"{info.get('region')}, size code {info.get('size_code')}, checksum {info.get('checksum')}")

    rc, out = k("test", game, "--target", "all")
    targets = {}
    for t in kit.TARGETS:
        res_p, res = result(game, t)
        sc = res.get("scenarios", [])
        n_ok = sum(s["ok"] for s in sc)
        check(f"test-{t}", res.get("ok"),
              f"{n_ok}/{len(sc)} scenarios: header, budget, 3 replays x 2 cores, visual and audio gates")
        targets[t] = {
            "ok": bool(res.get("ok")), "scenarios": f"{n_ok}/{len(sc)}",
            "artifact": {"path": kit.rel(roms[t]), **{x: res.get("artifact", {}).get(x) for x in
                                                      ("sha256", "bytes", "region", "checksum", "size_code")}},
            "result": kit.rel(res_p),
            "captures": [kit.rel(game / c) for c in res.get("captures", [])
                         if c.endswith("@3x.png") or c.endswith(".gif") or c.endswith(".wav")],
            "budget": {x: res.get("budget", {}).get(x) for x in ("rom", "ram", "tiles", "palette",
                                                                 "sprites_per_line_worst")},
            "scenario_results": [{"name": s["name"], "ok": s["ok"], "detail": s["detail"][:240]} for s in sc]}
    check("test-exit", rc == 0, f"`kit test --target all` exit {rc}")

    neg = copy("negative")
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail.txt", neg / "tests" / "replays" / "zz_fail.txt")
    rc, out = k("test", neg, "--target", "all")
    failed = []
    for t in kit.TARGETS:
        failed += [f"{t}:{s['name']}" for s in result(neg, t)[1].get("scenarios", []) if not s["ok"]]
    check("failing-replay-exits-nonzero",
          rc == 1 and failed and all(x.split(":", 1)[1].startswith("zz_fail") for x in failed),
          f"exit {rc} (want 1), failing scenarios {failed}")

    pal = copy("budget-palette")
    pp = pal / "art" / "palette.txt"
    txt = pp.read_text()
    if COLLAPSE_FROM not in txt:
        check("budget-violation-refused", False, "expected palette line not found; update selftest COLLAPSE_FROM")
    else:
        pp.write_text(txt.replace(COLLAPSE_FROM, COLLAPSE_TO, 1))
        rc, out = k("build", pal, "--target", "sms")
        named = "are both" in out and "palette collapsed on sms" in out
        check("budget-violation-refused", rc == 1 and named,
              f"two background colours made identical on the Master System: build exit {rc} (want 1), "
              f"{'names the colliding entries' if named else 'no palette message'}")

    uns = copy("unsolvable")
    lp = uns / "levels" / LEVEL1
    lp.write_text(lp.read_text().replace("#@..o...x.", "#@..o..#x.", 1).replace("..........\n...###", "........#.\n...###", 1))
    rc, out = k("build", uns, "--target", "gg")
    named = "no solution" in out
    check("unsolvable-level-refused", rc == 1 and named,
          f"level 1 with the lantern walled off: build exit {rc} (want 1), "
          f"{'solver says no solution' if named else 'no solver message'}")

    clean = scratch / "clean copy two" / SLUG
    shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build", "dist", "preview"))
    rc, _ = k("build", clean, "--target", "all")
    same = {}
    for t in kit.TARGETS:
        h2 = kit.sha256(kit.artifact(clean, meta, t)) if rc == 0 else None
        same[t] = h2 is not None and h2 == rom_hash[t]
    check("clean-rebuild-identical", rc == 0 and all(same.values()),
          "rebuilt from scratch in a different path: "
          + ", ".join(f"{t} {'identical' if same[t] else 'DIFFERENT'} sha256 {rom_hash[t]}" for t in kit.TARGETS))

    ed = copy("level-edit")
    lvp = ed / "levels" / LEVEL1
    txt = lvp.read_text()
    old_hash = json.loads((game / "build" / "gen" / "levels.json").read_text())["levels"][0]["hash"]
    if EDIT_FROM not in txt:
        check("level-edit-rebuild-replay", False, f"expected rows not in {lvp.name}; update selftest EDIT_FROM")
    else:
        lvp.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))         # a human edit: the wall is gone
        for p in (ed / "tests" / "replays").glob("*.txt"):
            p.unlink()                                              # the stock replays expect the wall
        rc, _ = k("build", ed, "--target", "all")
        gen = ed / "build" / "gen" / "levels.json"
        new_hash = json.loads(gen.read_text())["levels"][0]["hash"] if rc == 0 and gen.is_file() else None
        (ed / "tests" / "replays" / "edit_check.txt").write_text(
            "# Written by the kit selftest: the running ROM must hold the edited level 1 (no wall above the orb).\n"
            "until scene == 0 600\nwait 30\npress 1\nuntil scene == 1 120\nwait 2\n"
            f"expect level_hash == {new_hash}\n"
            "holdu DOWN py == 2 60\nuntil busy == 0 20\nholdu RIGHT px == 4 120\nuntil busy == 0 20\n"
            "press UP\nuntil busy == 0 30\nexpect pushes == 1\nexpect bumps == 0\nexpect py == 1\n"
            "wait 4\nshot3x edited_level1\n")
        rc, _ = k("test", ed, "--target", "all")
        caps = [ed / "build" / "test" / t / f"edit_check.{e}" / "edited_level1@3x.png"
                for t in kit.TARGETS for e in kit.EMUS]
        check("level-edit-rebuild-replay",
              rc == 0 and new_hash is not None and new_hash != old_hash and all(c.is_file() for c in caps),
              f"level 1 hash 0x{old_hash:04X} -> 0x{(new_hash or 0):04X}; `kit test --target all` exit {rc}; on both "
              "targets and both cores the ROM reported the edited hash and the push up that bumped the wall now "
              f"moved the orb; captures {[kit.rel(c) for c in caps[:2]]}")

    rev, dirty = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": "sms", "target": "sms", "recipe": "action-puzzle",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"gbdk-2020": kit.GBDK["version"], **{f"{n}-libretro": c["commit"][:12] for n, c in kit.CORES.items()},
                  "pillow": "13.0.0", "numpy": "2.5.5"},
        "commands": [["platforms/sms/kit", "selftest"]],
        "artifact": targets.get("sms", {}).get("artifact"),
        "launch": "Open the .sms or .gg in any Master System / Game Gear emulator (Genesis Plus GX, Gearsystem, "
                  "Emulicious); D-pad move and push, button 1 start/retry, button 2 restart the level.",
        "scenarios": checks,
        "scope": "Fresh project from the starter, built with GBDK-2020 into a 32 KiB SMS ROM and a 32 KiB GG ROM, "
                 "header- and budget-checked, replayed headless on Genesis Plus GX and Gearsystem with read-only "
                 "debug-block observation, sprites per scanline from shadow OAM, screenshots checked for each "
                 "target's screen size and colour space, PSG peaks and clipping. Not covered: real hardware, PAL, "
                 "the SMS BIOS boot path, Game Gear LCD ghosting, VDP access timing on real silicon.",
        "captures": targets.get("sms", {}).get("captures", []) + targets.get("gg", {}).get("captures", []),
        "audio": {"checked": True, "detail": "PSG peaks and clipping checked per replay run on both cores and targets"},
        "blockers": [],
        "targets": targets,
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} sms selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/sms/status.json")
    return 0 if ok else 1
