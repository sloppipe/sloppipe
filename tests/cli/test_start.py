"""Tests for the owner's start request (docs/sloppipe/CONTENT.md section 3, settings.json `start`):
validation, `new` picking it up, flags overriding it, the brief, the context pack, `list --json`, and the
request being ignored once the kit game exists.

Run: python3 -m unittest discover -s tests/cli -v
Each test builds a throwaway git repository with a copy of the CLI and a fake kit; nothing touches the
real content/.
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
UPLOAD_TYPES = os.path.join("sloppipe", "src", "server", "content", "upload-types.json")

# `new` copies the starter and writes game.json with what it was asked for, and logs every call.
FAKE_KIT = textwrap.dedent('''\
    #!/usr/bin/env python3
    import json, os, shutil, sys
    kit = os.path.dirname(os.path.realpath(__file__))
    root = os.path.dirname(os.path.dirname(kit))
    with open(os.path.join(root, "calls.log"), "a") as f:
        f.write(json.dumps(sys.argv[1:]) + "\\n")
    cmd, a = sys.argv[1], sys.argv[2:]
    if cmd == "new":
        dest = a[0]
        shutil.copytree(os.path.join(kit, "starter"), dest)
        json.dump({"contract": 1, "slug": a[a.index("--slug") + 1], "kit": os.path.basename(kit),
                   "target": a[a.index("--target") + 1], "recipe": a[a.index("--recipe") + 1]},
                  open(os.path.join(dest, "game.json"), "w"))
    sys.exit(0)
    ''')


class StartTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="gametime start "))
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(self.root, "games"))
        os.makedirs(os.path.join(self.root, "lib"))
        shutil.copy(os.path.join(REPO, "gametime"), os.path.join(self.root, "gametime"))
        shutil.copy(os.path.join(REPO, "lib", "gametime_agent.py"), os.path.join(self.root, "lib", "gametime_agent.py"))
        shutil.copytree(os.path.join(REPO, "content", "templates"), os.path.join(self.root, "content", "templates"))
        os.makedirs(os.path.dirname(os.path.join(self.root, UPLOAD_TYPES)))
        shutil.copy(os.path.join(REPO, UPLOAD_TYPES), os.path.join(self.root, UPLOAD_TYPES))
        for name, targets, recipes in (("webkit", ["web", "desk"], ["platformer", "rhythm"]),
                                       ("rom", ["cart"], ["puzzle"])):
            kd = os.path.join(self.root, "platforms", name)
            os.makedirs(os.path.join(kd, "starter", "docs"))
            with open(os.path.join(kd, "starter", "docs", "brief.md"), "w") as f:
                f.write("# Brief\n\nPut the owner's request here.\n")
            with open(os.path.join(kd, "kit.json"), "w") as f:
                json.dump({"contract": 1, "kit": name, "title": name.title(),
                           "targets": [{"id": t, "title": t, "artifact": "x"} for t in targets],
                           "recipes": recipes, "default_target": targets[0], "default_recipe": recipes[0],
                           "capabilities": ["new", "build"]}, f)
            exe = os.path.join(kd, "kit")
            with open(exe, "w") as f:
                f.write(FAKE_KIT)
            os.chmod(exe, os.stat(exe).st_mode | stat.S_IXUSR)
        with open(os.path.join(self.root, ".gitignore"), "w") as f:
            f.write("/.cache\ncalls.log\n")
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull,
                        GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid",
                        GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.invalid",
                        GAMETIME_STATE_DIR=os.path.join(self.tmp, "state"))
        for k in ("GAMETIME_ROOT", "GAMETIME_AUTHOR", "GAMETIME_OWNER_TOOLING"):
            self.env.pop(k, None)
        subprocess.run(["git", "init", "-q", "-b", "main"], cwd=self.root, env=self.env, check=True)
        subprocess.run(["git", "add", "-A"], cwd=self.root, env=self.env, check=True)
        subprocess.run(["git", "commit", "-q", "-m", "chore: start"], cwd=self.root, env=self.env, check=True)
        self.ok("concept", "crab", "--title", "Crab")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def cli(self, *args, owner=False):
        env = dict(self.env, GAMETIME_OWNER_TOOLING="1") if owner else self.env
        p = subprocess.run([sys.executable, os.path.join(self.root, "gametime")] + list(args),
                           capture_output=True, text=True, cwd=self.root, env=env, timeout=60)
        return p.returncode, p.stdout, p.stderr

    def ok(self, *args, owner=False):
        rc, out, err = self.cli(*args, owner=owner)
        self.assertEqual(rc, 0, "%s -> %s\n%s%s" % (args, rc, out, err))
        return out

    def js(self, *args):
        return json.loads(self.ok(*(list(args) + ["--json"])))

    def settings_path(self, slug="crab"):
        return os.path.join(self.root, "content", "games", slug, "settings.json")

    def settings(self, slug="crab"):
        with open(self.settings_path(slug), encoding="utf-8") as f:
            return json.load(f)

    def set_start(self, start, slug="crab"):
        data = self.settings(slug)
        data["start"] = start
        with open(self.settings_path(slug), "w", encoding="utf-8") as f:
            f.write(json.dumps(data, indent=2) + "\n")

    def validate(self):
        rc, out, _ = self.cli("validate", "--json")
        return rc, json.loads(out)

    def details(self, report, kind):
        return [x["detail"] for x in report[kind] if x["path"].endswith("crab/settings.json")]

    def game(self):
        with open(os.path.join(self.root, "games", "crab", "game.json"), encoding="utf-8") as f:
            return json.load(f)

    def calls(self):
        with open(os.path.join(self.root, "calls.log")) as f:
            return [json.loads(line) for line in f]

    REQ = {"kit": "webkit", "target": None, "recipe": "rhythm", "requested": "2026-12-18T03:04:05Z"}


class ValidationTest(StartTestCase):
    def test_old_files_stay_valid(self):
        self.assertNotIn("start", self.settings())
        rc, rep = self.validate()
        self.assertEqual(rc, 0, rep)

    def test_good_request_is_valid_with_no_warning(self):
        self.set_start(self.REQ)
        rc, rep = self.validate()
        self.assertEqual(rc, 0, rep)
        self.assertEqual(self.details(rep, "warnings"), [])

    def test_shape_errors(self):
        for bad, msg in (("phaser", "start must be an object"),
                         ({"kit": "Bad Kit", "requested": "2026-12-18T03:04:05Z"}, "start.kit must be a kit id"),
                         ({"kit": "webkit", "recipe": 3, "requested": "2026-12-18T03:04:05Z"}, "start.recipe must be"),
                         ({"kit": "webkit", "target": "", "requested": "2026-12-18T03:04:05Z"}, "start.target must be"),
                         ({"kit": "webkit", "requested": "yesterday"}, "start.requested must be a UTC timestamp"),
                         ({"kit": "webkit"}, "settings.start: missing key requested")):
            self.set_start(bad)
            rc, rep = self.validate()
            self.assertEqual(rc, 1, bad)
            self.assertTrue(any(msg in d for d in self.details(rep, "errors")), (bad, rep["errors"]))

    def test_unknown_kit_target_recipe_are_warnings(self):
        for req, msg in ((dict(self.REQ, kit="snes9"), "unknown kit 'snes9'"),
                         (dict(self.REQ, target="cart"), "kit webkit has no target 'cart'"),
                         (dict(self.REQ, recipe="puzzle"), "kit webkit has no recipe 'puzzle'")):
            self.set_start(req)
            rc, rep = self.validate()
            self.assertEqual(rc, 0, rep)
            self.assertTrue(any(msg in d for d in self.details(rep, "warnings")), (req, rep["warnings"]))

    def test_unknown_key_inside_is_a_warning(self):
        self.set_start(dict(self.REQ, why="fun"))
        rc, rep = self.validate()
        self.assertEqual(rc, 0, rep)
        self.assertIn("settings.start: unknown key why", self.details(rep, "warnings"))


class NewTest(StartTestCase):
    def test_new_without_kit_and_without_request_is_refused(self):
        rc, _, err = self.cli("new", "crab")
        self.assertEqual(rc, 2)
        self.assertIn("give --kit K", err)
        self.assertFalse(os.path.exists(os.path.join(self.root, "games", "crab")))

    def test_new_uses_the_request(self):
        self.set_start(self.REQ)
        out = self.ok("new", "crab")
        self.assertIn("using the owner's start request (kit webkit, target default, recipe rhythm", out)
        self.assertEqual(self.calls()[-1][:2], ["new", os.path.join(self.root, "games", "crab")])
        game = self.game()
        self.assertEqual((game["kit"], game["target"], game["recipe"]), ("webkit", "web", "rhythm"))
        self.assertIn("promoted SlopPipe concept", out)

    def test_request_target_is_used(self):
        self.set_start(dict(self.REQ, target="desk", recipe=None))
        self.ok("new", "crab")
        game = self.game()
        self.assertEqual((game["kit"], game["target"], game["recipe"]), ("webkit", "desk", "platformer"))

    def test_flags_override(self):
        self.set_start(self.REQ)
        out = self.ok("new", "crab", "--recipe", "platformer")
        self.assertIn("with --recipe from the flags", out)
        game = self.game()
        self.assertEqual((game["kit"], game["recipe"]), ("webkit", "platformer"))

    def test_other_kit_flag_ignores_the_request(self):
        self.set_start(self.REQ)
        out = self.ok("new", "crab", "--kit", "rom")
        self.assertIn("--kit rom overrides the owner's start request", out)
        game = self.game()
        self.assertEqual((game["kit"], game["target"], game["recipe"]), ("rom", "cart", "puzzle"))

    def test_dest_elsewhere_does_not_use_the_request(self):
        self.set_start(self.REQ)
        rc, _, err = self.cli("new", "crab", "--dest", os.path.join(self.root, ".cache", "scratch", "crab"))
        self.assertEqual(rc, 2, err)


class SurfacesTest(StartTestCase):
    def test_context_list_and_brief_show_it_then_ignore_it_after_new(self):
        self.set_start(self.REQ)
        pack = self.js("context", "crab")
        self.assertEqual(pack["start"], dict(self.REQ, problem=None))
        text = self.ok("context", "crab")
        self.assertIn("START REQUESTED by the owner 2026-12-18T03:04:05Z: kit webkit, recipe rhythm. "
                      "Run the game-start procedure: ./gametime new crab", text)
        listed = {x["slug"]: x for x in self.js("list")["sloppipe"]}
        self.assertEqual(listed["crab"]["start"], dict(self.REQ, problem=None))
        self.assertIn("[start requested: kit webkit, recipe rhythm]", self.ok("list"))
        brief = self.js("brief")
        self.assertEqual([r["slug"] for r in brief["start_requests"]], ["crab"])
        self.assertIn("Start requests from the owner: crab -> kit webkit, recipe rhythm "
                      "(requested 2026-12-18T03:04:05Z): run the game-start procedure (./gametime new crab)",
                      brief["text"])

        self.ok("new", "crab")
        self.assertIsNone(self.js("context", "crab")["start"])
        self.assertIsNone({x["slug"]: x for x in self.js("list")["sloppipe"]}["crab"]["start"])
        brief = self.js("brief")
        self.assertEqual(brief["start_requests"], [])
        self.assertNotIn("Start requests", brief["text"])
        # still valid, and the kits are not consulted any more
        self.set_start(dict(self.REQ, kit="gone"))
        rc, rep = self.validate()
        self.assertEqual(rc, 0, rep)
        self.assertEqual(self.details(rep, "warnings"), [])

    def test_brief_lists_several_and_flags_a_broken_one(self):
        self.ok("concept", "eel", "--title", "Eel")
        self.set_start(self.REQ)
        self.set_start(dict(self.REQ, kit="rom", recipe="rhythm"), slug="eel")
        text = self.js("brief")["text"]
        self.assertIn("Start requests from the owner (2):", text)
        self.assertIn("- eel -> kit rom, recipe rhythm", text)
        self.assertIn("it cannot run as asked: kit rom has no recipe 'rhythm'", text)


class OwnerStartTest(StartTestCase):
    def test_agents_cannot_run_it(self):
        rc, _, err = self.cli("owner", "start", "crab", "--kit", "webkit")
        self.assertEqual(rc, 1)
        self.assertIn("Agents never run it", err)

    def test_record_change_withdraw(self):
        self.ok("owner", "save", "crab", owner=True)
        self.ok("owner", "start", "crab", "--kit", "webkit", "--recipe", "rhythm", owner=True)
        st = self.settings()["start"]
        self.assertEqual(list(st), ["kit", "target", "recipe", "requested"])
        self.assertEqual((st["kit"], st["target"], st["recipe"]), ("webkit", None, "rhythm"))
        self.assertTrue(self.js("plancheck", "crab")["ok"])
        rc, _, err = self.cli("owner", "start", "crab", "--kit", "webkit", "--recipe", "puzzle", owner=True)
        self.assertEqual(rc, 2)
        self.assertIn("kit webkit has no recipe 'puzzle'", err)
        self.ok("owner", "start", "crab", "--withdraw", owner=True)
        self.assertNotIn("start", self.settings())
        self.assertTrue(self.js("plancheck", "crab")["ok"])


if __name__ == "__main__":
    unittest.main()
