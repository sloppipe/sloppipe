"""Tests for the root ./gametime CLI (stdlib unittest).

Run: python3 -m unittest discover -s tests/cli -v
Each test copies ./gametime into a temp repo with fake kits; nothing touches platforms/ or games/.
The real Genesis selftest runs only with GAMETIME_SLOW=1 (needs Docker and the built cores).
"""
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CLI = os.path.join(REPO, "gametime")

FAKE_KIT = textwrap.dedent('''\
    #!/usr/bin/env python3
    import json, os, sys
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
    with open(os.path.join(root, "calls.log"), "a") as f:
        f.write(json.dumps(sys.argv[1:]) + "\\n")
    cmd = sys.argv[1]
    if cmd == "doctor":
        print(json.dumps({"kit": "fake", "ok": os.environ.get("FAKE_MISSING") is None, "tools": [],
                          "missing": ["thing"] if os.environ.get("FAKE_MISSING") else []}))
        sys.exit(4 if os.environ.get("FAKE_MISSING") else 0)
    if cmd == "new":
        dest = sys.argv[2]
        a = sys.argv[3:]
        os.makedirs(dest)
        json.dump({"contract": 1, "slug": a[a.index("--slug") + 1], "kit": "fake",
                   "target": a[a.index("--target") + 1], "recipe": a[a.index("--recipe") + 1]},
                  open(os.path.join(dest, "game.json"), "w"))
        sys.exit(0)
    sys.exit(int(os.environ.get("FAKE_RC", "0")))
    ''')


class CliTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="gametime test ")  # a space in every path
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(self.root, "games"))
        shutil.copy(CLI, os.path.join(self.root, "gametime"))
        self.make_kit("fake", caps=["doctor", "new", "build", "play", "test", "release", "selftest", "setup"])

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def make_kit(self, name, caps, kit_json=None, exe=True, targets=("t1", "t2")):
        d = os.path.join(self.root, "platforms", name)
        os.makedirs(d)
        meta = kit_json if kit_json is not None else json.dumps({
            "contract": 1, "kit": name, "title": "Fake kit",
            "targets": [{"id": t, "title": t.upper(), "artifact": "rom"} for t in targets],
            "recipes": ["puzzle", "platformer"], "default_target": targets[0], "default_recipe": "puzzle",
            "capabilities": caps})
        with open(os.path.join(d, "kit.json"), "w") as f:
            f.write(meta)
        if exe:
            p = os.path.join(d, "kit")
            with open(p, "w") as f:
                f.write(FAKE_KIT)
            os.chmod(p, os.stat(p).st_mode | stat.S_IXUSR)

    def run_cli(self, *args, env=None, cwd=None):
        e = dict(os.environ)
        e.update(env or {})
        p = subprocess.run([sys.executable, os.path.join(self.root, "gametime")] + list(args),
                           capture_output=True, text=True, cwd=cwd or self.root, env=e, timeout=60)
        return p.returncode, p.stdout, p.stderr

    def calls(self):
        p = os.path.join(self.root, "calls.log")
        if not os.path.exists(p):
            return []
        with open(p) as f:
            return [json.loads(line) for line in f]

    # --- new: input validation -------------------------------------------------
    def test_bad_slugs_rejected_before_kit_runs(self):
        for slug in ("Bad", "-lead", "a", "x" * 42, "../escape", "a/b", "sp ace", "dot.dot"):
            rc, _, err = self.run_cli("new", slug, "--kit", "fake")
            self.assertEqual(rc, 2, slug)
            self.assertIn("slug", err)
        self.assertEqual(self.calls(), [])

    def test_dest_traversal_and_protected_places_refused(self):
        bad = ["../outside", "games/../platforms/x", os.path.join(self.root, "platforms", "fake", "x"),
               os.path.join(self.root, "games", "other-name"), self.root, os.path.join(self.root, ".git", "x")]
        for dest in bad:
            rc, _, err = self.run_cli("new", "good-slug", "--kit", "fake", "--dest", dest)
            self.assertEqual(rc, 2, dest)
        self.assertEqual(self.calls(), [])

    def test_overwrite_refused(self):
        os.makedirs(os.path.join(self.root, "games", "taken"))
        rc, _, err = self.run_cli("new", "taken", "--kit", "fake")
        self.assertEqual(rc, 2)
        self.assertIn("overwrite", err)
        self.assertEqual(self.calls(), [])

    def test_unknown_kit_target_recipe(self):
        self.assertEqual(self.run_cli("new", "abc", "--kit", "nope")[0], 2)
        self.assertEqual(self.run_cli("new", "abc", "--kit", "../fake")[0], 2)
        self.assertEqual(self.run_cli("new", "abc", "--kit", "fake", "--target", "zz")[0], 2)
        self.assertEqual(self.run_cli("new", "abc", "--kit", "fake", "--recipe", "zz")[0], 2)
        self.assertEqual(self.calls(), [])

    def test_new_default_dest_and_defaults(self):
        rc, out, err = self.run_cli("new", "pocket-garden", "--kit", "fake")
        self.assertEqual(rc, 0, err)
        dest = os.path.join(self.root, "games", "pocket-garden")
        self.assertEqual(self.calls(), [["new", dest, "--slug", "pocket-garden", "--target", "t1", "--recipe", "puzzle"]])

    def test_path_with_spaces_end_to_end(self):
        dest = os.path.join(self.tmp, "scratch dir", "my game")
        rc, _, err = self.run_cli("new", "spaced", "--kit", "fake", "--target", "t2", "--recipe", "platformer",
                                  "--dest", dest)
        self.assertEqual(rc, 0, err)
        rc, _, err = self.run_cli("build", dest)
        self.assertEqual(rc, 0, err)
        self.assertEqual(self.calls()[-1], ["build", dest, "--target", "t2"])
        rc, _, err = self.run_cli("test", dest, "--out", os.path.join(self.tmp, "run out"))
        self.assertEqual(rc, 0, err)
        self.assertEqual(self.calls()[-1], ["test", dest, "--target", "t2", "--out", os.path.join(self.tmp, "run out")])

    def test_kit_that_writes_no_game_json_is_an_error(self):
        self.make_kit("lazy", caps=["new"])
        kit = os.path.join(self.root, "platforms", "lazy", "kit")
        with open(kit, "w") as f:
            f.write("#!/bin/sh\nmkdir -p \"$2\"\nexit 0\n")
        rc, _, err = self.run_cli("new", "lazy-game", "--kit", "lazy")
        self.assertEqual(rc, 1)
        self.assertIn("game.json", err)

    # --- discovery is data-only ------------------------------------------------
    def test_list_reports_junk_without_executing_configs(self):
        g = os.path.join(self.root, "games")
        os.makedirs(os.path.join(g, "junk"))
        with open(os.path.join(g, "junk", "game.json"), "w") as f:
            f.write("{not json")
        os.makedirs(os.path.join(g, "array"))
        with open(os.path.join(g, "array", "game.json"), "w") as f:
            f.write("[1, 2]")
        pwned = os.path.join(self.tmp, "PWNED")
        os.makedirs(os.path.join(g, "legacy", "src", "boot"))
        with open(os.path.join(g, "legacy", "game.conf"), "w") as f:
            f.write("ROM=dist/x.bin\n$(touch '%s')\ntouch '%s'\n" % (pwned, pwned))
        open(os.path.join(g, "legacy", "src", "boot", "rom_head.c"), "w").close()
        os.makedirs(os.path.join(g, "good"))
        with open(os.path.join(g, "good", "game.json"), "w") as f:
            json.dump({"contract": 1, "slug": "good", "kit": "fake", "target": "t1", "recipe": "puzzle"}, f)
        self.make_kit("broken", caps=[], kit_json="{{{")
        rc, out, err = self.run_cli("list", "--json")
        self.assertEqual(rc, 0, err)
        data = json.loads(out)
        games = {x["slug"]: x for x in data["games"]}
        self.assertFalse(games["junk"]["valid"])
        self.assertIn("game.json", games["junk"]["error"])
        self.assertFalse(games["array"]["valid"])
        self.assertTrue(games["good"]["valid"])
        self.assertEqual((games["legacy"]["kit"], games["legacy"]["target"]), ("genesis", "md"))
        kits = {k["kit"]: k for k in data["kits"]}
        self.assertFalse(kits["broken"]["valid"])
        self.assertTrue(kits["fake"]["valid"])
        rc, out, _ = self.run_cli("list")
        self.assertEqual(rc, 0)
        self.assertIn("INVALID", out)
        self.assertFalse(os.path.exists(pwned), "list executed a game config")
        self.assertEqual(self.calls(), [], "list ran a kit")

    # --- exit codes ------------------------------------------------------------
    def test_unsupported_capability_exits_3_with_reason(self):
        os.makedirs(os.path.join(self.root, "games", "g1"))
        with open(os.path.join(self.root, "games", "g1", "game.json"), "w") as f:
            json.dump({"contract": 1, "slug": "g1", "kit": "fake", "target": "t1"}, f)
        rc, _, err = self.run_cli("preview", "g1")
        self.assertEqual(rc, 3)
        self.assertIn("preview", err)
        self.assertEqual(self.calls(), [])

    def test_missing_executable_exits_3(self):
        self.make_kit("noexe", caps=["selftest"], exe=False)
        rc, _, err = self.run_cli("selftest", "--kit", "noexe")
        self.assertEqual(rc, 3)
        self.assertIn("entry point", err)

    def test_kit_exit_codes_pass_through(self):
        os.makedirs(os.path.join(self.root, "games", "g2"))
        with open(os.path.join(self.root, "games", "g2", "game.json"), "w") as f:
            json.dump({"contract": 1, "slug": "g2", "kit": "fake", "target": "t1"}, f)
        for rc_in, rc_out in (("0", 0), ("1", 1), ("3", 3), ("4", 4), ("77", 1)):
            rc, _, err = self.run_cli("test", "g2", env={"FAKE_RC": rc_in})
            self.assertEqual(rc, rc_out, rc_in)
        rc, _, err = self.run_cli("build", "g2", env={"FAKE_RC": "4"})
        self.assertIn("setup --kit fake", err)

    def test_doctor_missing_dep_exits_4_and_json(self):
        rc, out, _ = self.run_cli("doctor", "--json", "--kit", "fake", env={"FAKE_MISSING": "1"})
        self.assertEqual(rc, 4)
        self.assertFalse(json.loads(out)["ok"])
        rc, out, _ = self.run_cli("doctor", "--json", "--kit", "fake")
        self.assertEqual(rc, 0)
        self.assertTrue(json.loads(out)["ok"])

    def test_usage_errors_exit_2(self):
        self.assertEqual(self.run_cli()[0], 2)
        self.assertEqual(self.run_cli("bogus")[0], 2)
        self.assertEqual(self.run_cli("build", "no-such-game")[0], 2)
        self.assertEqual(self.run_cli("new", "abc")[0], 2)  # --kit required
        self.assertEqual(self.run_cli("--help")[0], 0)

    def test_legacy_game_refuses_release_and_preview(self):
        g = os.path.join(self.root, "games", "old")
        os.makedirs(os.path.join(g, "src", "boot"))
        open(os.path.join(g, "game.conf"), "w").close()
        open(os.path.join(g, "src", "boot", "rom_head.c"), "w").close()
        self.make_kit("genesis", caps=["build", "release", "preview"], targets=("md",))
        for cmd in ("release", "preview"):
            rc, _, err = self.run_cli(cmd, "old")
            self.assertEqual(rc, 3, cmd)
            self.assertIn("legacy", err)
        rc, _, _ = self.run_cli("build", "old")
        self.assertEqual(rc, 0)
        self.assertEqual(self.calls(), [["build", g, "--target", "md"]])

    def test_status_and_recipes_json(self):
        os.makedirs(os.path.join(self.root, "recipes"))
        with open(os.path.join(self.root, "recipes", "puzzle.md"), "w") as f:
            f.write("# Puzzle: push blocks\n")
        rc, out, _ = self.run_cli("recipes", "--json")
        self.assertEqual(rc, 0)
        rows = {r["recipe"]: r for r in json.loads(out)["recipes"]}
        self.assertEqual(rows["puzzle"]["kits"], ["fake"])
        self.assertEqual(rows["puzzle"]["title"], "Puzzle: push blocks")
        self.assertIsNone(rows["platformer"]["doc"])
        rc, out, _ = self.run_cli("status", "--json")
        self.assertEqual(rc, 0)
        self.assertIn("error", json.loads(out)["kits"]["fake"])


