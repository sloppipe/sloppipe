"""Page templates: every id the CLI knows has a file, makes a valid page, and matches the app's list."""
import importlib.machinery
import importlib.util
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def load_cli():
    loader = importlib.machinery.SourceFileLoader("gametime_cli", os.path.join(REPO, "gametime"))
    spec = importlib.util.spec_from_loader("gametime_cli", loader)
    mod = importlib.util.module_from_spec(spec)
    loader.exec_module(mod)
    return mod


class TemplatesTest(unittest.TestCase):
    def setUp(self):
        self.ids = list(load_cli().TEMPLATE_IDS)

    def test_app_and_cli_list_the_same_templates(self):
        with open(os.path.join(REPO, "sloppipe", "src", "server", "content", "docs.ts"), encoding="utf-8") as f:
            src = f.read()

        def ids(name):
            body = re.search(r"export const %s = \[(.*?)\] as const;" % name, src, re.S).group(1)
            return re.findall(r'^\s*"([a-z0-9-]+)",', body, re.M)
        core = [i for i in ids("TEMPLATE_IDS") if i != "free"]
        self.assertEqual(core + ids("EXTRA_TEMPLATE_IDS") + ["free"], self.ids)

    def test_every_template_makes_a_valid_page(self):
        tmp = tempfile.mkdtemp(prefix="gametime templates ")
        try:
            root = os.path.join(tmp, "repo")
            os.makedirs(os.path.join(root, "games"))
            shutil.copy(os.path.join(REPO, "gametime"), os.path.join(root, "gametime"))
            shutil.copytree(os.path.join(REPO, "content", "templates"), os.path.join(root, "content", "templates"))
            self.assertEqual(sorted(os.listdir(os.path.join(root, "content", "templates"))),
                             sorted(i + ".md" for i in self.ids))

            def run(*args):
                p = subprocess.run([sys.executable, os.path.join(root, "gametime")] + list(args), cwd=root,
                                   capture_output=True, text=True, timeout=60)
                self.assertEqual(p.returncode, 0, "%s\n%s%s" % (args, p.stdout, p.stderr))
            run("concept", "demo", "--title", "Demo")
            for tid in self.ids:
                if tid == "pitch":
                    continue
                run("page", "demo", tid, *(["--id", "notes-page"] if tid == "free" else []))
            run("validate")
            orders = []
            for tid in self.ids:
                with open(os.path.join(root, "content", "templates", tid + ".md"), encoding="utf-8") as f:
                    orders.append(int(re.search(r"^order: (\d+)$", f.read(), re.M).group(1)))
            self.assertEqual(len(set(orders)), len(orders), "template orders must be unique")
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
