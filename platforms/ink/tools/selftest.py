"""`platforms/ink/kit selftest`: prove the kit end to end on a scratch copy of the starter.

new (path with a space) and its refusals -> full gate (story + browser) -> byte-identical clean
rebuild and a fresh copy at another path -> a story edit reaches the build and the tests ->
negative cases that must fail: a compile error names file:line, a dead end, an unreachable
ending, a wrong scripted path, a console error in the player, an absolute URL. The negative
cases bound the coverage walk (the planted faults sit near the start); the positive gate runs
it in full. Writes platforms/ink/status.json.
"""
import json
import os
import shutil

FIXTURES = os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), "selftest")


def main(k, a):
    k.require_tools()
    scratch = os.path.abspath(a.scratch) if a.scratch else os.path.join(k.SCRATCH, "ink-selftest")
    real = os.path.realpath(scratch)
    if real in (os.path.realpath(k.ROOT), os.path.realpath(k.KIT)) or real.startswith(os.path.realpath(os.path.join(k.ROOT, "games")) + os.sep):
        k.die(k.USAGE, "refusing scratch dir %s" % scratch)
    if os.path.isdir(scratch):
        shutil.rmtree(scratch)
    os.makedirs(scratch)
    logf = os.path.join(scratch, "selftest.log")
    checks, cmds = [], []

    def check(name, ok, detail=""):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})
        print("%s  %s  %s" % ("PASS" if ok else "FAIL", name, detail), flush=True)
        return ok

    def kit(*argv):
        cmds.append(["platforms/ink/kit"] + [k.rel(x) if os.path.isabs(x) else x for x in argv])
        return k.run([os.path.join(k.KIT, "kit")] + list(argv), logfile=logf)

    slug = "tide-selftest"
    base = os.path.join(scratch, "with space")
    game = os.path.join(base, slug)
    rc = kit("new", game, "--slug", slug, "--target", "web", "--recipe", "interactive-fiction")
    gj = {}
    try:
        gj = k.read_game(game)
    except (OSError, ValueError):
        pass
    brief_same = k.sha256_file(os.path.join(game, "docs", "brief.md")) == k.sha256_file(os.path.join(k.KIT, "starters", "interactive-fiction", "docs", "brief.md")) if gj else False
    check("new (path with a space)", rc == 0 and gj.get("slug") == slug and gj.get("kit") == "ink" and gj.get("starter", {}).get("path") == "starters/interactive-fiction" and brief_same,
          "game.json written; docs/brief.md is the starter placeholder" if gj else "rc=%d" % rc)
    check("new refuses overwrite", kit("new", game, "--slug", slug, "--target", "web", "--recipe", "interactive-fiction") == k.USAGE, "exit 2")
    check("new rejects bad slug", kit("new", os.path.join(base, "x"), "--slug", "Bad_Slug") == k.USAGE, "exit 2")
    check("new rejects unknown recipe", kit("new", os.path.join(base, "y"), "--slug", "yy", "--recipe", "nope") == k.USAGE, "exit 2")
    check("new rejects unknown target", kit("new", os.path.join(base, "z"), "--slug", "zz", "--target", "md") == k.USAGE, "exit 2")

    # The full gate on the fresh game.
    out_a = os.path.join(scratch, "run-a")
    cmds.append(["platforms/ink/kit", "test", k.rel(game), "--target", "web", "--out", k.rel(out_a)])
    ok_a, res_a = k.run_test(game, out_a)
    n_ok = sum(1 for s in res_a["scenarios"] if s["ok"])
    check("test: the full gate passes (story + browser)", ok_a, "%d/%d scenarios" % (n_ok, len(res_a["scenarios"])))
    h1 = res_a["artifact"].get("sha256", "")

    # Clean rebuild in place, then a fresh copy at another path: same bytes.
    shutil.rmtree(os.path.join(game, "dist"), ignore_errors=True)
    rc = k.build(game, logf)
    h2 = k.tree_manifest(os.path.join(game, "dist"))[0] if rc == 0 else ""
    check("clean rebuild is byte-identical", rc == 0 and h1 and h1 == h2, "dist manifest %s vs %s" % (h1[:12], h2[:12]))
    game_b = os.path.join(scratch, "copy-b", slug)
    kit("new", game_b, "--slug", slug, "--target", "web", "--recipe", "interactive-fiction")
    rc = k.build(game_b, logf)
    h3 = k.tree_manifest(os.path.join(game_b, "dist"))[0] if rc == 0 else ""
    check("fresh copy at another path builds the same bytes", rc == 0 and h1 == h3, "dist manifest %s vs %s" % (h1[:12], h3[:12]))

    # A human edit to the story reaches the build and the scripted paths see it.
    main_ink = os.path.join(game_b, "story", "main.ink")
    good_main = open(main_ink, encoding="utf-8").read()
    old_line = "The tide has gone out. All of it. And it has not come back."
    new_line = "The tide has gone out, every drop of it, and the bay lies open like a book."
    paths_file = os.path.join(game_b, "tests", "paths.json")
    good_paths = open(paths_file, encoding="utf-8").read()
    edit_ok = False
    if old_line in good_main:
        with open(main_ink, "w", encoding="utf-8") as f:
            f.write(good_main.replace(old_line, new_line))
        spec = json.loads(good_paths)
        for p in spec["paths"]:
            p.setdefault("expect", {}).setdefault("text", []).append(new_line)
            p["expect"].setdefault("notText", []).append(old_line)
        with open(paths_file, "w", encoding="utf-8") as f:
            json.dump(spec, f, indent=2)
        out_e = os.path.join(scratch, "run-b-story-edit")
        cmds.append(["platforms/ink/kit", "test", k.rel(game_b), "--target", "web", "--out", k.rel(out_e)])
        ok_e, res_e = k.run_test(game_b, out_e, browser=False, walk="skip")
        edit_ok = ok_e
        check("story edit -> rebuild -> every scripted path shows the new line", ok_e,
              "%d/%d scenarios (story level)" % (sum(1 for s in res_e["scenarios"] if s["ok"]), len(res_e["scenarios"])))
    else:
        check("story edit -> rebuild -> every scripted path shows the new line", False, "starter line to edit not found")
    with open(main_ink, "w", encoding="utf-8") as f:
        f.write(good_main)
    with open(paths_file, "w", encoding="utf-8") as f:
        f.write(good_paths)

    # Negative cases. Each must fail, and fail for the planted reason.
    def planted(name, files, expect_name, expect_detail, walk=3000):
        """Copy fixture files into the game, run the gate, restore. Passes when the gate fails
        and the failing scenarios match expect_name / expect_detail."""
        saved = {}
        for rel_path, content in files.items():
            dst = os.path.join(game_b, rel_path)
            saved[dst] = open(dst, encoding="utf-8").read() if os.path.exists(dst) else None
            with open(dst, "w", encoding="utf-8") as f:
                f.write(content)
        out = os.path.join(scratch, "run-negative-%s" % name)
        cmds.append(["platforms/ink/kit", "test", k.rel(game_b), "--target", "web", "--out", k.rel(out)])
        ok, res = k.run_test(game_b, out, browser=False, walk=walk)
        for dst, content in saved.items():
            if content is None:
                os.remove(dst)
            else:
                with open(dst, "w", encoding="utf-8") as f:
                    f.write(content)
        bad = [s for s in res["scenarios"] if not s["ok"]]
        hit = [s for s in bad if expect_name in s["name"] and expect_detail in s.get("detail", "")]
        return (not ok) and bool(hit), bad

    def fixture(name):
        return open(os.path.join(FIXTURES, name), encoding="utf-8").read()

    # 1. A compile error is reported with file and line, and the build fails.
    broken = good_main.replace("~ temp picked = 0", "~ temp picked = 0\n~ picked = undefined_thing + 1", 1)
    line = broken.split("\n").index("~ picked = undefined_thing + 1") + 1
    ok, bad = planted("compile", {"story/main.ink": broken}, "compile", "story/main.ink:%d:" % line)
    check("negative: a compile error fails the build and names file:line", ok,
          "; ".join(s["detail"] for s in bad[:1]) or "gate passed")
    blog = os.path.join(scratch, "broken-build.log")
    with open(main_ink, "w", encoding="utf-8") as f:
        f.write(broken)
    rc = k.run([os.path.join(k.KIT, "kit"), "build", game_b], logfile=blog)
    with open(main_ink, "w", encoding="utf-8") as f:
        f.write(good_main)
    msg = open(blog, encoding="utf-8", errors="replace").read()
    check("negative: `kit build` exits 1 with story/main.ink:%d: error" % line, rc == k.FAILED and ("story/main.ink:%d: error: Unresolved variable: undefined_thing" % line) in msg,
          "rc=%d" % rc)

    # 2. A choice that leads to an end with no ending tag is a dead end.
    dead = good_main + "\n" + fixture("dead_end.ink")
    # First in the hub, so the depth-first walk meets it inside a small bound.
    dead = dead.replace("+ {hours >= 1 && pell_ferry < 3}", "+ [Sit on the old crab pots] -> selftest_dead_end\n+ {hours >= 1 && pell_ferry < 3}", 1)
    ok, bad = planted("dead-end", {"story/main.ink": dead}, "no dead ends", "dead end")
    check("negative: an end without an ending tag is caught as a dead end", ok, "; ".join(s["name"] for s in bad[:3]) or "gate passed")

    # 3. An ending nobody can reach (and its knot) is reported.
    lost = good_main + "\n" + fixture("unreachable_ending.ink")
    ok, bad = planted("unreachable", {"story/main.ink": lost}, "every declared ending is reachable", "unreached: lost", walk="full")
    check("negative: an unreachable ending and knot are reported", ok and any("never reached: selftest_lost" in s.get("detail", "") for s in bad),
          "; ".join("%s (%s)" % (s["name"], s["detail"]) for s in bad[:2]) or "gate passed")

    # 4. A scripted path that expects the wrong ending fails, and only that path.
    spec = json.loads(good_paths)
    spec["paths"][0]["expect"]["ending"] = "dry"
    spec["paths"][0]["name"] = "wrong ending (must fail)"
    ok, bad = planted("wrong-path", {"tests/paths.json": json.dumps(spec, indent=2)}, "wrong ending (must fail)", 'expected ending "dry"', walk="skip")
    check("negative: a path expecting the wrong ending fails (and only it)", ok and len(bad) == 1, "; ".join(s["detail"] for s in bad[:2]) or "gate passed")

    # 5. A console error in the player fails the browser run; `kit test` exits 1.
    player = os.path.join(game_b, "web", "player.js")
    good_player = open(player, encoding="utf-8").read()
    with open(player, "w", encoding="utf-8") as f:
        f.write(good_player + '\nconsole.error("selftest: planted player error");\n')
    out_n = os.path.join(scratch, "run-negative-console")
    rc = kit("test", game_b, "--target", "web", "--out", out_n, "--quick")
    with open(player, "w", encoding="utf-8") as f:
        f.write(good_player)
    try:
        with open(os.path.join(out_n, "result.json")) as f:
            neg_failed = [s for s in json.load(f)["scenarios"] if not s["ok"]]
    except (OSError, ValueError):
        neg_failed = []
    check("negative: a console error in the player fails `kit test` (exit 1)",
          rc == k.FAILED and len(neg_failed) == 1 and "planted player error" in neg_failed[0].get("detail", ""),
          "exit %d; failed: %s" % (rc, "; ".join(s["name"] for s in neg_failed) or "none"))

    # 6. An absolute URL in the player is refused by the bundle check.
    with open(player, "w", encoding="utf-8") as f:
        f.write(good_player + '\n// fetch("https://example.invalid/x")\n')
    blog = os.path.join(scratch, "broken-bundle.log")
    rc = k.run([os.path.join(k.KIT, "kit"), "build", game_b], logfile=blog)
    with open(player, "w", encoding="utf-8") as f:
        f.write(good_player)
    msg = open(blog, encoding="utf-8", errors="replace").read()
    check("negative: an absolute URL in web/ fails the bundle check", rc == k.FAILED and "absolute URL https://example.invalid/x" in msg, "rc=%d" % rc)

    ok = all(c["ok"] for c in checks)
    status = dict(res_a)
    status["commands"] = cmds
    status["scenarios"] = checks + res_a["scenarios"]
    status["targets"] = {"web": {
        "ok": ok,
        "scenarios": "%d/%d" % (sum(1 for s in status["scenarios"] if s["ok"]), len(status["scenarios"])),
        "clean_rebuild_identical": bool(h1 and h1 == h2),
        "path_independent_build": bool(h1 and h1 == h3),
        "story_edit_proof": edit_ok,
    }}
    st = res_a.get("story", {})
    status["starters"] = {"interactive-fiction": {
        "ok": ok_a and edit_ok, "game": res_a["game"], "words": st.get("words"), "endings": st.get("endings"),
        "endings_reached": st.get("endings_reached"), "knots": st.get("knots"), "walk": st.get("walk"),
        "paths": st.get("paths"), "captures": res_a["captures"]}}
    status["timestamp"] = k.now()
    with open(os.path.join(k.KIT, "status.json"), "w") as f:
        json.dump(status, f, indent=2)
        f.write("\n")
    print("status: %s" % k.rel(os.path.join(k.KIT, "status.json")))
    return k.OK if ok else k.FAILED
