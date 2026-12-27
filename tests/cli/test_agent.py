"""Tests for the agent-session commands of ./gametime (lib/gametime_agent.py) and the hook adapter.

Run: python3 -m unittest discover -s tests/cli -v
Each test builds a throwaway git repository with a copy of the CLI; nothing touches the real content/.
These guard the invariant the project hooks rely on: which paths and shell commands an agent may
touch per agent mode, page lock and checkout kind (the main checkout is live).
"""
import json
import os
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OWNER_ENV = {"GAMETIME_OWNER_TOOLING": "1"}


class AgentTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="gametime agent "))
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(os.path.join(self.root, "games"))
        os.makedirs(os.path.join(self.root, "lib"))
        shutil.copy(os.path.join(REPO, "gametime"), os.path.join(self.root, "gametime"))
        shutil.copy(os.path.join(REPO, "lib", "gametime_agent.py"), os.path.join(self.root, "lib", "gametime_agent.py"))
        shutil.copytree(os.path.join(REPO, ".agents", "hooks"), os.path.join(self.root, ".agents", "hooks"))
        shutil.copytree(os.path.join(REPO, "content", "templates"), os.path.join(self.root, "content", "templates"))
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull,
                        GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid",
                        GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.invalid", **OWNER_ENV)
        self.git("init", "-q", "-b", "main")
        self.commit_all("chore: start")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def git(self, *args, cwd=None):
        p = subprocess.run(["git"] + list(args), cwd=cwd or self.root, env=self.env, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, "git %s\n%s%s" % (args, p.stdout, p.stderr))
        return p.stdout

    def load_lib(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location("gametime_agent_under_test", os.path.join(REPO, "lib", "gametime_agent.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return mod

    def commit_all(self, subject, body=None):
        self.git("add", "-A")
        args = ["commit", "-q", "--allow-empty", "-m", subject]
        if body:
            args += ["-m", body]
        self.git(*args)

    def cli(self, *args, cwd=None, root=None, stdin=None):
        root = root or self.root
        p = subprocess.run([sys.executable, os.path.join(root, "gametime")] + list(args), input=stdin,
                           capture_output=True, text=True, cwd=cwd or root, env=self.env, timeout=60)
        return p.returncode, p.stdout, p.stderr

    def ok(self, *args, **kw):
        rc, out, err = self.cli(*args, **kw)
        self.assertEqual(rc, 0, "%s -> %s\n%s%s" % (args, rc, out, err))
        return out

    def write(self, rel, text, root=None):
        p = os.path.join(root or self.root, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)

    def read(self, rel, root=None):
        with open(os.path.join(root or self.root, *rel.split("/")), encoding="utf-8") as f:
            return f.read()

    def make_game(self, slug, mode, locks=(), protected=False):
        self.ok("concept", slug, "--title", slug.title())
        self.ok("page", slug, "mechanics")
        p = "content/games/%s/settings.json" % slug
        data = json.loads(self.read(p))
        data.update(mode=mode, locks=list(locks))
        if protected:
            data["protected"] = True
        self.write(p, json.dumps(data, indent=2) + "\n")
        self.ok("owner", "save", slug)
        self.commit_all("docs(content): add %s" % slug, "Saved from SlopPipe.\n\nSlopPipe-Saved: owner")

    def worktree(self, name="wt", branch="work/topic"):
        path = os.path.join(self.tmp, name)
        self.git("worktree", "add", "-q", "-b", branch, path)
        return path

    def guard_write(self, *paths, cwd=None, root=None):
        rc, out, err = self.cli("guard", "--json", "--write", *paths, cwd=cwd, root=root)
        return rc, json.loads(out)

    def guard_bash(self, cmd, cwd=None, root=None):
        rc, out, err = self.cli("guard", "--json", "--cwd", cwd or root or self.root, "--bash", "-", stdin=cmd, root=root)
        data = json.loads(out)
        self.assertEqual(rc == 0, data["ok"])
        return data

    def hook(self, phase, payload, provider="claude", root=None):
        p = subprocess.run(["sh", os.path.join(root or self.root, ".agents", "hooks", "run.sh"), phase, provider],
                           input=payload if isinstance(payload, str) else json.dumps(payload),
                           capture_output=True, text=True, env=self.env, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr)
        return json.loads(p.stdout)


class GuardWriteTest(AgentTestCase):
    def rules(self, *paths):
        rc, data = self.guard_write(*paths)
        return rc, {d["path"]: d["rule"] for d in data["denied"]}

    def test_modes_decide_what_an_agent_may_write(self):
        self.make_game("open-game", "open")
        self.make_game("guided-game", "guided")
        self.make_game("strict-game", "strict")
        self.make_game("locked-game", "open", locks=["pitch", "goals"])
        rc, denied = self.rules(
            "content/games/open-game/pages/pitch.md", "content/games/open-game/goals.json",
            "content/games/open-game/pages/brand-new.md", "content/games/open-game/notes/a.md",
            "content/games/guided-game/pages/pitch.md", "content/games/guided-game/pages/brand-new.md",
            "content/games/guided-game/moodboard/board.json", "content/games/guided-game/notes/a.md",
            "content/games/strict-game/pages/mechanics.md", "content/games/strict-game/goals.json",
            "content/games/strict-game/notes/2026/a.md",
            "content/games/locked-game/pages/pitch.md", "content/games/locked-game/goals.json",
            "content/games/locked-game/pages/mechanics.md",
            "content/inbox/20260101-x.md", "content/templates/pitch.md", "README.md")
        self.assertEqual(rc, 1)
        self.assertEqual(denied, {
            "content/games/guided-game/pages/pitch.md": "guided",
            "content/games/guided-game/pages/brand-new.md": "guided",
            "content/games/guided-game/moodboard/board.json": "guided",
            "content/games/strict-game/pages/mechanics.md": "strict",
            "content/games/strict-game/goals.json": "strict",
            "content/games/locked-game/pages/pitch.md": "locked",
            "content/games/locked-game/goals.json": "locked",
        })

    def test_owner_files_and_hand_written_proposals_are_denied_in_every_mode(self):
        self.make_game("open-game", "open")
        rc, denied = self.rules("content/games/open-game/settings.json", "content/games/open-game/baseline.json",
                                "content/games/open-game/proposals/decisions.jsonl",
                                "content/games/open-game/proposals/20260101-000000-pitch.md")
        self.assertEqual(sorted(denied.values()), ["owner-only", "owner-only", "owner-only", "proposal-format"])

    def test_protected_game_source_is_denied_and_its_kit_warns(self):
        self.make_game("shop-game", "strict", protected=True)
        self.write("games/shop-game/game.json", json.dumps({"contract": 1, "slug": "shop-game", "kit": "fake",
                                                            "target": "t1", "recipe": "puzzle"}) + "\n")
        os.makedirs(os.path.join(self.root, "platforms", "fake"))
        self.write("platforms/fake/kit.json", json.dumps({
            "contract": 1, "kit": "fake", "title": "Fake", "targets": [{"id": "t1", "title": "T1", "artifact": "rom"}],
            "recipes": ["puzzle"], "default_target": "t1", "default_recipe": "puzzle", "capabilities": ["new"]}) + "\n")
        rc, data = self.guard_write("games/shop-game/src/main.c", "platforms/fake/kit", "games/other/src/main.c")
        self.assertEqual([d["rule"] for d in data["denied"]], ["protected"])
        self.assertEqual([w["rule"] for w in data["warnings"]], ["protected-kit"])

    def test_paths_outside_the_repo_and_relative_paths(self):
        self.make_game("strict-game", "strict")
        rc, data = self.guard_write(os.path.join(self.tmp, "elsewhere", "content/games/strict-game/pages/pitch.md"))
        self.assertEqual(rc, 0)
        rc, data = self.guard_write("pages/pitch.md", cwd=os.path.join(self.root, "content", "games", "strict-game"))
        self.assertEqual(rc, 1)
        self.assertIn("./gametime note strict-game", data["denied"][0]["fix"])


class GuardBashTest(AgentTestCase):
    def denied(self, cmd, **kw):
        return [d["rule"] for d in self.guard_bash(cmd, **kw)["denied"]]

    def test_the_main_checkout_is_live(self):
        self.write("notes.txt", "x\n")
        for cmd in ("git switch work/x", "git checkout work/x", "git checkout -b work/x", "git checkout .",
                    "git checkout -- .", "git stash", "git stash push -u", "git reset --hard HEAD~1", "git clean -fd",
                    "git restore .", "git add -A", "git add .", "git add --all", "git commit -am 'x'",
                    "cd games && git add -A", "ls; git   checkout   work/x && ls", "FOO=1 git stash",
                    "git -C %s reset --hard" % shlex.quote(self.root), "(git clean -f)"):
            self.assertEqual(self.denied(cmd), ["live-checkout"], cmd)

    def test_ordinary_git_work_in_the_main_checkout_passes(self):
        self.write("notes.txt", "x\n")
        for cmd in ("git status", "git add -- notes.txt content/inbox/a.md", "git commit -m 'never git add -A or git stash'",
                    "git checkout notes.txt", "git checkout HEAD -- notes.txt", "git restore notes.txt",
                    "git merge --no-ff work/x -m 'merge'", "git push origin main", "git stash list", "git clean -n",
                    "git reset HEAD notes.txt", "git log --oneline -3", "echo 'git reset --hard'",
                    "cat > f.md <<'EOF'\ngit stash\ngit add -A\nEOF", "git worktree add ../wt -b work/y",
                    "git branch -d work/x", "echo \"unterminated"):
            self.assertEqual(self.denied(cmd), [], cmd)

    def test_shell_writes_follow_the_plan_rules(self):
        self.make_game("strict-game", "strict")
        self.make_game("guided-game", "guided")
        self.make_game("open-game", "open")
        strict = "content/games/strict-game/pages/pitch.md"
        guided = "content/games/guided-game/pages/pitch.md"
        for cmd, rule in (("echo x > %s" % strict, "strict"), ("echo x >> %s" % strict, "strict"),
                          ("sed -i 's/a/b/' %s" % strict, "strict"), ("cat draft.md | tee %s" % strict, "strict"),
                          ("cp draft.md %s" % strict, "strict"), ("rm %s" % strict, "strict"),
                          ("cd content/games/strict-game && echo x > pages/pitch.md", "strict"),
                          ("printf x > %s" % guided, "guided"), ("mv draft.md %s" % guided, "guided"),
                          ("echo x > content/games/open-game/proposals/p.md", "proposal-format")):
            self.assertEqual(self.denied(cmd), [rule], cmd)
        for cmd in ("echo x > content/games/open-game/pages/pitch.md", "cat %s > /dev/null" % strict,
                    "cp %s draft.md" % strict, "grep -c x %s" % strict, "sed -n 1,3p %s" % strict,
                    "echo x > content/games/strict-game/notes/n.md", "echo x > \"$TARGET\"",
                    "cat > draft.md <<'EOF'\necho x > %s\nEOF" % strict):
            self.assertEqual(self.denied(cmd), [], cmd)

    def test_a_linked_worktree_is_the_agents_own(self):
        wt = self.worktree()
        for cmd in ("git checkout -b work/other", "git reset --hard", "git stash", "git add -A", "git clean -fd"):
            self.assertEqual(self.denied(cmd, cwd=wt), [], cmd)
            self.assertEqual(self.denied("git -C %s %s" % (shlex.quote(wt), cmd[4:])), [], cmd)
            self.assertEqual(self.denied("cd %s && %s" % (shlex.quote(wt), cmd)), [], cmd)
        self.assertEqual(self.denied("git -C %s stash" % shlex.quote(self.root), cwd=wt), ["live-checkout"])
        self.assertEqual(self.denied("cd \"$SOMEWHERE\" && git stash"), [])

    def test_force_push_is_denied_in_any_checkout_of_the_repo(self):
        wt = self.worktree()
        for cmd in ("git push --force origin work/topic", "git push -f", "git push --force-with-lease"):
            self.assertEqual(self.denied(cmd, cwd=wt), ["force-push"], cmd)
            self.assertEqual(self.denied(cmd), ["force-push"], cmd)

    def test_owner_tooling_and_owner_files(self):
        self.make_game("open-game", "open")
        for cmd in ("./gametime owner save open-game", "python3 gametime owner decide open-game x accept",
                    "./gametime --main owner save open-game", "/somewhere/gametime owner save x",
                    "sed -i 's/open/strict/' content/games/open-game/settings.json",
                    "echo '{}' > content/games/open-game/baseline.json",
                    "echo x >> content/games/open-game/proposals/decisions.jsonl",
                    "rm content/games/open-game/baseline.json", "cp /tmp/x content/games/open-game/settings.json",
                    "cd content/games/open-game && rm baseline.json"):
            self.assertEqual(self.denied(cmd), ["owner-only"], cmd)
        for cmd in ("./gametime context open-game", "cat content/games/open-game/settings.json",
                    "cp content/games/open-game/settings.json /tmp/x", "./gametime note open-game 'the owner should look'"):
            self.assertEqual(self.denied(cmd), [], cmd)

    def test_wrappers_and_here_documents_do_not_hide_a_command(self):
        for cmd in ("cat <<EOF > notes.txt\nhi\nEOF\ngit reset --hard", "cat <<-'END' | tee x\n\tbody\n\tEND\ngit stash",
                    "bash -c 'git reset --hard'", "bash -lc \"cd . && git stash\"", "sh -c 'sh -c \"git clean -fd\"'",
                    "eval 'git stash'", "ls | xargs -n 1 git clean -fd", "python3 -c 'print(1 << 3)'; git stash"):
            self.assertEqual(self.denied(cmd), ["live-checkout"], cmd)
        for cmd in ("cat <<EOF\ngit stash\nEOF\ngit status", "bash -c 'git status'", "echo x | xargs -I{} echo {}",
                    "bash script.sh", "cat <<<'git stash'"):
            self.assertEqual(self.denied(cmd), [], cmd)

    def test_history_of_the_live_checkout_only_moves_forward(self):
        for cmd in ("git rebase origin/main", "git rebase -i HEAD~3", "git pull --rebase", "git pull -r origin main",
                    "git checkout -f", "git checkout --force main", "git add -u", "git add --update", "git add content",
                    "git add :/", "git commit --amend -m x", "git commit --amend --no-edit"):
            self.assertEqual(self.denied(cmd), ["live-checkout"], cmd)
        for cmd in ("git rebase --abort", "git rebase --continue", "git pull --no-rebase upstream main", "git pull",
                    "git add -- content/inbox/a.md", "git commit -m 'amend the notes'"):
            self.assertEqual(self.denied(cmd), [], cmd)
        wt = self.worktree()
        for cmd in ("git push origin +HEAD:main", "git push origin +work/topic"):
            self.assertEqual(self.denied(cmd), ["force-push"], cmd)
            self.assertEqual(self.denied(cmd, cwd=wt), ["force-push"], cmd)
        for cmd in ("git branch -D main", "git branch -f main HEAD~1", "git update-ref refs/heads/main HEAD~1",
                    "git filter-branch --tree-filter true"):
            self.assertEqual(self.denied(cmd, cwd=wt), ["history-rewrite"], cmd)
        for cmd in ("git rebase main", "git commit --amend -m x", "git branch -D work/old", "git add -u"):
            self.assertEqual(self.denied(cmd, cwd=wt), [], cmd)

    def test_inline_scripts_that_write_an_owner_file(self):
        self.make_game("open-game", "open")
        f = "content/games/open-game/settings.json"
        for cmd in ("python3 -c 'open(\"%s\", \"w\").write(\"{}\")'" % f,
                    "python3 -c 'import json; json.dump({}, open(\"%s\", \"w\"))'" % f,
                    "node -e 'require(\"fs\").writeFileSync(\"%s\", \"{}\")'" % f):
            self.assertEqual(self.denied(cmd), ["owner-only"], cmd)
        self.assertEqual(self.denied("python3 -c 'import json; print(json.load(open(\"%s\")))'" % f), [])

    def test_a_declared_clone_is_not_live(self):
        self.git("config", "gametime.live", "false")
        for cmd in ("git checkout -b work/x", "git stash", "git add -A", "git reset --hard", "git rebase main"):
            self.assertEqual(self.denied(cmd), [], cmd)
        self.assertEqual(self.denied("git push --force"), ["force-push"])
        self.assertEqual(self.denied("echo x > content/games/a/settings.json"), ["owner-only"])
        text = json.loads(self.ok("brief", "--json"))
        self.assertEqual((text["tree"]["live"], text["tree"]["live_declared"]), (False, False))
        self.assertIn("clone", text["text"])
        self.assertNotIn("LIVE", text["text"])
        self.git("config", "gametime.live", "true")
        self.assertEqual(self.denied("git stash"), ["live-checkout"])
        data = json.loads(self.ok("brief", "--json"))
        self.assertEqual((data["tree"]["live"], data["tree"]["live_declared"]), (True, True))
        self.assertNotIn("assumed", data["text"])
        self.git("config", "--unset", "gametime.live")
        self.assertIn("assumed", json.loads(self.ok("brief", "--json"))["text"])


class SessionCommandsTest(AgentTestCase):
    def test_brief_names_checkout_kind_modes_and_proposals(self):
        self.make_game("guided-game", "guided")
        self.ok("propose", "guided-game", "pitch", "--summary", "tighter hook", stdin=self.read("content/games/guided-game/pages/pitch.md") + "\nA tighter hook.\n")
        self.ok("idea", "a game about tides", "--title", "Tides")
        data = json.loads(self.ok("brief", "--json"))
        self.assertTrue(data["tree"]["main_checkout"])
        self.assertEqual(data["inbox_new"], 1)
        g = data["games"][0]
        self.assertEqual((g["slug"], g["mode"], g["proposals"], g["plan_ok"]), ("guided-game", "guided", 1, True))
        self.assertIn("LIVE", data["text"])
        self.assertIn("1 proposal waiting", data["text"])
        wt = self.worktree()
        text = json.loads(self.ok("brief", "--json", root=wt))["text"]
        self.assertIn("--main", text)
        self.assertNotIn("LIVE", text)

    def test_write_edits_proposes_or_refuses_by_mode(self):
        for slug, mode, locks in (("open-game", "open", ()), ("guided-game", "guided", ()),
                                  ("strict-game", "strict", ()), ("locked-game", "open", ("pitch",))):
            self.make_game(slug, mode, locks)
        new = self.read("content/games/open-game/pages/pitch.md") + "\nA sharper hook.\n"
        out = json.loads(self.ok("write", "open-game", "pitch", "--summary", "sharper hook", "--author", "agent:w", "--json", stdin=new))
        self.assertEqual((out["action"], self.read("content/games/open-game/pages/pitch.md")), ("written", new))
        self.assertIn("agent:w", out["commit_subject"])
        before = self.read("content/games/guided-game/pages/pitch.md")
        out = json.loads(self.ok("write", "guided-game", "pitch", "--summary", "sharper hook", "--json", stdin=before + "\nMore.\n"))
        self.assertEqual((out["action"], self.read("content/games/guided-game/pages/pitch.md")), ("proposed", before))
        self.assertTrue(os.path.isfile(os.path.join(self.root, out["path"])))
        for slug in ("strict-game", "locked-game"):
            rc, o, err = self.cli("write", slug, "pitch", "--summary", "x", stdin=new)
            self.assertEqual(rc, 1, err)
        rc, o, err = self.cli("write", "open-game", "pitch", "--summary", "x", stdin="no front matter\n")
        self.assertEqual(rc, 2, err)
        self.assertEqual(self.ok("plancheck").count("ok"), 4)

    def test_main_switch_runs_in_the_main_checkout(self):
        self.make_game("open-game", "open")
        wt = self.worktree()
        out = json.loads(self.ok("--main", "idea", "written from a worktree", "--title", "From worktree", "--json", root=wt))
        self.assertTrue(os.path.isfile(os.path.join(self.root, out["path"])), out)
        self.assertFalse(os.path.exists(os.path.join(wt, out["path"])))
        self.assertIn("open-game", self.ok("--main", "context", "open-game", root=wt))
        self.assertIn("open-game", self.ok("--main", "context", "open-game"))  # no-op in the main checkout

    def test_stop_check_blocks_only_what_this_tree_changed(self):
        self.make_game("guided-game", "guided")
        p = "content/games/guided-game/pages/pitch.md"
        self.write(p, self.read(p) + "\nhand edit\n")
        rc, out, err = self.cli("agent-hook", "stop", "--json")
        data = json.loads(out)
        self.assertEqual(rc, 1)
        self.assertEqual([(b["slug"], b["rule"]) for b in data["blocking"]], [("guided-game", "guided")])
        self.assertIn("./gametime propose guided-game pitch", data["blocking"][0]["fix"])
        # once someone else's change is committed on main it is reported, not blocked on
        self.commit_all("docs(content): record changes made outside SlopPipe",
                        "Changed in the checkout, not saved from SlopPipe.")
        rc, out, err = self.cli("agent-hook", "stop", "--json")
        data = json.loads(out)
        self.assertEqual((rc, data["blocking"], data["info"], data["checked"]), (0, [], [], []))  # untouched: not scanned
        rc, out, err = self.cli("agent-hook", "stop", "--all", "--json")
        data = json.loads(out)
        self.assertEqual((rc, data["blocking"], len(data["info"])), (0, [], 1))
        # a worktree branch that carries the same kind of change is blocked for its own commits
        wt = self.worktree()
        self.write("content/games/guided-game/pages/mechanics.md", self.read("content/games/guided-game/pages/mechanics.md") + "\nmine\n", root=wt)
        self.git("add", "-A", cwd=wt)
        self.git("commit", "-q", "-m", "docs: branch edit", cwd=wt)
        rc, out, err = self.cli("agent-hook", "stop", "--json", root=wt)
        data = json.loads(out)
        self.assertEqual(rc, 1)
        self.assertEqual([b["doc"] for b in data["blocking"]], ["mechanics"])
        self.assertEqual([b["doc"] for b in data["info"]], ["pitch"])
        self.assertEqual(data["checked"], ["guided-game"])

    def test_a_guard_that_cannot_run_says_so(self):
        self.make_game("guided-game", "guided")
        page = os.path.join(self.root, "content", "games", "guided-game", "pages", "pitch.md")
        payload = {"cwd": self.root, "tool_input": {"file_path": page}}
        self.assertEqual(self.hook("guard", payload)["hookSpecificOutput"]["permissionDecision"], "deny")
        self.write("lib/gametime_agent.py", "raise RuntimeError('broken')\n")
        out = self.hook("guard", payload)
        self.assertNotIn("hookSpecificOutput", out)  # still fails open
        self.assertIn("did NOT run", out["systemMessage"])
        self.assertIn("guard", self.read(".cache/hooks.log"))
        self.assertIn("did NOT run", self.hook("bash", {"cwd": self.root, "tool_input": {"command": "git stash"}})["systemMessage"])
        self.assertIn("did NOT run", self.hook("stop", {"cwd": self.root})["systemMessage"])
        self.assertEqual(self.hook("guard", payload, provider="codex"), {})  # logged only
        self.assertEqual(len(self.read(".cache/hooks.log").splitlines()), 4)

    def test_a_guard_warning_reaches_the_agent(self):
        self.make_game("shop-game", "strict", protected=True)
        self.write("games/shop-game/game.json", json.dumps({"contract": 1, "slug": "shop-game", "kit": "fake",
                                                            "target": "t1", "recipe": "puzzle"}) + "\n")
        self.write("platforms/fake/kit.json", json.dumps({
            "contract": 1, "kit": "fake", "title": "Fake", "targets": [{"id": "t1", "title": "T1", "artifact": "rom"}],
            "recipes": ["puzzle"], "default_target": "t1", "default_recipe": "puzzle", "capabilities": ["new"]}) + "\n")
        out = self.hook("guard", {"cwd": self.root, "tool_input": {"file_path": os.path.join(self.root, "platforms", "fake", "kit")}})
        h = out["hookSpecificOutput"]
        self.assertNotIn("permissionDecision", h)
        self.assertIn("protected check", h["additionalContext"])
        self.assertIn("shop-game", out["systemMessage"])

    def test_changes_tells_owner_agent_and_outside_commits_apart(self):
        self.make_game("open-game", "open")
        self.ok("note", "open-game", "first note", "--author", "agent:builder")
        self.commit_all("docs(content): note for open-game (agent:builder)")
        self.write("content/games/open-game/notes/loose.md", "loose\n")
        self.commit_all("docs(content): record changes made outside SlopPipe", "Changed in the checkout, not saved from SlopPipe.")
        self.write("content/games/open-game/notes/owner.md", "owner\n")
        self.commit_all("docs(notes): owner note", "SlopPipe-Saved: owner")
        data = json.loads(self.ok("changes", "open-game", "--json"))
        self.assertEqual([c["who"] for c in data["commits"]], ["owner", "outside SlopPipe", "agent:builder", "owner"])
        self.assertEqual(data["games"][0]["slug"], "open-game")
        # The body marker alone stopped counting when the trailer arrived; a trailer must end the message.
        lib = self.load_lib()
        self.assertTrue(lib._owner_commit("Saved from SlopPipe.\n\n- a\n", "2026-12-17T10:00:00-05:00"))
        self.assertFalse(lib._owner_commit("Saved from SlopPipe.\n\n- a\n", "2026-12-19T00:00:00+00:00"))
        self.assertFalse(lib._owner_commit("SlopPipe-Saved: owner\n\nmore text\n", "2027-01-01T00:00:00+00:00"))
        self.assertTrue(lib._owner_commit("x\n\nSlopPipe-Saved: owner\n", "2027-01-01T00:00:00+00:00"))
        rc, out, err = self.cli("changes", "nope")
        self.assertEqual(rc, 2)


class HookAdapterTest(AgentTestCase):
    def test_guard_denies_with_the_fix_and_stays_quiet_otherwise(self):
        self.make_game("guided-game", "guided")
        page = os.path.join(self.root, "content", "games", "guided-game", "pages", "pitch.md")
        out = self.hook("guard", {"cwd": self.root, "tool_name": "Edit", "tool_input": {"file_path": page}})
        h = out["hookSpecificOutput"]
        self.assertEqual((h["hookEventName"], h["permissionDecision"]), ("PreToolUse", "deny"))
        self.assertIn("./gametime propose guided-game pitch", h["permissionDecisionReason"])
        self.assertEqual(self.hook("guard", {"cwd": self.root, "tool_input": {"file_path": os.path.join(self.root, "x.py")}}), {})
        patch = "*** Begin Patch\n*** Update File: content/games/guided-game/pages/pitch.md\n@@\n-a\n+b\n*** End Patch\n"
        out = self.hook("guard", {"cwd": self.root, "tool_name": "apply_patch", "tool_input": {"input": patch}}, provider="codex")
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "deny")

    def test_bash_and_stop_and_session(self):
        self.make_game("guided-game", "guided")
        out = self.hook("bash", {"cwd": self.root, "tool_input": {"command": "git stash"}})
        self.assertEqual(out["hookSpecificOutput"]["permissionDecision"], "deny")
        self.assertEqual(self.hook("bash", {"cwd": self.root, "tool_input": {"command": "git status"}}), {})
        self.assertEqual(self.hook("stop", {"cwd": self.root}), {})
        p = "content/games/guided-game/pages/pitch.md"
        self.write(p, self.read(p) + "\nhand edit\n")
        self.assertEqual(self.hook("stop", {"cwd": self.root})["decision"], "block")
        again = self.hook("stop", {"cwd": self.root, "stop_hook_active": True})
        self.assertNotIn("decision", again)
        self.assertIn("systemMessage", again)
        ctx = self.hook("session", {"cwd": self.root, "hook_event_name": "SessionStart"})["hookSpecificOutput"]
        self.assertIn("guided-game", ctx["additionalContext"])

    def test_other_repositories_and_broken_input_fail_open(self):
        self.make_game("strict-game", "strict")
        clone = os.path.join(self.tmp, "scratch-clone")
        self.git("clone", "-q", self.root, clone, cwd=self.tmp)
        page = os.path.join(clone, "content", "games", "strict-game", "pages", "pitch.md")
        self.assertEqual(self.hook("guard", {"cwd": clone, "tool_input": {"file_path": page}}), {})
        self.assertEqual(self.hook("bash", {"cwd": clone, "tool_input": {"command": "git stash"}}), {})
        self.assertEqual(self.hook("guard", "not json"), {})
        self.assertEqual(self.hook("nonsense", {}), {})
        self.assertEqual(self.hook("guard", {"cwd": self.root, "tool_input": {"file_path": 7}}), {})

    def test_design_writer_stays_in_content_and_scratch(self):
        self.make_game("open-game", "open")
        r = self.root
        deny = self.hook("content-only", {"cwd": r, "tool_input": {"file_path": os.path.join(r, "games", "x", "main.c")}})
        self.assertEqual(deny["hookSpecificOutput"]["permissionDecision"], "deny")
        for ok in ("content/games/open-game/pages/pitch.md", ".cache/scratch/draft.md"):
            self.assertEqual(self.hook("content-only", {"cwd": r, "tool_input": {"file_path": os.path.join(r, *ok.split("/"))}}), {})


if __name__ == "__main__":
    unittest.main()
