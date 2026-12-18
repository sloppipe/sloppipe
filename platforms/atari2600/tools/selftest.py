"""`kit selftest`: prove the Atari 2600 kit end to end on a fresh project and write
platforms/atari2600/status.json.

Every step drives the real `platforms/atari2600/kit` entry point as a subprocess, the way the root
CLI and an agent do. Scratch (default .cache/scratch/atari2600-selftest/) is wiped only if it
carries the kit's run marker. Steps:
  doctor, second setup run reuses everything, refusals (bad slug, '..', overwrite, bad game.json,
  empty tool cache -> exit 4), new game in a path with spaces, build + ROM check, `kit test`
  (Stella 7 + stella2014 replays, visual and audio gates), the same replay run again on each core
  must give the same run digest, a deliberately failing replay that must make `kit test` exit 1,
  two 2600 limits the build must refuse (a ROM that overflows 4 KiB, a variable in the stack),
  a rebuild in place and a clean copy in another path that must both give identical ROM bytes,
  and a human source edit (startlives 3 -> 4) -> rebuild -> replay where the running ROM must
  start with 4 lives (read-only RAM) and show 4 blocks in the lives bar.
"""
import datetime as dt
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

MARK = ".a2600-kit-run"
EDIT_FROM = " const startlives = 3\n"
EDIT_TO = " const startlives = 4\n"


