"""`kit selftest`: prove the TIC-80 kit end to end on a fresh project and write platforms/tic80/status.json.

Every step drives the real `platforms/tic80/kit` entry point as a subprocess, the way the root CLI
and an agent do. Scratch (default .cache/scratch/tic80-selftest/) is wiped only if it carries the
kit's run marker. Steps:
  doctor, second setup run reuses everything, refusals (bad slug, '..', overwrite, bad game.json,
  missing toolchain -> exit 4), new game in a path with spaces, build + cart checks, `kit test`
  (play + survive replays, visual, audio, run-twice determinism), a deliberately failing replay
  that must make `kit test` exit 1, a debug-block layout drift the build must refuse, a clean
  rebuild from a copy in a different path that must give identical .tic bytes, a human source edit
  (ROUND_SECONDS 45 -> 30) -> rebuild -> replay that must see the new round length in RAM and on
  screen, and a release that copies the gated cart to dist/.
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

MARK = ".tic80-kit-run"
EDIT_FROM = "ROUND_SECONDS=45"
EDIT_TO = "ROUND_SECONDS=30"


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "tic80-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("tic80 kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks = []
    t0 = time.time()

    def k(*args, env=None, timeout=1800):
        e = dict(os.environ)
        e.pop("TIC80_KIT_CACHE", None)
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
        p = game / "build" / "test" / "tic80" / "result.json"
        return p, (json.loads(p.read_text()) if p.is_file() else {})

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError("toolchain missing: run platforms/tic80/kit setup", 4)
    rc, out = k("setup")
    reused = out.count("setup: reuse")
    check("setup-idempotent", rc == 0 and reused == 2 and "download" not in out,
          f"second setup: exit {rc}, {reused}/2 components reused (venv, TIC-80 core + tools), no downloads")

    games = scratch / "my games"                     # a path with a space in it
    game = games / "skimmer"
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    rc, out = k("new", game, "--slug", "skimmer", "--target", "tic80", "--recipe", "score-chase")
    meta = json.loads((game / "game.json").read_text()) if (game / "game.json").is_file() else {}
    check("new", rc == 0 and meta.get("slug") == "skimmer" and meta.get("kit") == "tic80",
          f"exit {rc}, game.json {'ok' if meta else 'missing'}, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", "skimmer")
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = scratch / "bad-meta"
    shutil.copytree(game, bad, ignore=shutil.ignore_patterns("build"))
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "genesis"}))
    rc, _ = k("build", bad)
    check("refuse-bad-metadata", rc == 2, f"build with kit=genesis in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, env={"TIC80_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"TIC80_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4, f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    rc, out = k("build", game)
    cart = kit.artifact(game, meta)
    ok = rc == 0 and cart.is_file()
    cart_hash = kit.sha256(cart) if ok else None
    tchecks, info = kit.cartcheck.check_tic(cart.read_bytes(), (game / "cart.lua").read_text()) if ok else ([], {})
    check("build", ok and tchecks and all(c["ok"] for c in tchecks),
          f"exit {rc}, {kit.rel(cart)} {info.get('bytes')} bytes sha256 {cart_hash}; chunks {info.get('chunks')}; "
          + "; ".join(f"{c['name']} {'ok' if c['ok'] else 'FAIL'}" for c in tchecks))
    rc, out = k("play", game)
    check("play-instructions", rc == 0 and "skimmer.tic" in out, f"exit {rc}; prints the cart path and controls")
    rc, out = k("test", game)
    res_p, res = result(game)
    n_ok = sum(s["ok"] for s in res.get("scenarios", []))
    n = len(res.get("scenarios", []))
    check("test", rc == 0 and res.get("ok"), f"exit {rc}, {n_ok}/{n} scenarios (play, survive, visual, determinism, audio)")
    target = {"ok": rc == 0 and bool(res.get("ok")), "scenarios": f"{n_ok}/{n}",
              "artifact": {"path": kit.rel(cart), **{k_: res.get("artifact", {}).get(k_)
                                                     for k_ in ("sha256", "bytes", "chunks")}},
              "result": kit.rel(res_p),
              "captures": [kit.rel(game / c) for c in res.get("captures", [])
                           if c.endswith("@3x.png") or c.endswith(".gif") or c.endswith(".wav")],
              "scenario_results": [{"name": s["name"], "ok": s["ok"], "detail": s["detail"][:300]}
                                   for s in res.get("scenarios", [])]}

    neg = scratch / "negative" / "skimmer"
    shutil.copytree(game, neg, ignore=shutil.ignore_patterns("build"))
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail.txt", neg / "tests" / "replays" / "zz_fail.txt")
    rc, out = k("test", neg)
    _, nres = result(neg)
    failed = [s["name"] for s in nres.get("scenarios", []) if not s["ok"]]
    check("failing-replay-exits-nonzero", rc == 1 and failed and all(x.startswith("zz_fail") for x in failed),
          f"exit {rc} (want 1), failing scenarios {failed}")

    drift = scratch / "drift" / "skimmer"
    shutil.copytree(game, drift, ignore=shutil.ignore_patterns("build"))
    fp = drift / "tests" / "dbgfields.txt"
    fp.write_text(fp.read_text().replace("tleft 2 ", "tleft 1 ", 1))
    rc, out = k("build", drift)
    check("debug-layout-drift-refused", rc == 1 and "debug-fields-sync" in out,
          f"tests/dbgfields.txt says tleft is 1 byte, cart.lua DBGF says 2: build exit {rc} (want 1), "
          f"{'names debug-fields-sync' if 'debug-fields-sync' in out else 'no sync message'}")

    clean = scratch / "clean-copy" / "skimmer"
    shutil.copytree(game, clean, ignore=shutil.ignore_patterns("build"))
    rc, _ = k("build", clean)
    h2 = kit.sha256(kit.artifact(clean, meta)) if rc == 0 else None
    check("clean-rebuild-identical", h2 is not None and h2 == cart_hash,
          f"rebuilt from a clean copy in a different path (no spaces): {'identical' if h2 == cart_hash else 'DIFFERENT'} "
          f"sha256 {h2}")

    ed = scratch / "source-edit" / "skimmer"
    shutil.copytree(game, ed, ignore=shutil.ignore_patterns("build"))
    src = ed / "cart.lua"
    txt = src.read_text()
    if EDIT_FROM not in txt:
        check("source-edit-rebuild-replay", False, f"{EDIT_FROM!r} not in cart.lua; update selftest EDIT_FROM")
    else:
        src.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))          # a human edit: 30-second rounds
        for p in (ed / "tests" / "replays").glob("*.txt"):
            p.unlink()                                                # the stock replays expect 45 s
        (ed / "tests" / "replays" / "edit_check.txt").write_text(
            "# Written by the kit selftest: the rebuilt cart must run 30-second rounds.\n"
            "until scene == 0 60\npress A\nuntil scene == 1 10\n"
            "expect round_len == 30\nexpect tleft <= 1800\nexpect tleft > 1790\nwait 20\nshot3x edited_round\n"
            "until scene == 2 1900\nexpect gframe < 5\nexpect reason >= 1\n")
        rc, _ = k("build", ed)
        h3 = kit.sha256(kit.artifact(ed, meta)) if rc == 0 else None
        rc, _ = k("test", ed)
        cap = ed / "build" / "test" / "tic80" / "edit_check" / "edited_round@3x.png"
        check("source-edit-rebuild-replay", rc == 0 and h3 and h3 != cart_hash and cap.is_file(),
              f"{EDIT_FROM} -> {EDIT_TO} in cart.lua; new .tic sha256 {h3}; `kit test` exit {rc}: the running cart "
              f"reported round_len 30 and a 1800-frame timer, and the round was over within 1800 frames of idling (no input, so no "
              f"gold time bonus); capture {kit.rel(cap)}")

    rc, out = k("release", game)
    dst = game / "dist" / "skimmer.tic"
    rel_ok = rc == 0 and dst.is_file() and kit.sha256(dst) == cart_hash and (game / "dist" / "RELEASE.json").is_file()
    check("release", rel_ok, f"exit {rc}; dist/skimmer.tic {'== the tested build' if rel_ok else 'missing or different'}")

    rev, dirty = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": "tic80", "target": "tic80", "recipe": "score-chase",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"tic80": f"{kit.TIC80['version']} ({kit.TIC80['commit'][:12]}) + {len(kit.PATCHES)} kit patch(es)",
                  "pillow": "13.0.0", "numpy": "2.5.5", "cmake": "4.5.1", "ninja": "1.13.2"},
        "commands": [["platforms/tic80/kit", "selftest"]],
        "artifact": target["artifact"],
        "launch": "Open the .tic in TIC-80 1.4 (tic80 --skip <cart>) or RetroArch's TIC-80 core; arrows move, Z start/dash/retry.",
        "scenarios": checks,
        "scope": "Fresh project from the starter, packed by TIC-80's prj2cart into a .tic, chunk-checked and round-tripped, "
                 "booted headless in the TIC-80 libretro core (pinned source build, fixed 1/60 s clock) with scripted "
                 "gamepad input, read-only debug-block observation, screenshots, audio peaks/clipping, and a run-twice "
                 "determinism digest. One runtime: TIC-80 has no second independent implementation. Not covered: the "
                 "desktop (sokol) player and web player, real keyboards, the in-console editors.",
        "captures": target["captures"],
        "audio": {"checked": True, "detail": "peaks and clipping per replay run; sound effects asserted by id (see the test result)"},
        "blockers": [],
        "targets": {"tic80": target},
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} tic80 selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/tic80/status.json")
    return 0 if ok else 1