class RealRepoTest(unittest.TestCase):

    def test_every_starter_ships_a_brief(self):
        """Kit conformance (docs/KIT-CONTRACT.md): each starter and template/ has docs/brief.md (read-only)."""
        platforms = os.path.join(REPO, "platforms")
        starters = []
        for kit in sorted(os.listdir(platforms)):
            kd = os.path.join(platforms, kit)
            if not os.path.isfile(os.path.join(kd, "kit.json")):
                continue
            sd = os.path.join(kd, "starters")
            if os.path.isdir(sd):
                starters += [os.path.join(sd, n) for n in sorted(os.listdir(sd)) if os.path.isdir(os.path.join(sd, n))]
            if os.path.isdir(os.path.join(kd, "template")):
                starters.append(os.path.join(kd, "template"))
        self.assertGreaterEqual(len(starters), 13)
        def brief_ok(starter):
            p = os.path.join(starter, "docs", "brief.md")
            if not os.path.isfile(p):
                return False
            with open(p, encoding="utf-8") as f:
                return f.read().startswith("# Brief")
        missing = [os.path.relpath(s, REPO) for s in starters if not brief_ok(s)]
        self.assertEqual(missing, [], "starters without a docs/brief.md placeholder")

    @unittest.skipUnless(os.environ.get("GAMETIME_SLOW") == "1", "set GAMETIME_SLOW=1 (Docker, about 2 min)")
    def test_genesis_selftest(self):
        # Default scratch (.cache/scratch/genesis-selftest) so status.json keeps repo-relative paths.
        p = subprocess.run([sys.executable, CLI, "selftest", "--kit", "genesis"],
                           capture_output=True, text=True, timeout=900)
        self.assertEqual(p.returncode, 0, p.stdout[-2000:] + p.stderr[-2000:])
        with open(os.path.join(REPO, "platforms", "genesis", "status.json")) as f:
            st = json.load(f)
        self.assertTrue(st["targets"]["md"]["ok"])


if __name__ == "__main__":
    unittest.main()