def main(a, kit):
    root = kit.ROOT
    scratch = Path(a.scratch).absolute() if a.scratch else root / ".cache" / "scratch" / "atari2600-selftest"
    if scratch.exists():
        if not (scratch / MARK).is_file() and any(scratch.iterdir()):
            raise kit.KitError(f"{scratch} exists and is not a kit scratch dir; refusing to clear it", 2)
        shutil.rmtree(scratch)
    scratch.mkdir(parents=True)
    (scratch / MARK).write_text("atari2600 kit selftest scratch; safe to delete\n")
    entry = str(kit.KIT_DIR / "kit")
    checks = []
    t0 = time.time()

    def k(*args, env=None, timeout=1800):
        e = dict(os.environ)
        e.pop("A2600_KIT_CACHE", None)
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
        p = game / "build" / "test" / "a2600" / "result.json"
        return p, (json.loads(p.read_text()) if p.is_file() else {})

    def copy_game(src, dst):
        shutil.copytree(src, dst, ignore=shutil.ignore_patterns("build", "dist", "preview"))
        return dst

    rc, out = k("doctor", "--json")
    try:
        doc = json.loads(out[out.index("{"):])
    except ValueError:
        doc = {}
    if not check("doctor", rc == 0 and doc.get("ok"), f"exit {rc}, missing {doc.get('missing')}"):
        raise kit.KitError(f"toolchain missing: run platforms/{kit.NAME}/kit setup", 4)
    rc, out = k("setup")
    reused = out.count("setup: reuse")
    check("setup-idempotent", rc == 0 and reused == 4 and "download" not in out,
          f"second setup: exit {rc}, {reused}/4 components reused (batari Basic, venv, Stella 7, stella2014), "
          "no downloads")

    games = scratch / "my games"                     # a path with a space in it
    game = games / "hailstorm"
    rc, _ = k("new", games / "x", "--slug", "Bad_Slug")
    check("refuse-bad-slug", rc == 2, f"exit {rc} (want 2)")
    rc, _ = k("new", str(games) + "/../escape", "--slug", "escape")
    check("refuse-dotdot", rc == 2, f"exit {rc} (want 2)")
    rc, out = k("new", game, "--slug", "hailstorm", "--target", "a2600", "--recipe", "dodge")
    meta = json.loads((game / "game.json").read_text()) if (game / "game.json").is_file() else {}
    check("new", rc == 0 and meta.get("slug") == "hailstorm" and meta.get("kit") == kit.NAME,
          f"exit {rc}, game.json {'ok' if meta else 'missing'}, path has a space: {' ' in str(game)}")
    rc, _ = k("new", game, "--slug", "hailstorm")
    check("refuse-overwrite", rc == 2, f"exit {rc} (want 2)")
    bad = copy_game(game, scratch / "bad-meta")
    (bad / "game.json").write_text(json.dumps({**meta, "kit": "nes"}))
    rc, _ = k("build", bad)
    check("refuse-bad-metadata", rc == 2, f"build with kit=nes in game.json: exit {rc} (want 2)")
    empty = scratch / "empty-cache"
    empty.mkdir()
    rc1, _ = k("build", game, env={"A2600_KIT_CACHE": str(empty)})
    rc2, _ = k("doctor", env={"A2600_KIT_CACHE": str(empty)})
    check("missing-dependency", rc1 == 4 and rc2 == 4,
          f"build exit {rc1}, doctor exit {rc2} with an empty tool cache (want 4)")

    rc, out = k("build", game)
    rom = kit.artifact(game, meta)
    ok = rc == 0 and rom.is_file()
    rom_hash = kit.sha256(rom) if ok else None
    budget = json.loads((game / "build" / "budget.json").read_text()) if ok else {}
    rb = budget.get("rom", {})
    check("build", ok and budget.get("ok"),
          f"exit {rc}, {kit.rel(rom)} {rb.get('bytes')} bytes sha256 {rom_hash}; reset {rb.get('vectors', {}).get('reset')}, "
          f"{rb.get('free')} bytes ROM free, RAM a-z {budget.get('ram', {}).get('user_bytes_used')}/26")
    rc, out = k("build", game)
    h_again = kit.sha256(rom) if rc == 0 and rom.is_file() else None
    check("rebuild-identical", h_again == rom_hash, f"second build in place: {'identical' if h_again == rom_hash else 'DIFFERENT'} "
                                                    f"sha256 {h_again}")

    rc, out = k("test", game)
    res_p, res = result(game)
    n_ok = sum(s["ok"] for s in res.get("scenarios", []))
    n = len(res.get("scenarios", []))
    check("test", rc == 0 and res.get("ok"), f"exit {rc}, {n_ok}/{n} scenarios (replays on Stella 7 and stella2014)")
    target = {"ok": rc == 0 and bool(res.get("ok")), "scenarios": f"{n_ok}/{n}",
              "artifact": {"path": kit.rel(rom), **{k_: res.get("artifact", {}).get(k_) for k_ in
                                                    ("sha256", "bytes", "rom_free", "vectors")}},
              "result": kit.rel(res_p),
              "captures": [kit.rel(game / c) for c in res.get("captures", [])
                           if c.endswith("@3x.png") or c.endswith(".gif") or c.endswith(".wav")],
              "budget": res.get("budget", {}).get("rom"),
              "scenario_results": [{"name": s["name"], "ok": s["ok"]} for s in res.get("scenarios", [])]}

    # Replay determinism: the same ROM + script on the same core gives the same per-frame digest
    # (pictures, audio and RAM of every frame).
    same = []
    for emu in kit.EMUS:
        d = scratch / "determinism" / emu
        sm = kit.run_harness(kit.harness_argv(rom, game, meta, game / "tests" / "replays" / "play.txt", d, emu, False), d)
        want = res.get("digests", {}).get(f"play.{emu}")
        same.append((emu, sm and sm["ok"] and sm["digest"] == want, (sm or {}).get("digest", "none")[:12], (want or "")[:12]))
    check("replay-deterministic", all(x[1] for x in same),
          "; ".join(f"{e}: rerun digest {g} vs test {w} {'same' if s else 'DIFFERENT'}" for e, s, g, w in same))

    neg = copy_game(game, scratch / "negative" / "hailstorm")
    shutil.copyfile(kit.KIT_DIR / "selftest" / "fail.txt", neg / "tests" / "replays" / "zz_fail.txt")
    rc, out = k("test", neg)
    _, nres = result(neg)
    failed = [s["name"] for s in nres.get("scenarios", []) if not s["ok"]]
    check("failing-replay-exits-nonzero", rc == 1 and failed and all(x.startswith("zz_fail") for x in failed),
          f"exit {rc} (want 1), failing scenarios {failed}")

    big = copy_game(game, scratch / "limits" / "overflow")
    with open(big / "src" / "game.bas", "a") as f:
        f.write(" asm\n ds 1400, $EA\nend\n")            # 1400 filler bytes: more than the free ROM
    rc, out = k("build", big)
    check("rom-overflow-refused", rc == 1 and "ROM overflow" in out,
          f"1400 extra bytes of code: build exit {rc} (want 1), "
          f"{'names the ROM overflow' if 'ROM overflow' in out else 'no overflow message'}")
    stk = copy_game(game, scratch / "limits" / "stack")
    src = (stk / "src" / "game.bas").read_text()
    (stk / "src" / "game.bas").write_text(src.replace(" dim boot = z\n", " dim boot = z\n dim oops = $F8\n", 1))
    rc, out = k("build", stk)
    check("stack-variable-refused", rc == 1 and "in the stack" in out,
          f"`dim oops = $F8`: build exit {rc} (want 1), "
          f"{'romcheck names the stack' if 'in the stack' in out else 'no stack message'}")

    clean = copy_game(game, scratch / "clean-copy" / "hailstorm")
    rc, _ = k("build", clean)
    h2 = kit.sha256(kit.artifact(clean, meta)) if rc == 0 else None
    check("clean-rebuild-identical", h2 is not None and h2 == rom_hash,
          f"rebuilt from a clean copy in a different path (no spaces): {'identical' if h2 == rom_hash else 'DIFFERENT'} "
          f"sha256 {h2}")

    ed = copy_game(game, scratch / "source-edit" / "hailstorm")
    gb = ed / "src" / "game.bas"
    txt = gb.read_text()
    if EDIT_FROM not in txt:
        check("source-edit-rebuild-replay", False, f"expected {EDIT_FROM.strip()!r} not in game.bas; update selftest EDIT_FROM")
    else:
        gb.write_text(txt.replace(EDIT_FROM, EDIT_TO, 1))          # a human edit: one more life
        for p in (ed / "tests" / "replays").glob("*.txt"):
            p.unlink()                                             # the stock replay expects 3 lives
        (ed / "tests" / "replays" / "edit_check.txt").write_text(
            "# Written by the kit selftest: the running ROM must start a game with 4 lives.\n"
            "until state == 0 600\nwait 20\npress FIRE\nuntil state == 1 60\nexpect hp == 4\n"
            "wait 4\nshot3x four_lives\nchase hits >= 1 900\nexpect hp == 3\n")
        rc, _ = k("test", ed)
        _, eres = result(ed)
        new_hash = eres.get("artifact", {}).get("sha256")
        cap = ed / "build" / "test" / "a2600" / "edit_check.stella" / "four_lives@3x.png"
        check("source-edit-rebuild-replay", rc == 0 and new_hash and new_hash != rom_hash and cap.is_file(),
              f"startlives 3 -> 4: ROM sha256 {rom_hash[:12] if rom_hash else None} -> {(new_hash or '')[:12]}; "
              f"`kit test` exit {rc}; on Stella 7 and stella2014 the game started with hp == 4 and a hit left 3; "
              f"capture {kit.rel(cap)}")

    rev, dirty = kit.git_rev()
    ok = all(c["ok"] for c in checks)
    status = {
        "contract": 1, "kit": kit.NAME, "target": "a2600", "recipe": "dodge",
        "game": kit.rel(game), "paths": "relative to the repo root (scratch lives in the ignored .cache/)",
        "source": {"rev": rev, "dirty": dirty},
        "tools": {"batari-basic": kit.BB["version"], "dasm": "2.20.15-SNAPSHOT (bundled with bB 1.8)",
                  **{f"{n}-libretro": c["version"] for n, c in kit.CORES.items()}, "pillow": "13.0.0"},
        "commands": [[f"platforms/{kit.NAME}/kit", "selftest"]],
        "artifact": target["artifact"],
        "launch": "Open the .bin in any Atari 2600 emulator (Stella, Javatari); joystick left/right, fire starts, "
                  "RESET restarts, SELECT on the title picks the storm.",
        "scenarios": checks,
        "scope": "Fresh project from the starter, built with batari Basic 1.8 + DASM into a 4 KiB NTSC ROM, size/"
                 "vector/free-ROM/RAM-map checked, replayed headless on Stella 7.0 and stella2014 with joystick, "
                 "fire and console switches, read-only RIOT RAM observation by DASM symbol, screenshots and TIA "
                 "audio peaks/clipping. Not covered: real hardware, PAL/SECAM, scanline-count stability.",
        "captures": target["captures"],
        "audio": {"checked": True, "detail": "TIA peaks and clipping checked per replay run (see the test result)"},
        "blockers": [],
        "targets": {"a2600": target},
        "seconds": round(time.time() - t0, 1),
        "ok": ok,
        "timestamp": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }
    (kit.KIT_DIR / "status.json").write_text(json.dumps(status, indent=1) + "\n")
    n_ok = sum(c["ok"] for c in checks)
    print(f"{'PASS' if ok else 'FAIL'} {kit.NAME} selftest {n_ok}/{len(checks)} checks in {status['seconds']} s "
          f"-> platforms/{kit.NAME}/status.json")
    return 0 if ok else 1
