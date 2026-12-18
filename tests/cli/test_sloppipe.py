"""Tests for the SlopPipe content commands of ./gametime (docs/sloppipe/CONTENT.md).

Run: python3 -m unittest discover -s tests/cli -v
Each test copies ./gametime and content/templates into a temp repo; nothing touches the real content/.
The lock/mode tests guard an authorization-like invariant: what an agent may change per agent mode
and page lock, checked against the owner's saved baseline.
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
UPLOAD_TYPES = os.path.join("sloppipe", "src", "server", "content", "upload-types.json")
GIT = ["git", "-c", "core.hooksPath=/dev/null", "-c", "user.name=test", "-c", "user.email=test@example.invalid",
       "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"]

FAKE_KIT = textwrap.dedent('''\
    #!/usr/bin/env python3
    import json, os, shutil, sys
    kit = os.path.dirname(os.path.realpath(__file__))
    root = os.path.dirname(os.path.dirname(kit))
    with open(os.path.join(root, "calls.log"), "a") as f:
        f.write(json.dumps(sys.argv[1:]) + "\\n")
    cmd = sys.argv[1]
    if cmd == "new":
        dest = sys.argv[2]
        a = sys.argv[3:]
        shutil.copytree(os.path.join(kit, "starters", "puzzle"), dest)
        json.dump({"contract": 1, "slug": a[a.index("--slug") + 1], "kit": "fake",
                   "target": a[a.index("--target") + 1], "recipe": "puzzle",
                   "starter": {"kit": "fake", "path": "starters/puzzle", "version": "1"}},
                  open(os.path.join(dest, "game.json"), "w"))
        if os.environ.get("FAKE_BRIEF"):  # a kit that fills the brief in itself
            with open(os.path.join(dest, "docs", "brief.md"), "w") as f:
                f.write(os.environ["FAKE_BRIEF"])
    sys.exit(0)
    ''')


class SlopPipeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="sloppipe test ")
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(self.root, "games"))
        shutil.copy(CLI, os.path.join(self.root, "gametime"))
        shutil.copytree(os.path.join(REPO, "content", "templates"), os.path.join(self.root, "content", "templates"))
        os.makedirs(os.path.dirname(os.path.join(self.root, UPLOAD_TYPES)))
        shutil.copy(os.path.join(REPO, UPLOAD_TYPES), os.path.join(self.root, UPLOAD_TYPES))
        kd = os.path.join(self.root, "platforms", "fake")
        os.makedirs(os.path.join(kd, "starters", "puzzle", "docs"))
        with open(os.path.join(kd, "starters", "puzzle", "docs", "brief.md"), "w") as f:
            f.write("# Brief\n\nPut the owner's request here.\n")
        with open(os.path.join(kd, "kit.json"), "w") as f:
            json.dump({"contract": 1, "kit": "fake", "title": "Fake", "targets": [{"id": "t1", "title": "T1", "artifact": "rom"}],
                       "recipes": ["puzzle"], "default_target": "t1", "default_recipe": "puzzle",
                       "capabilities": ["new", "build", "release"]}, f)
        exe = os.path.join(kd, "kit")
        with open(exe, "w") as f:
            f.write(FAKE_KIT)
        os.chmod(exe, os.stat(exe).st_mode | stat.S_IXUSR)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def run_cli(self, *args, stdin=None, env=None, owner=True):
        """Owner tooling is enabled the way SlopPipe's tooling enables it, unless owner=False."""
        e = {k: v for k, v in os.environ.items() if not k.startswith("GAMETIME_")}
        e["GAMETIME_STATE_DIR"] = os.path.join(self.tmp, "state")
        if owner:
            e["GAMETIME_OWNER_TOOLING"] = "1"
        e.update(env or {})
        p = subprocess.run([sys.executable, os.path.join(self.root, "gametime")] + list(args), input=stdin,
                           capture_output=True, text=True, cwd=self.root, timeout=60, env=e)
        return p.returncode, p.stdout, p.stderr

    def git(self, *args):
        subprocess.run(GIT + list(args), cwd=self.root, check=True, capture_output=True, timeout=60)

    def ok(self, *args, stdin=None):
        rc, out, err = self.run_cli(*args, stdin=stdin)
        self.assertEqual(rc, 0, "%s -> %s\n%s%s" % (args, rc, out, err))
        return out

    def path(self, *parts):
        return os.path.join(self.root, *parts)

    def read(self, *parts):
        with open(self.path(*parts), encoding="utf-8") as f:
            return f.read()

    def write(self, rel, text):
        p = self.path(*rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)

    def set_settings(self, slug, **kw):
        p = "content/games/%s/settings.json" % slug
        data = json.loads(self.read(*p.split("/")))
        data.update(kw)
        self.write(p, json.dumps(data, indent=2) + "\n")

    def make_game(self, mode, locks=(), pages=("mechanics",)):
        """A concept with pitch + pages, the given owner settings, and an owner baseline."""
        self.ok("concept", "demo", "--title", "Demo")
        for t in pages:
            self.ok("page", "demo", t)
        self.set_settings("demo", mode=mode, locks=list(locks))
        self.ok("owner", "save", "demo")

    def edit_page(self, page="pitch", text="\nAn agent rewrote this.\n"):
        p = "content/games/demo/pages/%s.md" % page
        self.write(p, self.read(*p.split("/")) + text)

    def plancheck(self, slug="demo"):
        rc, out, err = self.run_cli("plancheck", slug, "--json")
        return rc, json.loads(out) if out.strip() else None

    def violations(self, slug="demo"):
        rc, data = self.plancheck(slug)
        return rc, [(v["rule"], v["doc"]) for v in data["games"][0]["violations"]]

    # --- the lock and mode invariant ------------------------------------------
    def test_open_mode_edit_passes(self):
        self.make_game("open")
        self.edit_page()
        self.ok("page", "demo", "free", "--id", "extra-ideas")
        self.assertEqual(self.violations(), (0, []))

    def test_strict_mode_edit_fails_naming_the_page(self):
        self.make_game("strict")
        self.edit_page("mechanics")
        rc, v = self.violations()
        self.assertEqual(rc, 1)
        self.assertEqual(v, [("strict", "mechanics")])
        rc, out, _ = self.run_cli("plancheck", "demo")
        self.assertIn("content/games/demo/pages/mechanics.md", out)
        self.assertIn("FAIL", out)

    def test_strict_mode_added_and_deleted_pages_fail(self):
        self.make_game("strict")
        os.remove(self.path("content", "games", "demo", "pages", "mechanics.md"))
        self.write("content/games/demo/pages/sneaky.md", '---\ntitle: "S"\ntemplate: "free"\norder: 5\n---\nx\n')
        rc, v = self.violations()
        self.assertEqual(rc, 1)
        self.assertEqual(sorted(v), [("strict", "mechanics"), ("strict", "sneaky")])

    def test_locked_page_edit_fails_in_every_mode(self):
        for mode in ("open", "guided", "strict"):
            with self.subTest(mode=mode):
                shutil.rmtree(self.path("content", "games"), ignore_errors=True)
                self.make_game(mode, locks=["pitch"])
                self.edit_page("pitch")
                rc, v = self.violations()
                self.assertEqual(rc, 1)
                self.assertEqual(v, [("locked", "pitch")])

    def test_locked_goals_and_moodboard(self):
        self.ok("concept", "demo")
        self.write("content/games/demo/goals.json", json.dumps({"contract": 1, "goals": [], "milestones": []}) + "\n")
        self.set_settings("demo", locks=["goals"])
        self.ok("owner", "save", "demo")
        self.write("content/games/demo/goals.json", json.dumps(
            {"contract": 1, "goals": [{"id": "g", "title": "G", "status": "active"}], "milestones": []}) + "\n")
        self.assertEqual(self.violations(), (1, [("locked", "goals")]))

    def test_guided_edit_without_accepted_proposal_fails(self):
        self.make_game("guided")
        self.edit_page("pitch")
        self.assertEqual(self.violations(), (1, [("guided", "pitch")]))

    def test_guided_accepted_proposal_passes_and_reject_removes(self):
        self.make_game("guided")
        new = self.read("content", "games", "demo", "pages", "pitch.md") + "\nA sharper hook.\n"
        out = self.ok("propose", "demo", "pitch", "--summary", "Sharpen the hook", "--author", "agent:test", "--json", stdin=new)
        pid = json.loads(out)["proposal"]
        self.assertEqual(self.violations(), (0, []), "a pending proposal changes nothing")
        ctx = json.loads(self.ok("context", "demo", "--json"))
        self.assertEqual([(p["id"], p["target"], p["stale"]) for p in ctx["proposals"]], [(pid, "pitch", False)])
        self.ok("owner", "decide", "demo", pid, "accept")
        self.assertEqual(self.read("content", "games", "demo", "pages", "pitch.md"), new)
        self.assertEqual(self.violations(), (0, []))
        self.assertFalse(os.path.exists(self.path("content", "games", "demo", "proposals", pid + ".md")))
        log = [json.loads(x) for x in self.read("content", "games", "demo", "proposals", "decisions.jsonl").splitlines()]
        self.assertEqual((log[0]["id"], log[0]["decision"], log[0]["author"]), (pid, "accepted", "agent:test"))
        # reject: the page stays, the proposal goes, the decision is logged
        before = self.read("content", "games", "demo", "pages", "mechanics.md")
        out = self.ok("propose", "demo", "mechanics", "--summary", "Rewrite", "--json", stdin=before + "\nmore\n")
        pid2 = json.loads(out)["proposal"]
        self.ok("owner", "decide", "demo", pid2, "reject")
        self.assertEqual(self.read("content", "games", "demo", "pages", "mechanics.md"), before)
        self.assertFalse(os.path.exists(self.path("content", "games", "demo", "proposals", pid2 + ".md")))
        self.assertIn('"rejected"', self.read("content", "games", "demo", "proposals", "decisions.jsonl"))
        self.ok("validate")

    def test_guided_page_helper_writes_a_proposal(self):
        self.make_game("guided", pages=())
        out = json.loads(self.ok("page", "demo", "levels", "--json"))
        self.assertIn("proposal", out)
        self.assertFalse(os.path.exists(self.path("content", "games", "demo", "pages", "levels.md")))
        self.ok("owner", "decide", "demo", out["proposal"], "accept")
        self.assertTrue(os.path.exists(self.path("content", "games", "demo", "pages", "levels.md")))
        self.assertEqual(self.violations(), (0, []))

    def test_notes_always_writable(self):
        for mode in ("open", "guided", "strict"):
            with self.subTest(mode=mode):
                shutil.rmtree(self.path("content", "games"), ignore_errors=True)
                self.make_game(mode, locks=["pitch", "mechanics", "goals", "moodboard"])
                self.ok("note", "demo", "Tried a wider window; felt better.", "--page", "mechanics")
                self.write("content/games/demo/notes/hand-written.md", "plain notes, no front matter\n")
                self.write("content/games/demo/notes/sub/deeper.md", "nested notes are fine\n")
                self.assertEqual(self.violations(), (0, []))
        self.ok("validate")

    def test_settings_are_owner_only_in_every_mode(self):
        for mode in ("open", "guided", "strict"):
            with self.subTest(mode=mode):
                shutil.rmtree(self.path("content", "games"), ignore_errors=True)
                self.make_game(mode)
                self.set_settings("demo", mode="open", locks=[])
                if mode == "open":
                    self.set_settings("demo", title="Renamed by an agent")
                rc, v = self.violations()
                self.assertEqual(rc, 1)
                self.assertIn(("settings", "settings"), v)

    def test_helpers_refuse_strict_and_locked(self):
        self.make_game("strict")
        rc, _, err = self.run_cli("propose", "demo", "pitch", "--summary", "x", stdin="anything")
        self.assertEqual(rc, 1)
        self.assertIn("strict", err)
        rc, _, err = self.run_cli("page", "demo", "levels")
        self.assertEqual(rc, 1)
        shutil.rmtree(self.path("content", "games"))
        self.make_game("guided", locks=["pitch"])
        rc, _, err = self.run_cli("propose", "demo", "pitch", "--summary", "x", stdin="anything")
        self.assertEqual(rc, 1)
        self.assertIn("locked", err)
        rc, _, err = self.run_cli("propose", "demo", "settings", "--summary", "x", stdin="{}")
        self.assertEqual(rc, 1)
        self.assertIn("owner-only", err)
        self.assertEqual(os.listdir(self.path("content", "games", "demo")).count("proposals"), 0)

    def test_proposal_content_is_checked(self):
        self.make_game("guided")
        rc, _, err = self.run_cli("propose", "demo", "pitch", "--summary", "x", stdin="no front matter\n")
        self.assertEqual(rc, 2)
        rc, _, err = self.run_cli("propose", "demo", "goals", "--summary", "x", stdin='{"contract": 1}')
        self.assertEqual(rc, 2)
        goals = {"contract": 1, "goals": [{"id": "fun", "title": "Fun", "status": "active"}],
                 "milestones": [{"id": "m1", "title": "M1", "status": "planned", "goals": ["fun"], "items": ["game-7k2.6"],
                                 "evidence": [".cache/scratch/runs/demo/result.json"]}]}
        self.ok("propose", "demo", "goals", "--summary", "First goals", stdin=json.dumps(goals, indent=2) + "\n")

    def test_no_baseline_guards_nothing_yet_in_open_mode_only(self):
        self.ok("concept", "demo")
        self.edit_page()
        rc, data = self.plancheck()
        self.assertEqual(rc, 0)
        self.assertFalse(data["games"][0]["baseline"])
        # B3: guided or strict without a baseline fails and says what the owner must do
        for mode in ("guided", "strict"):
            with self.subTest(mode=mode):
                self.set_settings("demo", mode=mode)
                rc, data = self.plancheck()
                self.assertEqual(rc, 1)
                v = data["games"][0]["violations"]
                self.assertEqual([(x["rule"], x["doc"], x["change"]) for x in v], [("baseline", None, None)])
                self.assertIn("first save in SlopPipe", v[0]["detail"])

    def test_baseline_deleted_after_a_commit_fails_even_in_open_mode(self):
        """B3: a baseline that git history has must not silently disarm the guards."""
        self.make_game("strict")
        self.git("init", "-q")
        self.git("add", "content")
        self.git("commit", "-q", "-m", "init")
        self.edit_page()
        bp = self.path("content", "games", "demo", "baseline.json")
        os.remove(bp)
        rc, data = self.plancheck()
        self.assertEqual(rc, 1)
        self.assertEqual([(x["rule"], x["change"]) for x in data["games"][0]["violations"]], [("baseline", "deleted")])
        self.git("rm", "-q", "--cached", "content/games/demo/baseline.json")
        self.git("commit", "-q", "-m", "drop the baseline")
        self.set_settings("demo", mode="open")
        rc, data = self.plancheck()
        self.assertEqual(rc, 1, "a committed deletion still fails, whatever the mode")
        # release inherits it
        self.ok("new", "demo", "--kit", "fake")
        rc, _, err = self.run_cli("release", "demo")
        self.assertEqual(rc, 1)
        self.assertIn("plan check", err)

    def test_owner_tooling_is_hidden_and_refused_for_agents(self):
        self.ok("concept", "demo")
        rc, out, _ = self.run_cli("--help", owner=False)
        self.assertEqual(rc, 0)
        self.assertNotIn("owner tooling", out)
        self.assertNotRegex(out, r"\{[^}]*owner")
        for argv in (["owner", "save", "demo"], ["--json", "owner", "decide", "demo", "x", "accept"]):
            rc, _, err = self.run_cli(*argv, owner=False)
            self.assertEqual(rc, 1)
            self.assertIn("Agents never run it", err)
        self.assertFalse(os.path.exists(self.path("content", "games", "demo", "baseline.json")))
        self.ok("owner", "save", "demo")  # the way SlopPipe's tooling runs it

    def test_baseline_has_no_saved_timestamp_and_old_files_stay_valid(self):
        self.make_game("guided")
        data = json.loads(self.read("content", "games", "demo", "baseline.json"))
        self.assertEqual(list(data), ["contract", "docs"])
        data = {"contract": 1, "saved": "2026-12-17T19:03:00Z", "docs": data["docs"]}
        self.write("content/games/demo/baseline.json", json.dumps(data, indent=2) + "\n")
        self.ok("validate")
        self.assertEqual(self.violations(), (0, []))
        data["saved"] = "yesterday"
        self.write("content/games/demo/baseline.json", json.dumps(data, indent=2) + "\n")
        rc, _, _ = self.run_cli("validate")
        self.assertEqual(rc, 1)

    def test_release_refused_on_violation_without_calling_kit(self):
        self.make_game("strict")
        self.ok("new", "demo", "--kit", "fake")
        self.ok("owner", "save", "demo")
        self.edit_page()
        rc, out, err = self.run_cli("release", "demo")
        self.assertEqual(rc, 1)
        self.assertIn("plan check", err)
        self.assertIn("pages/pitch.md", out)
        calls = [json.loads(x)[0] for x in self.read("calls.log").splitlines()]
        self.assertNotIn("release", calls)
        self.ok("owner", "save", "demo")
        self.ok("release", "demo")
        self.assertEqual(json.loads(self.read("calls.log").splitlines()[-1])[0], "release")

    # --- helpers, promotion, context, validation -------------------------------
    def test_idea_to_concept_to_kit_game(self):
        att = os.path.join(self.tmp, "sketch one.png")
        with open(att, "wb") as f:
            f.write(b"\x89PNG fake")
        out = json.loads(self.ok("idea", "A crab that repairs cables\n\nSideways soldering.", "--link", "https://example.org/a",
                                 "--file", att, "--tag", "puzzle", "--author", "owner", "--json"))
        iid = out["id"]
        self.assertRegex(iid, r"^\d{8}-a-crab-that-repairs-cables$")
        self.assertEqual(out["attachments"][0]["file"], "content/inbox/files/%s/sketch-one.png" % iid)
        self.ok("validate")
        self.ok("concept", "crab-fix", "--from-idea", iid)
        idea = self.read("content", "inbox", iid + ".md")
        self.assertIn('status: "promoted"', idea)
        self.assertIn('concept: "crab-fix"', idea)
        self.assertIn("Sideways soldering.", self.read("content", "games", "crab-fix", "pages", "pitch.md"))
        rc, _, err = self.run_cli("concept", "crab-fix")
        self.assertEqual(rc, 2)
        ctx = json.loads(self.ok("context", "crab-fix", "--json"))
        self.assertEqual((ctx["stage"], ctx["mode"]), ("concept", "open"))
        out = self.ok("new", "crab-fix", "--kit", "fake")
        self.assertIn("promoted", out)
        self.assertIn("content/games/crab-fix/", self.read("games", "crab-fix", "docs", "brief.md"))
        ctx = json.loads(self.ok("context", "crab-fix", "--json"))
        self.assertEqual((ctx["stage"], ctx["kit_game"]["kit"]), ("game", "fake"))
        self.assertIn("content/games/crab-fix/", ctx["kit_brief"]["content"])
        data = json.loads(self.ok("list", "--json"))
        self.assertEqual([(x["slug"], x["stage"]) for x in data["sloppipe"]], [("crab-fix", "game")])
        self.ok("validate")

    def test_promotion_always_links_back_to_the_plan(self):
        """B5: a starter without docs/brief.md, or with a filled-in one, still gets a pointer."""
        starter = self.path("platforms", "fake", "starters", "puzzle", "docs", "brief.md")
        os.remove(starter)
        self.ok("concept", "no-brief")
        out = self.ok("new", "no-brief", "--kit", "fake")
        self.assertIn("wrote docs/brief.md", out)
        self.assertIn("content/games/no-brief/", self.read("games", "no-brief", "docs", "brief.md"))
        with open(starter, "w") as f:
            f.write("# Brief\n\nPut the owner's request here.\n")
        self.ok("concept", "own-brief")
        rc, out, err = self.run_cli("new", "own-brief", "--kit", "fake",
                                    env={"FAKE_BRIEF": "# Brief (starter)\n\nA tiny starter about crabs.\n"})
        self.assertEqual(rc, 0, err)
        self.assertIn("added a pointer", out)
        text = self.read("games", "own-brief", "docs", "brief.md")
        self.assertTrue(text.startswith("# Brief (starter)\n\nA tiny starter about crabs.\n"))
        self.assertIn("## SlopPipe", text)
        self.assertIn("content/games/own-brief/", text)

    def test_new_leaves_an_edited_brief_alone(self):
        self.ok("concept", "keep-brief")
        starter = self.path("platforms", "fake", "starters", "puzzle", "docs", "brief.md")
        with open(starter, "a") as f:
            f.write("edited starter\n")
        self.ok("new", "plain", "--kit", "fake")  # no concept: brief untouched
        self.assertIn("edited starter", self.read("games", "plain", "docs", "brief.md"))

    def test_context_pack_shape_and_order(self):
        self.make_game("guided", locks=["mechanics"], pages=("art-direction", "mechanics"))
        self.write("content/games/demo/moodboard/board.json", json.dumps({"contract": 1, "references": [
            {"id": "shop-site", "kind": "link", "url": "https://example.org/", "title": "Shop", "note": "n",
             "take": "the palette", "source": "named in the brief", "added": "2026-12-17"}]}, indent=2) + "\n")
        self.ok("owner", "save", "demo", "--doc", "moodboard")
        ctx = json.loads(self.ok("context", "demo", "--json"))
        self.assertEqual([p["id"] for p in ctx["pages"]], ["pitch", "mechanics", "art-direction"])
        self.assertEqual(ctx["may_change"]["docs"]["mechanics"], "read")
        self.assertEqual(ctx["may_change"]["docs"]["pitch"], "propose")
        self.assertEqual(ctx["may_change"]["docs"]["settings"], "read")
        self.assertTrue(ctx["may_change"]["notes"])
        self.assertEqual(ctx["moodboard"]["references"][0]["take"], "the palette")
        self.assertTrue(ctx["plan_check"]["ok"])
        human = self.ok("context", "demo")
        self.assertIn("mode: guided", human)
        self.assertIn("LOCKED", human)
        self.assertIn("reference only", human)

    def test_stale_proposal_accept_needs_force(self):
        """B6: accepting a proposal whose target changed since must not erase the owner's edit silently."""
        self.make_game("guided")
        pitch = self.read("content", "games", "demo", "pages", "pitch.md")
        pid = json.loads(self.ok("propose", "demo", "pitch", "--summary", "Agent edit", "--json",
                                 stdin=pitch + "\nagent line\n"))["proposal"]
        self.edit_page("pitch", "\nOWNER EDIT\n")
        self.ok("owner", "save", "demo", "--doc", "pitch")
        rc, _, err = self.run_cli("owner", "decide", "demo", pid, "accept")
        self.assertEqual(rc, 1)
        self.assertIn("stale", err)
        self.assertIn("OWNER EDIT", self.read("content", "games", "demo", "pages", "pitch.md"))
        self.assertTrue(os.path.exists(self.path("content", "games", "demo", "proposals", pid + ".md")))
        self.ok("owner", "decide", "demo", pid, "accept", "--force")
        self.assertEqual(self.read("content", "games", "demo", "pages", "pitch.md"), pitch + "\nagent line\n")
        row = json.loads(self.read("content", "games", "demo", "proposals", "decisions.jsonl"))
        self.assertEqual((row["decision"], row["stale"]), ("accepted", True))
        self.ok("validate")

    def test_supersedes_withdraws_the_old_proposal_through_the_log(self):
        self.make_game("guided")
        pitch = self.read("content", "games", "demo", "pages", "pitch.md")
        old = json.loads(self.ok("propose", "demo", "pitch", "--summary", "v1", "--author", "agent:a", "--json",
                                 stdin=pitch + "\nv1\n"))["proposal"]
        rc, _, err = self.run_cli("propose", "demo", "goals", "--summary", "x", "--supersedes", old,
                                  stdin='{"contract": 1, "goals": [], "milestones": []}\n')
        self.assertEqual((rc, "targets pitch" in err), (2, True))
        rc, _, _ = self.run_cli("propose", "demo", "pitch", "--summary", "x", "--supersedes", "20200101-000000-pitch",
                                stdin=pitch + "\nx\n")
        self.assertEqual(rc, 2)
        out = json.loads(self.ok("propose", "demo", "pitch", "--summary", "v2", "--author", "agent:a", "--json",
                                 "--supersedes", old, stdin=pitch + "\nv2\n"))
        self.assertEqual(out["supersedes"], old)
        self.assertTrue(os.path.exists(self.path("content", "games", "demo", "proposals", old + ".md")),
                        "proposal files are never deleted")
        row = json.loads(self.read("content", "games", "demo", "proposals", "decisions.jsonl"))
        self.assertEqual((row["id"], row["decision"], row["by"], row["result"], row["superseded_by"]),
                         (old, "withdrawn", "agent:a", None, out["proposal"]))
        ctx = json.loads(self.ok("context", "demo", "--json"))
        self.assertEqual([p["id"] for p in ctx["proposals"]], [out["proposal"]])
        rc, _, err = self.run_cli("owner", "decide", "demo", old, "accept")
        self.assertEqual(rc, 1)
        self.assertIn("withdrawn", err)
        rc, _, _ = self.run_cli("propose", "demo", "pitch", "--summary", "v3", "--supersedes", old, stdin=pitch + "\nv3\n")
        self.assertEqual(rc, 2, "a withdrawn proposal is not pending any more")
        self.ok("validate")
        self.assertEqual(self.violations(), (0, []))
        os.remove(self.path("content", "games", "demo", "proposals", old + ".md"))
        rc, out, _ = self.run_cli("validate", "--json")
        self.assertEqual(rc, 1)
        self.assertIn("never deleted", out)

    def test_decision_lines_are_checked_field_by_field(self):
        """B9."""
        self.make_game("guided")
        good = {"id": "20261217-190300-pitch", "target": "pitch", "decision": "rejected", "at": "2026-12-17T20:00:00Z",
                "by": "owner", "author": "agent:a", "summary": "s", "base": None, "stale": False, "result": None}
        log = "content/games/demo/proposals/decisions.jsonl"
        self.write(log, json.dumps(good) + "\n")
        self.ok("validate")
        bad = [{"at": "x"}, {"at": "2026-12-17"}, {"at": "2026-13-45T20:00:00Z"}, {"by": ""}, {"by": "agent:a"},
               {"decision": "maybe"}, {"result": "0" * 64}, {"id": "20261217-190300-goals"}, {"id": "nope"},
               {"target": "settings"}, {"base": "zz"}, {"stale": "no"},
               {"decision": "accepted", "result": None}, {"decision": "withdrawn", "by": "agent:a"},
               {"superseded_by": "20261217-190301-pitch"}]
        for change in bad:
            with self.subTest(change=change):
                row = dict(good, **change)
                self.write(log, json.dumps(row) + "\n")
                rc, out, _ = self.run_cli("validate", "--json")
                self.assertEqual(rc, 1, change)
                self.assertTrue(any(e["path"] == log for e in json.loads(out)["errors"]))
        self.write(log, json.dumps(good) + "\n" + json.dumps(good) + "\n")
        rc, _, _ = self.run_cli("validate")
        self.assertEqual(rc, 1, "one proposal decided twice")
        self.write(log, json.dumps(dict(good, decision="accepted", result="0" * 64)) + "\n")
        self.write("content/games/demo/proposals/20261217-190300-pitch.md",
                   self.read("content", "games", "demo", "pages", "pitch.md").replace(
                       "---\ntitle", '---\ntarget: "pitch"\nbase: null\nauthor: "a"\nsummary: "s"\n'
                       'created: "2026-12-17T19:03:00Z"\n---\n---\ntitle', 1))
        rc, out, _ = self.run_cli("validate")
        self.assertEqual(rc, 1)
        self.assertIn("still has its file", out)

    def test_upload_types_match_the_app(self):
        """B10: --file takes exactly the types the app's upload accepts (one shared list)."""
        for name in ("x.svg", "x.html", "x.exe", "noext"):
            with self.subTest(name=name):
                p = os.path.join(self.tmp, name)
                with open(p, "w") as f:
                    f.write("<svg/>")
                rc, _, err = self.run_cli("idea", "an idea", "--file", p)
                self.assertEqual(rc, 2)
                self.assertIn("not accepted", err)
        self.assertFalse(os.path.exists(self.path("content", "inbox")), "nothing written on refusal")
        p = os.path.join(self.tmp, "Clip.OPUS")
        with open(p, "wb") as f:
            f.write(b"OggS fake")
        out = json.loads(self.ok("idea", "an idea", "--file", p, "--json"))
        self.assertEqual(out["attachments"][0]["media_type"], "audio/ogg")
        empty = os.path.join(self.tmp, "empty.png")
        open(empty, "w").close()
        rc, _, err = self.run_cli("idea", "x", "--file", empty)
        self.assertEqual((rc, "empty" in err), (2, True))
        os.remove(self.path(*UPLOAD_TYPES.split("/")))
        rc, _, err = self.run_cli("idea", "x", "--file", p)
        self.assertEqual(rc, 4)
        self.ok("idea", "no file needs no list")

    def lfs_pointer(self, data):
        import hashlib
        return "version https://git-lfs.github.com/spec/v1\noid sha256:%s\nsize %d\n" % (
            hashlib.sha256(data).hexdigest(), len(data))

    def test_lfs_pointers_are_present_not_fetched(self):
        """B4: a worktree or clone without fetched LFS objects validates; a wrong pointer does not."""
        data = b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 8
        src = os.path.join(self.tmp, "dusk.png")
        with open(src, "wb") as f:
            f.write(data)
        iid = json.loads(self.ok("idea", "dusk", "--file", src, "--json"))["id"]
        att = "content/inbox/files/%s/dusk.png" % iid
        self.make_game("guided")
        self.write("content/games/demo/moodboard/board.json", json.dumps({"contract": 1, "references": [
            {"id": "dusk", "kind": "file", "title": "Dusk", "note": "n", "take": "t", "source": "own photo",
             "added": "2026-12-17", "file": att, "sha256": __import__("hashlib").sha256(data).hexdigest(),
             "bytes": len(data), "media_type": "image/png"}]}, indent=2) + "\n")
        self.ok("owner", "save", "demo", "--doc", "moodboard")
        self.write(att, self.lfs_pointer(data))
        rc, out, _ = self.run_cli("validate", "--json")
        self.assertEqual(rc, 0, out)
        self.assertEqual(json.loads(out)["not_fetched"], [att])
        human = self.ok("validate")
        self.assertIn("not fetched", human)
        self.assertEqual(self.violations(), (0, []))
        ctx = json.loads(self.ok("context", "demo", "--json"))
        self.assertEqual(ctx["files_not_fetched"], [att])
        self.assertIn("git lfs pull", self.ok("context", "demo"))
        self.write(att, self.lfs_pointer(data + b"x"))
        rc, out, _ = self.run_cli("validate", "--json")
        self.assertEqual(rc, 1)
        self.assertIn("LFS pointer that does not match", out)

    def test_hash_cache_reuses_hashes_and_no_cache_rehashes(self):
        """Finding 9: unchanged reference files are not rehashed; --no-cache rehashes."""
        data = b"\x89PNG" + b"a" * 4000
        src = os.path.join(self.tmp, "ref.png")
        with open(src, "wb") as f:
            f.write(data)
        iid = json.loads(self.ok("idea", "ref", "--file", src, "--json"))["id"]
        att = self.path("content", "inbox", "files", iid, "ref.png")
        self.ok("validate")
        cache = os.path.join(self.tmp, "state", "hash-cache.json")
        with open(cache) as f:
            self.assertIn(os.path.realpath(att), json.load(f)["files"])
        # same size and mtime, different bytes: only a rehash notices
        st = os.stat(att)
        with open(att, "r+b") as f:
            f.write(b"\x89PNH")
        os.utime(att, ns=(st.st_atime_ns, st.st_mtime_ns))
        self.ok("validate")
        rc, _, _ = self.run_cli("validate", "--no-cache")
        self.assertEqual(rc, 1)
        os.utime(att, None)  # a real edit moves the mtime: the cache misses and the error shows
        rc, _, _ = self.run_cli("validate")
        self.assertEqual(rc, 1)
        # an unwritable state dir only turns the cache off
        rc, _, _ = self.run_cli("validate", env={"GAMETIME_STATE_DIR": "/proc/gametime-no-such-dir"})
        self.assertEqual(rc, 1)

    def test_gametime_root_and_dot_dirs(self):
        self.make_game("open")
        self.write("content/.sloppipe-tmp/half-written.md", "x")
        self.write("content/.other/x.json", "{")
        self.ok("validate")
        self.assertEqual(self.violations(), (0, []))
        self.write("content/stray/x.md", "x")
        rc, _, _ = self.run_cli("validate")
        self.assertEqual(rc, 1)
        shutil.rmtree(self.path("content", "stray"))
        elsewhere = os.path.join(self.tmp, "elsewhere")
        os.makedirs(elsewhere)
        script = os.path.join(elsewhere, "gametime-copy.py")
        shutil.copy(self.path("gametime"), script)
        e = {k: v for k, v in os.environ.items() if not k.startswith("GAMETIME_")}
        e["GAMETIME_ROOT"] = self.root
        p = subprocess.run([sys.executable, script, "context", "demo", "--json"], capture_output=True, text=True,
                           cwd=elsewhere, env=e, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(json.loads(p.stdout)["entry"], "content/games/demo")
        e["GAMETIME_ROOT"] = os.path.join(self.tmp, "missing")
        p = subprocess.run([sys.executable, script, "validate"], capture_output=True, text=True, cwd=elsewhere, env=e)
        self.assertEqual(p.returncode, 2)

    def test_validate_reports_bad_content(self):
        self.ok("concept", "demo")
        self.write("content/games/demo/pages/bad.md", "title: no front matter\n")
        self.write("content/games/demo/pages/Bad Name.md", '---\ntitle: "x"\ntemplate: "free"\norder: 1\n---\n')
        self.write("content/games/demo/pages/unquoted.md", "---\ntitle: Pitch\ntemplate: \"free\"\norder: 1\n---\n")
        self.write("content/games/demo/stray.txt", "x")
        self.write("content/inbox/not-an-id.md", "x")
        self.write("content/games/demo/goals.json", json.dumps({"contract": 1, "goals": [], "milestones": [
            {"id": "m1", "title": "M", "status": "finished", "goals": ["nope"]}]}))
        rc, out, _ = self.run_cli("validate", "--json")
        self.assertEqual(rc, 1)
        paths = {e["path"] for e in json.loads(out)["errors"]}
        for p in ("content/games/demo/pages/bad.md", "content/games/demo/pages/Bad Name.md",
                  "content/games/demo/pages/unquoted.md", "content/games/demo/stray.txt",
                  "content/inbox/not-an-id.md", "content/games/demo/goals.json"):
            self.assertIn(p, paths)
        rc, data = self.plancheck()
        self.assertEqual(rc, 1, "invalid content fails the plan check too")

    def test_front_matter_round_trips_unicode_and_quotes(self):
        self.ok("idea", 'Say "hi" — ünïcode: yes # not a comment', "--title", 'Quote "this": [x]')
        rc, out, _ = self.run_cli("validate", "--json")
        self.assertEqual(rc, 0, out)
        name = [n for n in os.listdir(self.path("content", "inbox")) if n.endswith(".md")][0]
        self.assertIn('title: "Quote \\"this\\": [x]"', self.read("content", "inbox", name))


class RealContentTest(unittest.TestCase):
    def run_real(self, *args):
        return subprocess.run([sys.executable, CLI] + list(args), capture_output=True, text=True, timeout=60)

    def test_real_content_validates_and_plan_check_passes(self):
        p = self.run_real("validate", "--json")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        p = self.run_real("plancheck", "--json")
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)



if __name__ == "__main__":
    unittest.main()
