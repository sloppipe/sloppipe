"""The agent instructions name real things: every `./gametime` command and flag, repo path, skill and
agent type that AGENTS.md, the skills (.agents/skills/) and the agent types (.claude/agents/) mention
exists. Instructions drift silently otherwise: an agent told to run a command that is gone, or to
load a skill that was never installed, guesses.

Run: python3 -m unittest discover -s tests/cli -v
"""
import glob
import importlib.util
import os
import re
import unittest
from importlib.machinery import SourceFileLoader

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SPAN_RE = re.compile(r"`([^`]+)`")
COMMAND_RE = re.compile(r"\./gametime\s+(?:--main\s+)?([a-z][a-z-]*)((?:[^`|;&\n]|\n(?!\n))*)")
FLAG_RE = re.compile(r"(?<![\w-])(--[a-z][a-z-]*)")
PATH_RE = re.compile(r"^(?:(?:docs|platforms|recipes|examples|site|lib|tests|sloppipe|content/templates|\.agents|\.claude|\.codex)"
                     r"/[A-Za-z0-9_./-]+|[A-Z]+\.md|gametime)$")
SKILL_NAME_RE = re.compile(r"^(?:game|kit)-[a-z]+$")
FOREIGN_SKILL_RE = re.compile(r"`[a-z][a-z0-9-]*:[a-z][a-z0-9-]*`")
GLOBAL_FLAGS = {"--main", "--json", "--help"}
# Named relative to a kit or game folder, not to the repository root.
RELATIVE = {"VERSIONS.md", "docs/brief.md"}


def load_cli():
    loader = SourceFileLoader("gametime_for_skills", os.path.join(REPO, "gametime"))
    spec = importlib.util.spec_from_loader("gametime_for_skills", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


def subcommands(parser):
    """{verb: (option strings, {nested verb: option strings})} of an argparse parser."""
    out = {}
    for action in parser._actions:
        if not hasattr(action, "choices") or not isinstance(action.choices, dict):
            continue
        for name, sp in action.choices.items():
            flags = {o for a in sp._actions for o in a.option_strings}
            out[name] = (flags, {k: v[0] for k, v in subcommands(sp).items()})
    return out


class InstructionsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skills = sorted(os.path.basename(os.path.dirname(p))
                            for p in glob.glob(os.path.join(REPO, ".agents", "skills", "*", "SKILL.md")))
        cls.agents = sorted(os.path.basename(p)[:-3] for p in glob.glob(os.path.join(REPO, ".claude", "agents", "*.md")))
        cls.files = ([os.path.join(REPO, "AGENTS.md")] +
                     [os.path.join(REPO, ".agents", "skills", s, "SKILL.md") for s in cls.skills] +
                     [os.path.join(REPO, ".claude", "agents", a + ".md") for a in cls.agents])
        cls.text = {}
        for p in cls.files:
            with open(p, encoding="utf-8") as f:
                cls.text[os.path.relpath(p, REPO)] = f.read()
        cls.commands = subcommands(load_cli().parser(owner=True))

    def test_there_is_something_to_check(self):
        self.assertGreaterEqual(len(self.skills), 9)
        self.assertGreaterEqual(len(self.agents), 4)
        self.assertIn("land", self.commands)

    def test_every_gametime_command_and_flag_exists(self):
        bad, seen = [], 0
        for name, text in self.text.items():
            for m in COMMAND_RE.finditer(text):
                verb, rest = m.group(1), m.group(2)
                seen += 1
                if verb not in self.commands:
                    bad.append("%s: ./gametime %s is not a command" % (name, verb))
                    continue
                flags, nested = self.commands[verb]
                allowed = flags | GLOBAL_FLAGS
                for sub, sub_flags in nested.items():
                    if re.match(r"\s+(?:\S+\s+)?%s\b" % re.escape(sub), rest):
                        allowed = allowed | sub_flags
                rest = rest.split("`")[0]
                for flag in FLAG_RE.findall(rest):
                    if flag not in allowed:
                        bad.append("%s: ./gametime %s has no %s" % (name, verb, flag))
        self.assertGreater(seen, 60)
        self.assertEqual(bad, [])

    def test_every_repo_path_exists(self):
        bad = []
        for name, text in self.text.items():
            for span in SPAN_RE.findall(text):
                span = span.strip().rstrip("/")
                if PATH_RE.match(span) and span not in RELATIVE and not os.path.exists(os.path.join(REPO, span)):
                    bad.append("%s: %s does not exist" % (name, span))
        self.assertEqual(bad, [])

    def test_every_skill_and_agent_type_named_exists(self):
        bad = []
        known = set(self.skills) | set(self.agents)
        for name, text in self.text.items():
            for ref in FOREIGN_SKILL_RE.findall(text):
                if not ref.startswith("`agent:"):
                    bad.append("%s: %s is a skill from a plugin this repository does not ship" % (name, ref))
            for span in SPAN_RE.findall(text):
                if SKILL_NAME_RE.match(span) and span not in known:
                    bad.append("%s: no skill or agent type called %s" % (name, span))
            front = text.split("---")[1] if text.startswith("---") else ""
            for s in re.findall(r"^\s+-\s+((?:game|kit)-[a-z]+)\s*$", front, re.M):
                if s not in self.skills:
                    bad.append("%s: frontmatter lists the skill %s, which does not exist" % (name, s))
        for a in self.agents:
            if "`%s`" % a not in self.text["AGENTS.md"]:
                bad.append("AGENTS.md does not name the agent type %s" % a)
        for s in self.skills:
            if "`%s`" % s not in self.text["AGENTS.md"]:
                bad.append("AGENTS.md does not map a request to the skill %s" % s)
            link = os.path.join(REPO, ".claude", "skills", s, "SKILL.md")
            if not os.path.isfile(link):
                bad.append(".claude/skills/%s does not resolve to the skill" % s)
            with open(os.path.join(REPO, ".agents", "skills", s, "SKILL.md"), encoding="utf-8") as f:
                if not re.search(r"^name: %s$" % re.escape(s), f.read(), re.M):
                    bad.append(".agents/skills/%s/SKILL.md: name does not match its folder" % s)
        self.assertEqual(bad, [])


if __name__ == "__main__":
    unittest.main()
