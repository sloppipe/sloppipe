"""Kit evidence freshness (`./gametime list` and `list --json`, `kits[].evidence`): is a kit's
platforms/<kit>/status.json still evidence for the kit as committed? The cases live in
tests/cli/fixtures/kit-evidence.json, shared with the Studio's test (sloppipe/src/server/studio/
freshness.test.ts), so both implementations apply one rule.

Run: python3 -m unittest discover -s tests/cli -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FIXTURE = os.path.join(REPO, "tests", "cli", "fixtures", "kit-evidence.json")


def resolve(value, marks):
    """'@NAME' -> full commit id, '@NAME:7' -> its first 7 characters, recursively."""
    if isinstance(value, dict):
        return {k: resolve(v, marks) for k, v in value.items()}
    if isinstance(value, list):
        return [resolve(v, marks) for v in value]
    if isinstance(value, str) and value.startswith("@"):
        name, _, n = value[1:].partition(":")
        return marks[name][:int(n)] if n else marks[name]
    return value


class KitEvidenceTest(unittest.TestCase):
    def setUp(self):
        with open(FIXTURE, encoding="utf-8") as f:
            self.fx = json.load(f)
        self.tmp = os.path.realpath(tempfile.mkdtemp(prefix="gametime evidence "))
        self.root = os.path.join(self.tmp, "repo")
        os.makedirs(self.root)
        shutil.copy(os.path.join(REPO, "gametime"), os.path.join(self.root, "gametime"))
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_SYSTEM=os.devnull,
                        GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.invalid",
                        GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.invalid",
                        GAMETIME_STATE_DIR=os.path.join(self.tmp, "state"))
        for k in ("GAMETIME_ROOT", "GAMETIME_AUTHOR", "GAMETIME_OWNER_TOOLING"):
            self.env.pop(k, None)
        self.git("init", "-q", "-b", "main")
        marks = {}
        for i, step in enumerate(self.fx["steps"]):
            for rel, data in step["write"].items():
                self.write(rel, json.dumps(resolve(data, marks), indent=2) + "\n" if isinstance(data, dict) else data)
            if i == 0:
                # The CLI lists only kits with a valid kit.json (the Studio test does not need one).
                for kit in self.fx["kits"]:
                    self.write("platforms/%s/kit.json" % kit, json.dumps({
                        "contract": 1, "kit": kit, "title": kit, "recipes": [], "capabilities": ["new"],
                        "targets": [{"id": "t", "title": "T", "artifact": "x"}]}) + "\n")
            self.git("add", "-A")
            self.git("commit", "-q", "-m", step["subject"])
            if step.get("mark"):
                marks[step["mark"]] = self.git("rev-parse", "HEAD").strip()

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write(self, rel, text):
        full = os.path.join(self.root, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w", encoding="utf-8") as f:
            f.write(text)

    def git(self, *args):
        p = subprocess.run(["git"] + list(args), cwd=self.root, env=self.env, capture_output=True, text=True)
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout

    def listed(self):
        p = subprocess.run([sys.executable, os.path.join(self.root, "gametime"), "list", "--json"],
                           capture_output=True, text=True, cwd=self.root, env=self.env, timeout=60)
        self.assertEqual(p.returncode, 0, p.stderr)
        return {k["kit"]: k for k in json.loads(p.stdout)["kits"]}

    def check(self, kits, expect):
        for kit, want in expect.items():
            ev = kits[kit]["evidence"]
            for key, value in want.items():
                self.assertEqual(ev[key], value, "%s.%s: %s" % (kit, key, ev))
            self.assertEqual(ev["refresh"], "./gametime selftest --kit %s" % kit)
            self.assertTrue(ev["detail"], ev)

    def test_each_state(self):
        kits = self.listed()
        self.check(kits, self.fx["expect"])
        self.assertIn("2 files changed in 2 commits", kits["stale"]["evidence"]["detail"])

    def test_human_list_flags_stale_and_dirty_only(self):
        p = subprocess.run([sys.executable, os.path.join(self.root, "gametime"), "list"],
                           capture_output=True, text=True, cwd=self.root, env=self.env, timeout=60)
        lines = {line.split()[0]: line for line in p.stdout.splitlines() if line.startswith("  ")}
        self.assertIn("[evidence stale:", lines["stale"])
        self.assertIn("refresh: ./gametime selftest --kit stale", lines["stale"])
        self.assertIn("[evidence dirty:", lines["dirty"])
        self.assertIn("[evidence unknown:", lines["lost"])
        for kit in ("fresh", "short", "reverted", "norev", "nostatus"):
            self.assertNotIn("[evidence", lines[kit])

    def test_without_git_everything_is_unknown(self):
        shutil.rmtree(os.path.join(self.root, ".git"))
        self.check(self.listed(), self.fx["nogit"])


if __name__ == "__main__":
    unittest.main()
