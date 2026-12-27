"""Agent-session commands of ./gametime: guard, brief, agent-hook, changes, and the --main switch.

Loaded on demand by ./gametime, which passes itself in as `gt` (so the rules here are the CLI's own:
may_change, scan_entry, plan_check). Stdlib only. The hook adapters in .agents/hooks/ call these
commands and hold no policy of their own; everything here also works by hand, with no agent tooling.

These are cooperative guards against mistakes, not a security boundary: see docs/sloppipe/CONTENT.md.
"""
import datetime
import json
import os
import re
import shlex
import subprocess
import sys

OWNER_FILES = {
    "settings.json": "settings (mode, locks, title) are the owner's: they are changed in SlopPipe",
    "baseline.json": "only an owner save in SlopPipe updates the baseline",
    "proposals/decisions.jsonl": "only the owner accepts or rejects proposals, in SlopPipe",
}
OWNER_FILE_RE = re.compile(r"(^|/)content/games/[^/]+/(settings\.json|baseline\.json|proposals/decisions\.jsonl)$")
SEPARATORS = set(";&|()")
PREFIX_WORDS = {"if", "then", "else", "elif", "do", "while", "until", "{", "}", "!", "time", "command", "exec",
                "sudo", "env", "nohup", "builtin"}
ASSIGN_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
OWNER_MARKERS = ("Saved from SlopPipe.",)
OWNER_TRAILER = "SlopPipe-Saved: owner"
OWNER_TRAILER_SINCE = datetime.datetime(2026, 12, 19, tzinfo=datetime.timezone.utc)
OUTSIDE_MARKER = "Changed in the checkout, not saved from SlopPipe."
AGENT_RE = re.compile(r"\bagent:([A-Za-z0-9_.-]+)")
# The live marker: `git config gametime.live true` in the checkout SlopPipe serves (the committer's
# install script sets it), `false` in an ordinary clone. Unset counts as live, as before the marker.
LIVE_KEY = "gametime.live"
HEREDOC_RE = re.compile(r"(?<!<)<<(-?)\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\2")
SHELLS = {"bash", "sh", "zsh", "dash", "ksh"}
XARGS_VALUE_FLAGS = {"-I", "-n", "-P", "-L", "-d", "-E", "-s", "-a"}
SCRIPT_WRITE_RE = re.compile(r"""["']\s*[wax]\+?[bt]?["']|write_text|write_bytes|writeFile|\.write\(|json\.dump\(|unlink|os\.remove|rmtree""")
OWNER_FILE_ANY_RE = re.compile(r"content/games/[^/\s\"']+/(settings\.json|baseline\.json|proposals/decisions\.jsonl)")


# ---- git facts

def _git(cwd, *args, timeout=10):
    """stdout of a git command, or None when it fails or git is missing."""
    try:
        p = subprocess.run(["git", "-C", cwd] + list(args), capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return p.stdout.rstrip("\n") if p.returncode == 0 else None


def _real(p):
    return os.path.realpath(p) if p else None


def tree_info(cwd):
    """What kind of checkout `cwd` is in: {git, top, common, main_checkout, branch, main_root, live,
    live_declared}. live: this is the tree SlopPipe serves (the main checkout, unless gametime.live is false)."""
    info = {"git": False, "top": None, "common": None, "main_checkout": False, "branch": None, "main_root": None,
            "live": False, "live_declared": None}
    if not cwd or not os.path.isdir(cwd):
        return info
    top = _git(cwd, "rev-parse", "--show-toplevel")
    if not top:
        return info
    gd = _real(_git(cwd, "rev-parse", "--path-format=absolute", "--git-dir"))
    cd = _real(_git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"))
    info.update({"git": True, "top": _real(top), "common": cd, "main_checkout": bool(gd and gd == cd),
                 "branch": _git(cwd, "symbolic-ref", "--short", "-q", "HEAD")})
    if cd and os.path.basename(cd) == ".git":
        info["main_root"] = os.path.dirname(cd)
    declared = _git(cwd, "config", "--get", "--type=bool", LIVE_KEY)
    info["live_declared"] = {"true": True, "false": False}.get(declared)
    info["live"] = info["main_checkout"] and info["live_declared"] is not False
    return info


def root_info(gt):
    """tree_info for the repo this CLI belongs to; git is False when ROOT is not itself a checkout root."""
    info = tree_info(gt.ROOT)
    if info["git"] and info["top"] != _real(gt.ROOT):
        info = dict(info, git=False, main_checkout=False, branch=None, live=False)
    return info


def main_script(gt):
    """Path of ./gametime in the main checkout when this one is a linked worktree, else None."""
    info = root_info(gt)
    if not info["git"] or info["main_checkout"] or not info["main_root"]:
        return None
    other = os.path.join(info["main_root"], "gametime")
    return other if os.path.isfile(other) and _real(other) != _real(os.path.join(gt.ROOT, "gametime")) else None


# ---- guard --write

def protected_games(gt):
    """{slug: kit or None} for entries whose settings say protected."""
    out = {}
    for s in gt.entry_slugs():
        data, _ = gt.read_json(os.path.join(gt.entry_dir(s), "settings.json"))
        if data and data.get("protected") is True:
            g = gt.kit_game_for(s)
            out[s] = g.get("kit") if g else None
    return out


def classify_write(gt, path, cwd, protected=None):
    """(verdict, rule, detail, fix) for one path an agent wants to write. verdict: allow | deny | warn."""
    root = _real(gt.ROOT)
    ap = _real(os.path.join(cwd or root, os.path.expanduser(path)))
    if not (ap == root or ap.startswith(root + os.sep)):
        return ("allow", None, None, None)
    r = os.path.relpath(ap, root).replace(os.sep, "/")
    parts = r.split("/")
    protected = protected_games(gt) if protected is None else protected
    if parts[0] == "games" and len(parts) >= 2 and parts[1] in protected:
        return ("deny", "protected", "games/%s is a protected game: no edits" % parts[1],
                "leave it unchanged; to verify it, run ./gametime test %s" % parts[1])
    if parts[0] == "platforms" and len(parts) >= 3 and parts[1] in set(protected.values()):
        slug = sorted(s for s, k in protected.items() if k == parts[1])[0]
        return ("warn", "protected-kit", "platforms/%s backs the protected game %s" % (parts[1], slug),
                "run the protected check (AGENTS.md, Checkouts): ./gametime test %s passes the same scenarios before "
                "and after the change, and games/%s stays unchanged" % (slug, slug))
    if parts[0] != "content" or len(parts) < 4 or parts[1] != "games":
        return ("allow", None, None, None)
    slug, sub = parts[2], "/".join(parts[3:])
    if sub in OWNER_FILES:
        return ("deny", "owner-only", "%s: %s" % (r, OWNER_FILES[sub]),
                "do not write it; to suggest a change, ./gametime note %s \"...\"" % slug)
    if sub.startswith("proposals/"):
        return ("deny", "proposal-format", "%s: proposals are written by the CLI, never by hand" % r,
                "./gametime propose %s <doc> --summary \"what and why\" --file <draft with the full new document>" % slug)
    if sub.startswith("notes/"):
        return ("allow", None, None, None)
    if sub == "goals.json":
        doc = "goals"
    elif sub.startswith("moodboard/") or sub == "moodboard":
        doc = "moodboard"
    elif sub.startswith("pages/") and sub.endswith(".md") and "/" not in sub[6:]:
        doc = sub[6:-3]
    else:
        return ("allow", None, None, None)
    if not os.path.isfile(os.path.join(gt.entry_dir(slug), "settings.json")):
        return ("allow", None, None, None)
    mc = gt.may_change(gt.scan_entry(slug))
    action = mc["docs"].get(doc, mc["new_pages"])
    if action == "edit":
        return ("allow", None, None, None)
    if action == "propose":
        return ("deny", "guided", "%s is in guided mode: %s changes only through a proposal the owner accepts" % (slug, doc),
                "write the full new document to a scratch file, then ./gametime propose %s %s --summary \"what and why\" "
                "--file <scratch file>" % (slug, doc))
    rule = "locked" if doc in mc["locked"] else "strict"
    why = "%s is locked" % doc if rule == "locked" else "%s is in strict mode" % slug
    return ("deny", rule, "%s: agents may only read %s" % (why, doc),
            "write a note instead: ./gametime note %s \"...\" --page %s" % (slug, doc))


def guard_write(gt, paths, cwd):
    protected = protected_games(gt)
    denied, warnings = [], []
    for p in paths:
        verdict, rule, detail, fix = classify_write(gt, p, cwd, protected)
        if verdict != "allow":
            (denied if verdict == "deny" else warnings).append({"path": p, "rule": rule, "detail": detail, "fix": fix})
    return {"ok": not denied, "denied": denied, "warnings": warnings}


# ---- guard --bash

def _strip_heredocs(cmd):
    """`cmd` without the bodies of its here-documents: the commands before, on and after them stay.
    A `<<WORD` whose terminator line never comes is left as it is (it is not a here-document)."""
    lines, out, i = cmd.split("\n"), [], 0
    while i < len(lines):
        line = lines[i]
        i += 1
        for m in list(HEREDOC_RE.finditer(line)):
            end = next((j for j in range(i, len(lines))
                        if (lines[j].lstrip("\t") if m.group(1) else lines[j]) == m.group(3)), None)
            if end is None:
                break
            line = line.replace(m.group(0), " ", 1)
            i = end + 1
        out.append(line)
    return "\n".join(out)


def _tokens(cmd):
    """Shell words of `cmd` without here-document bodies, or None when it does not parse."""
    head = _strip_heredocs(cmd)
    head = head.replace("\\\n", " ").replace("\n", " ; ")
    lex = shlex.shlex(head, posix=True, punctuation_chars=True)
    lex.whitespace_split = True
    lex.commenters = ""
    try:
        return list(lex)
    except ValueError:
        return None


def _simple_commands(tokens):
    cur = []
    for t in tokens:
        if t and set(t) <= SEPARATORS:
            if cur:
                yield cur
            cur = []
        else:
            cur.append(t)
    if cur:
        yield cur


def _strip_prefix(argv):
    argv = list(argv)
    while argv and (argv[0] in PREFIX_WORDS or ASSIGN_RE.match(argv[0])):
        argv.pop(0)
    return argv


def _literal(p):
    return not any(c in p for c in "$`*?")


def _join(cwd, p):
    p = os.path.expanduser(p)
    if os.path.isabs(p):
        return os.path.normpath(p)
    return os.path.normpath(os.path.join(cwd, p)) if cwd else None


def _git_call(argv, cwd):
    """(subcommand, args, effective cwd or None) for a git argv."""
    i, c = 1, cwd
    while i < len(argv):
        a = argv[i]
        if a == "-C" and i + 1 < len(argv):
            c = _join(c, argv[i + 1]) if _literal(argv[i + 1]) else None
            i += 2
        elif a in ("--git-dir", "--work-tree") or a.startswith("--git-dir=") or a.startswith("--work-tree="):
            return None, [], None
        elif a in ("-c", "--namespace", "--exec-path", "--config-env") and i + 1 < len(argv):
            i += 2
        elif a.startswith("-"):
            i += 1
        else:
            break
    return (argv[i] if i < len(argv) else None), argv[i + 1:], c


def _owner_file(tok, cwd):
    if not tok or tok.startswith("-"):
        return False
    full = _join(cwd, tok) if _literal(tok) else None
    return bool(OWNER_FILE_RE.search((full or tok).replace(os.sep, "/")))


def _hit(rule, detail, fix):
    return {"rule": rule, "detail": detail, "fix": fix}


def _inner_command(argv, exe):
    """The shell text or argv a wrapper runs: (`sh -c TEXT`, `eval TEXT`) -> text, (`xargs CMD...`) -> argv."""
    if exe in SHELLS:
        for i, a in enumerate(argv[1:], 1):
            if a.startswith("-") and not a.startswith("--") and "c" in a[1:]:
                return (argv[i + 1] if i + 1 < len(argv) else None), None
            if not a.startswith("-"):
                break
        return None, None
    if exe == "eval":
        return " ".join(argv[1:]) or None, None
    if exe == "xargs":
        i = 1
        while i < len(argv) and argv[i].startswith("-"):
            i += 2 if argv[i] in XARGS_VALUE_FLAGS else 1
        return None, argv[i:] or None
    return None, None


def guard_bash(gt, cmd, cwd, _depth=0):
    """Deny only clear cases; anything that does not parse or is ambiguous passes."""
    out = {"ok": True, "denied": []}
    tokens = _tokens(cmd or "")
    if not tokens:
        return out
    home = root_info(gt)
    trees = {}

    def tree(c):
        if c not in trees:
            trees[c] = tree_info(c)
        return trees[c]

    def ours(c):  # c is a checkout of this repository (main checkout or a linked worktree)
        t = tree(c) if c else None
        return bool(t and t["git"] and home["git"] and t["common"] == home["common"])

    def live(c):  # c is inside the live checkout, the tree SlopPipe serves
        return ours(c) and tree(c)["live"]

    denied = out["denied"]
    cwd = os.path.normpath(cwd) if cwd else None
    for raw in _simple_commands(tokens):
        argv = _strip_prefix(raw)
        if not argv:
            continue
        exe = os.path.basename(argv[0])
        text, inner = _inner_command(argv, exe)
        if inner:
            argv, exe = inner, os.path.basename(inner[0])
        elif text and _depth < 3:
            for d in guard_bash(gt, text, cwd, _depth + 1)["denied"]:
                if d not in denied:
                    denied.append(d)
            continue
        # redirections into an owner file
        written = []  # literal paths this command would write, for the same rules as an Edit or Write
        for i, t in enumerate(argv[:-1]):
            if t in (">", ">>", ">|"):
                written.append(argv[i + 1])
                if _owner_file(argv[i + 1], cwd):
                    denied.append(_hit("owner-only", "redirect into %s" % argv[i + 1], "owner files change only in SlopPipe"))
        if exe == "cd":
            cwd = _join(cwd, argv[1]) if len(argv) > 1 and _literal(argv[1]) and argv[1] != "-" else None
            continue
        if exe in ("python", "python3") or re.match(r"^python3\.\d+$", exe):
            rest = [a for a in argv[1:] if not a.startswith("-")]
            if rest and os.path.basename(rest[0]) == "gametime":
                argv, exe = argv[argv.index(rest[0]):], "gametime"
        if exe in ("python", "python3", "node", "ruby", "perl") or re.match(r"^python3\.\d+$", exe):
            # an inline script that names an owner file and writes: the one clear case of a scripted write
            for i, a in enumerate(argv[1:-1], 1):
                code = argv[i + 1]
                if a in ("-c", "-e") and OWNER_FILE_ANY_RE.search(code) and SCRIPT_WRITE_RE.search(code):
                    denied.append(_hit("owner-only", "an inline %s script would change %s"
                                       % (exe, OWNER_FILE_ANY_RE.search(code).group(0)),
                                       "owner files change only in SlopPipe"))
        if exe == "gametime":
            args = [a for a in argv[1:] if a != "--main"]
            if args and args[0] == "owner":
                denied.append(_hit("owner-only", "./gametime owner is the owner's tooling",
                                   "agents never run it; the owner saves and decides in SlopPipe"))
            continue
        if exe in ("tee", "truncate", "rm", "mv", "shred", "unlink"):
            hits = [a for a in argv[1:] if _owner_file(a, cwd)]
        elif exe in ("cp", "install", "ln", "rsync"):
            hits = [a for a in argv[-1:] if len(argv) > 2 and _owner_file(a, cwd)]
        elif exe in ("sed", "perl") and any(re.match(r"^(-[A-Za-z]*i|--in-place)", a) for a in argv[1:]):
            hits = [a for a in argv[1:] if _owner_file(a, cwd)]
        else:
            hits = []
        for a in hits:
            denied.append(_hit("owner-only", "%s would change %s" % (exe, a), "owner files change only in SlopPipe"))
        # the same plan rules as an Edit or Write, for the paths a shell command clearly writes
        plain = [a for a in argv[1:] if not a.startswith("-")]
        if exe in ("tee", "truncate", "rm", "mv", "shred", "unlink"):
            written += plain
        elif exe in ("cp", "install", "ln", "rsync") and len(plain) > 1:
            written += plain[-1:]
        elif exe in ("sed", "perl") and any(re.match(r"^(-[A-Za-z]*i|--in-place)", a) for a in argv[1:]):
            written += plain
        seen = set((d["rule"], d["detail"]) for d in denied)
        for a in written:
            if not cwd or not _literal(a) or _owner_file(a, cwd):
                continue
            try:
                verdict, rule, detail, fix = classify_write(gt, a, cwd, None)
            except Exception:
                continue  # fail open: the guard holds no rules of its own
            if verdict == "deny" and (rule, detail) not in seen:
                seen.add((rule, detail))
                denied.append(_hit(rule, "%s would change it: %s" % (exe if a in plain else "a redirect", detail), fix))
        if exe != "git":
            continue
        sub, args, c = _git_call(argv, cwd)
        if not sub or not c:
            continue
        opts = [a for a in args if a.startswith("-")]
        words = [a for a in args if not a.startswith("-")]
        if sub == "push" and ours(c) and (any(a in ("-f", "--force") or a.startswith("--force-with-lease") or
                                              a.startswith("--force-if-includes") for a in opts) or
                                          any(w.startswith("+") for w in words)):
            denied.append(_hit("force-push", "git push with force", "never force-push; make a new commit instead"))
        if ours(c) and ((sub == "branch" and "main" in words and
                         any(o in ("-D", "-M", "-f", "--force") for o in opts)) or
                        (sub == "update-ref" and "refs/heads/main" in words) or
                        sub in ("filter-branch", "filter-repo")):
            denied.append(_hit("history-rewrite", "git %s would rewrite or drop main" % sub,
                               "main only moves forward: make a new commit, or merge with ./gametime land <branch>"))
        if not live(c):
            continue
        fix_wt = "the main checkout is live (SlopPipe serves it): do code work in a worktree on work/<topic>"
        if sub == "rebase" and not any(o in ("--abort", "--continue", "--skip", "--quit") for o in opts):
            denied.append(_hit("live-checkout", "git rebase in the main checkout rewrites commits the owner's saves sit on",
                               "merge instead: ./gametime land <branch>"))
        elif sub == "pull" and any(o == "-r" or o.startswith("--rebase") for o in opts) and "--no-rebase" not in opts:
            denied.append(_hit("live-checkout", "git pull --rebase in the main checkout",
                               "git pull --no-rebase (a merge), or ./gametime land <branch> for a work branch"))
        elif sub == "switch" and "--help" not in opts:
            denied.append(_hit("live-checkout", "git switch in the main checkout", fix_wt))
        elif sub == "checkout":
            if "--" in args:
                paths = args[args.index("--") + 1:]
                if any(p in (".", ":/", "content", "content/") for p in paths):
                    denied.append(_hit("live-checkout", "git checkout -- %s would discard the owner's unsaved work" %
                                       " ".join(paths), "restore one named file you changed yourself"))
            elif any(o in ("-b", "-B", "--orphan", "--detach") for o in opts):
                denied.append(_hit("live-checkout", "git checkout to another branch in the main checkout", fix_wt))
            elif any(o == "--force" or re.match(r"^-[A-Za-z]*f", o) for o in opts):
                denied.append(_hit("live-checkout", "git checkout --force would discard the owner's unsaved work",
                                   "restore one named file you changed yourself"))
            else:
                if words == ["."]:
                    denied.append(_hit("live-checkout", "git checkout . would discard the owner's unsaved work",
                                       "restore one named file you changed yourself"))
                elif words and not os.path.lexists(os.path.join(c, words[0])):
                    denied.append(_hit("live-checkout", "git checkout %s switches the main checkout" % words[0], fix_wt))
        elif sub == "stash" and not (args and args[0] in ("list", "show")):
            denied.append(_hit("live-checkout", "git stash in the main checkout would take the owner's unsaved work",
                               "commit your own paths by name instead"))
        elif sub == "reset" and any(o in ("--hard", "--merge", "--keep") for o in opts):
            denied.append(_hit("live-checkout", "git reset %s in the main checkout" % " ".join(opts),
                               "restore one named file you changed yourself, or make a new commit"))
        elif sub == "clean" and any(re.match(r"^-[A-Za-z]*f", o) or o == "--force" for o in opts):
            denied.append(_hit("live-checkout", "git clean in the main checkout would delete unsaved content",
                               "delete your own files by name"))
        elif sub == "restore" and any(a in (".", ":/", "content", "content/") for a in args):
            denied.append(_hit("live-checkout", "git restore of the whole tree would discard the owner's unsaved work",
                               "restore one named file you changed yourself"))
        elif sub == "add" and (any(o in ("-A", "--all", "-u", "--update") for o in opts) or
                               any(a in (".", ":/", "content", "content/") for a in args)):
            denied.append(_hit("live-checkout", "git add of everything in the main checkout",
                               "stage explicit paths: content/ changes belong to the SlopPipe commit service"))
        elif sub == "commit" and any(o == "--all" or re.match(r"^-[A-Za-z]*a", o) for o in opts):
            denied.append(_hit("live-checkout", "git commit -a in the main checkout",
                               "stage explicit paths, then commit"))
        elif sub == "commit" and "--amend" in opts:
            denied.append(_hit("live-checkout", "git commit --amend in the main checkout can rewrite a pushed save",
                               "make a new commit instead"))
    out["ok"] = not denied
    return out


# ---- brief (session start) and plan state

def plan_state(gt):
    entries = []
    for s in gt.entry_slugs():
        e = gt.scan_entry(s)
        st = e["settings"] if isinstance(e["settings"], dict) else {}
        v = gt.plan_check(e)
        entries.append({
            "slug": s, "title": st.get("title") or s, "stage": "game" if gt.kit_game_for(s) else "concept",
            "mode": st.get("mode"), "locks": sorted(st.get("locks") or []), "protected": st.get("protected") is True,
            "baseline": e["baseline"] is not None,
            "proposals": len(e["proposals"]), "stale_proposals": sum(1 for p in e["proposals"] if p.get("stale")),
            "plan_ok": not v, "violations": [{"doc": x["doc"], "path": x["path"], "rule": x["rule"]} for x in v],
        })
    return entries


def inbox_new(gt):
    n = 0
    if os.path.isdir(gt.INBOX):
        for name in os.listdir(gt.INBOX):
            if name.endswith(".md"):
                text, err = gt.read_text(os.path.join(gt.INBOX, name))
                if text:
                    meta, _, ferr = gt.parse_fm(text)
                    if not ferr and meta.get("status") == "new":
                        n += 1
    return n


def games_without_plan(gt):
    if not os.path.isdir(gt.GAMES):
        return []
    have = set(gt.entry_slugs())
    return sorted(n for n in os.listdir(gt.GAMES)
                  if n not in have and os.path.isfile(os.path.join(gt.GAMES, n, "game.json")))


def brief(gt):
    info = root_info(gt)
    entries = plan_state(gt)
    data = {"tree": {"git": info["git"], "main_checkout": info["main_checkout"], "branch": info["branch"]},
            "games": entries, "inbox_new": inbox_new(gt), "games_without_plan": games_without_plan(gt)}
    lines = []
    data["tree"].update(live=info["live"], live_declared=info["live_declared"])
    if not info["git"]:
        lines.append("gametime: this copy is not a git checkout.")
    elif info["live"]:
        b = info["branch"] or "detached HEAD"
        lines.append("gametime main checkout on %s. It is LIVE: SlopPipe serves this tree and a commit service "
                     "commits content/ here. Never switch branches, stash, reset or clean here; code work goes in a "
                     "worktree on work/<topic> and comes back with ./gametime land <branch>." % b)
        if info["live_declared"] is None:
            lines.append("(Live is assumed, not declared. If this is an ordinary clone that nothing serves, such as "
                         "a cloud session, say so once: git config %s false)" % LIVE_KEY)
        if b != "main":
            lines.append("WARNING: the main checkout is not on main, so owner saves are not being committed.")
    elif info["main_checkout"]:
        lines.append("gametime clone on %s (%s is false): nothing serves this tree, so work on this branch directly; "
                     "no worktree is needed and --main is a no-op. Plan changes under content/ reach the owner only "
                     "when this branch is merged to main: commit them by explicit paths."
                     % (info["branch"] or "detached HEAD", LIVE_KEY))
    else:
        behind = _git(gt.ROOT, "rev-list", "--count", "HEAD..main", "--", "content")
        data["tree"]["content_commits_behind_main"] = int(behind) if behind and behind.isdigit() else None
        lines.append("gametime worktree on %s. content/ here is a copy%s: read and write plans in the main checkout "
                     "with ./gametime --main <command> (the owner only sees main)."
                     % (info["branch"] or "detached HEAD",
                        " (%s content commits behind main)" % behind if behind and behind != "0" else ""))
    starts = []
    for e in entries:
        req = gt.start_request(e["slug"]) if e["stage"] == "concept" else None
        if req:
            starts.append(dict(req, slug=e["slug"]))
    data["start_requests"] = starts

    def start_line(r):
        return "%s -> %s (requested %s): run the game-start procedure (./gametime new %s)%s" % (
            r["slug"], gt.start_label(r), r["requested"], r["slug"],
            "; it cannot run as asked: %s" % r["problem"] if r.get("problem") else "")
    if len(starts) == 1:
        lines.append("Start requests from the owner: %s" % start_line(starts[0]))
    elif starts:
        lines.append("Start requests from the owner (%d):" % len(starts))
        lines.extend("- %s" % start_line(r) for r in starts)
    if entries:
        lines.append("Plans (./gametime context <slug> before working on one):")
        for e in entries:
            bits = [e["stage"], "mode %s" % (e["mode"] or "INVALID")]
            if e["protected"]:
                bits.append("PROTECTED")
            if e["locks"]:
                bits.append("locked: %s" % ", ".join(e["locks"]))
            if e["proposals"]:
                bits.append("%d proposal%s waiting%s" % (e["proposals"], "" if e["proposals"] == 1 else "s",
                                                           " (%d stale)" % e["stale_proposals"] if e["stale_proposals"] else ""))
            if not e["baseline"]:
                bits.append("no owner review yet")
            if not e["plan_ok"]:
                bits.append("PLAN CHECK FAILS: %s" % ", ".join(sorted({x["doc"] or x["rule"] for x in e["violations"]})))
            lines.append("- %s: %s" % (e["slug"], "; ".join(bits)))
    else:
        lines.append("No plans yet (content/games is empty).")
    if data["games_without_plan"]:
        lines.append("Kit games with no plan entry: %s." % ", ".join(data["games_without_plan"]))
    if data["inbox_new"]:
        lines.append("Inbox: %d new idea%s." % (data["inbox_new"], "" if data["inbox_new"] == 1 else "s"))
    lines.append("Modes: open = edit plans; guided = ./gametime propose; strict or locked = read, notes only. "
                 "Which procedure fits a request: AGENTS.md, section \"Requests\". Where a game stands and what to "
                 "do next: ./gametime next <slug>.")
    data["text"] = "\n".join(lines)
    return data


# ---- agent-hook stop

def _changed_content(gt, info):
    """Repo-relative content/ paths this tree changed: dirty files, plus branch commits since main."""
    changed = set()
    raw = _git(gt.ROOT, "status", "--porcelain", "-z", "--untracked-files=all", "--", "content")
    if raw:
        items = raw.split("\0")
        i = 0
        while i < len(items):
            it = items[i]
            if len(it) > 3:
                changed.add(it[3:])
                if it[0] in "RC":  # the next field is the rename/copy source
                    i += 1
                    if i < len(items):
                        changed.add(items[i])
            i += 1
    if not (info["main_checkout"] and info["branch"] == "main"):
        base = _git(gt.ROOT, "merge-base", "HEAD", "main")
        names = _git(gt.ROOT, "diff", "--name-only", base, "HEAD", "--", "content") if base else None
        if names:
            changed.update(n for n in names.split("\n") if n)
    return changed


def _stop_fix(v, slug):
    if v["rule"] == "guided":
        return "put %s back (git restore --source=HEAD -- %s) and send the change with ./gametime propose %s %s" % (
            v["path"], v["path"], slug, v["doc"])
    if v["rule"] in ("strict", "locked"):
        return "put %s back (git restore --source=HEAD -- %s) and write a note instead (./gametime note %s ... --page %s)" % (
            v["path"], v["path"], slug, v["doc"])
    if v["rule"] == "baseline":
        return "the owner's baseline is missing: do not recreate it; the owner records a reviewed save in SlopPipe"
    if v["rule"] == "settings":
        return "put %s back: settings are the owner's" % v["path"]
    return "fix the format: ./gametime validate names the problem"


def stop_check(gt, everything=False):
    """Plan violations of the entries this tree changed (every entry with `everything`): `blocking`
    for the documents it changed itself, `info` for the rest. The hook runs it after every turn, so
    entries this tree did not touch are not scanned."""
    info = root_info(gt)
    out = {"ok": True, "blocking": [], "info": [], "checked": []}
    if not info["git"]:
        return out
    changed = _changed_content(gt, info)
    touched = {c.split("/")[2] for c in changed if c.startswith("content/games/") and c.count("/") >= 3}
    slugs = [s for s in gt.entry_slugs() if everything or s in touched]
    out["checked"] = slugs
    for r in gt.run_plan_check(slugs):
        for v in r["violations"]:
            path = v.get("path") or ""
            path = (gt.rel(path) if os.path.isabs(path) else path).replace(os.sep, "/")
            item = {"slug": r["slug"], "doc": v["doc"], "path": path, "rule": v["rule"], "detail": v["detail"]}
            mine = path in changed or any(c.startswith(path.rstrip("/") + "/") for c in changed if path)
            if mine:
                item["fix"] = _stop_fix(dict(v, path=path), r["slug"])
                out["blocking"].append(item)
            else:
                out["info"].append(item)
    out["ok"] = not out["blocking"]
    return out


# ---- changes (review what happened to the plans)

def _owner_commit(body, when):
    """The app's rule (docs/sloppipe/CONTENT.md section 11): the trailer in the last paragraph;
    the body marker alone only for commits older than the trailer."""
    last = [p for p in re.split(r"\n\s*\n", body.strip()) if p.strip()][-1:] or [""]
    if any(ln.strip() == OWNER_TRAILER for ln in last[0].split("\n")):
        return True
    if not body.lstrip().startswith(OWNER_MARKERS):
        return False
    try:
        at = datetime.datetime.fromisoformat(when.strip().replace("Z", "+00:00"))
    except ValueError:
        return False
    return at < OWNER_TRAILER_SINCE

def changes(gt, game, since, limit):
    info = root_info(gt)
    data = {"game": game, "commits": [], "games": [e for e in plan_state(gt) if not game or e["slug"] == game]}
    if not info["git"]:
        return data
    paths = ["content/games/%s" % game, "games/%s" % game] if game else ["content"]
    args = ["log", "--no-merges", "--name-only", "--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f"]
    args += ["%s..HEAD" % since] if since else ["-n", str(limit)]
    raw = _git(gt.ROOT, *(args + ["--"] + paths), timeout=30)
    for rec in (raw or "").split("\x1e")[1:]:
        f = rec.split("\x1f")
        if len(f) < 5:
            continue
        sha, when, subject, body, names = f[0], f[1], f[2], f[3], f[4]
        if _owner_commit(body, when):
            who = "owner"
        elif body.lstrip().startswith(OUTSIDE_MARKER):
            who = "outside SlopPipe"
        else:
            m = AGENT_RE.search(subject) or AGENT_RE.search(body)
            who = "agent:%s" % m.group(1) if m else "agent"
        files = [n for n in names.split("\n") if n.strip()]
        data["commits"].append({"sha": sha[:10], "date": when, "who": who, "subject": subject, "files": files})
    if since:
        data["commits"] = data["commits"][:limit]
    return data


def print_changes(data):
    for e in data["games"]:
        state = "plan check ok" if e["plan_ok"] else "PLAN CHECK FAILS (%s)" % ", ".join(
            sorted({x["doc"] or x["rule"] for x in e["violations"]}))
        wait = ", %d proposal%s waiting" % (e["proposals"], "" if e["proposals"] == 1 else "s") if e["proposals"] else ""
        print("%-22s %s, mode %s%s" % (e["slug"], state, e["mode"], wait))
    if not data["commits"]:
        print("(no commits in range)")
    for c in data["commits"]:
        print("%s  %s  %-16s %s" % (c["sha"], c["date"][:16].replace("T", " "), c["who"], c["subject"]))
        for n in c["files"][:6]:
            print("            %s" % n)
        if len(c["files"]) > 6:
            print("            ... and %d more" % (len(c["files"]) - 6))


# ---- command entry points (called from ./gametime)

def cmd_guard(gt, args):
    cwd = os.path.abspath(args.cwd) if args.cwd else os.getcwd()
    if args.bash is not None:
        cmd = args.bash
        if cmd == "-":
            cmd = sys.stdin.read()
        res = guard_bash(gt, cmd, cwd)
    elif args.write:
        res = guard_write(gt, args.write, cwd)
    else:
        raise gt.Fail(gt.USAGE, "guard needs --write PATH... or --bash COMMAND")

    def human():
        for d in res["denied"]:
            print("DENY  %s: %s\n      fix: %s" % (d["rule"], d["detail"], d["fix"]))
        for w in res.get("warnings", []):
            print("WARN  %s: %s\n      %s" % (w["rule"], w["detail"], w["fix"]))
        print("GUARD: %s" % ("ok" if res["ok"] else "denied"))
    gt.emit(args, res, human)
    return gt.OK if res["ok"] else gt.FAILED


def cmd_brief(gt, args):
    data = brief(gt)
    gt.emit(args, data, lambda: print(data["text"]))
    return gt.OK


def cmd_agent_hook(gt, args):
    res = stop_check(gt, everything=getattr(args, "all", False))

    def human():
        for b in res["blocking"]:
            print("BLOCK %s %s: %s\n      fix: %s" % (b["slug"], b["rule"], b["detail"], b["fix"]))
        for b in res["info"]:
            print("note  %s %s: %s (not changed in this tree: leave it, tell the owner)" % (b["slug"], b["rule"], b["detail"]))
        print("STOP CHECK: %s" % ("ok" if res["ok"] else "blocked"))
    gt.emit(args, res, human)
    return gt.OK if res["ok"] else gt.FAILED


def cmd_write(gt, args):
    """One verb for plan documents: edit in open mode, propose in guided mode, refuse when read-only."""
    e = gt.need_entry(args.game)
    if not gt.valid_doc_id(args.doc) or args.doc == "settings":
        raise gt.Fail(gt.USAGE, "bad document id %r (a page id, goals or moodboard)" % args.doc)
    mode = gt.guard_write(e, args.doc, "write")
    if not args.summary or not args.summary.strip() or "\n" in args.summary:
        raise gt.Fail(gt.USAGE, "--summary must be one non-empty line")
    if args.file == "-":
        import sys
        content = sys.stdin.read()
    else:
        content, err = gt.read_text(args.file)
        if err:
            raise gt.Fail(gt.USAGE, "%s: %s" % (args.file, err))
    author = gt.author_of(args)
    if mode == "guided":
        pid, path = gt.write_proposal(args.game, args.doc, content, args.summary, author, e)
        gt.emit(args, {"action": "proposed", "proposal": pid, "path": gt.rel(path), "target": args.doc},
                lambda: print("guided mode: proposal %s -> %s (the owner accepts it in SlopPipe)" % (pid, gt.rel(path))))
        return gt.OK
    path = gt.doc_file(args.game, args.doc)
    rep = gt.Report()
    gt.check_doc_content(rep, path, args.doc, content, args.game)
    if rep.errors:
        raise gt.Fail(gt.USAGE, "content is invalid: " + "; ".join(x["detail"] for x in rep.errors))
    gt.write_text(path, content)
    subject = "docs(content): %s (%s)" % (args.summary.strip(), author)
    gt.emit(args, {"action": "written", "doc": args.doc, "path": gt.rel(path), "commit_subject": subject},
            lambda: print("%s -> %s\ncommit subject: %s" % (args.doc, gt.rel(path), subject)))
    return gt.OK


def cmd_changes(gt, args):
    if args.game and not (gt.SLUG_RE.match(args.game) and
                          (os.path.isdir(gt.entry_dir(args.game)) or os.path.isdir(os.path.join(gt.GAMES, args.game)))):
        raise gt.Fail(gt.USAGE, "no plan entry or kit game called %s" % args.game)
    if args.since and not re.match(r"^[A-Za-z0-9._/~^@{}-]+$", args.since):
        raise gt.Fail(gt.USAGE, "--since wants a git revision")
    data = changes(gt, args.game, args.since, max(1, min(args.limit, 500)))
    gt.emit(args, data, lambda: print_changes(data))
    return gt.OK


# ---- land (merge a work branch, tested before the merge is committed)

BRANCH_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$")


def _run_git(gt, *args):
    """(exit code, combined output) of a git command in ROOT that may change the tree."""
    try:
        p = subprocess.run(["git", "-C", gt.ROOT] + list(args), capture_output=True, text=True, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 1, str(e)
    return p.returncode, (p.stdout + p.stderr).strip()


def cmd_land(gt, args):
    info = root_info(gt)
    if not info["git"]:
        raise gt.Fail(gt.USAGE, "land needs a git checkout")
    if not info["main_checkout"]:
        raise gt.Fail(gt.USAGE, "land runs in the main checkout: ./gametime --main land %s" % args.branch)
    if info["live"] and info["branch"] != "main":
        raise gt.Fail(gt.FAILED, "the live checkout is on %s, not main: nothing is landed here until it is back on main"
                      % (info["branch"] or "a detached HEAD"))
    if args.done and not args.record:
        raise gt.Fail(gt.USAGE, "--done goes with --record <milestone id>")
    branch = args.branch
    if not BRANCH_RE.match(branch) or _git(gt.ROOT, "rev-parse", "--verify", "--quiet", "refs/heads/%s" % branch) is None:
        raise gt.Fail(gt.USAGE, "no local branch %r" % branch)
    gd = info["common"]
    if any(os.path.exists(os.path.join(gd, n)) for n in ("MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD")):
        raise gt.Fail(gt.FAILED, "a merge, rebase or cherry-pick is in progress in this checkout: finish it first")
    base = _git(gt.ROOT, "merge-base", "HEAD", branch)
    if not base:
        raise gt.Fail(gt.FAILED, "%s shares no history with this checkout" % branch)
    names = [n for n in (_git(gt.ROOT, "diff", "--name-only", base, branch) or "").split("\n") if n]
    res = {"branch": branch, "into": info["branch"], "merged": False, "files": len(names), "games": [],
           "tests": [], "plan_check": [], "recorded": None}
    if not names:
        gt.emit(args, res, lambda: print("%s has nothing that is not already here" % branch))
        return gt.OK
    plans = [n for n in names if n.startswith("content/")]
    if plans:
        raise gt.Fail(gt.FAILED, "%s changes plan files (%s%s). Plans are written in the main checkout, where the owner "
                      "sees them (./gametime --main write | propose | note): take them off the branch "
                      "(git restore --source=%s -- content && git commit), then land it"
                      % (branch, ", ".join(plans[:3]), " and %d more" % (len(plans) - 3) if len(plans) > 3 else "", base[:10]))
    protected = protected_games(gt)
    hit = sorted({n.split("/")[1] for n in names if n.startswith("games/") and n.count("/") >= 2} & set(protected))
    if hit:
        raise gt.Fail(gt.FAILED, "%s changes the protected game %s: it is not landed" % (branch, ", ".join(hit)))
    if _run_git(gt, "diff", "--cached", "--quiet")[0] != 0:
        raise gt.Fail(gt.FAILED, "this checkout has staged changes: commit them (by explicit paths) or unstage them, "
                                 "then land the branch")
    rc, out = _run_git(gt, "merge", "--no-ff", "--no-commit", branch)
    if rc != 0:
        _run_git(gt, "merge", "--abort")
        raise gt.Fail(gt.FAILED, "%s does not merge cleanly here (a conflict, or a local file in the way), so nothing was "
                      "changed. Merge this checkout's branch into %s in its worktree, fix it there, and land it again.\n%s" % (branch, branch, out[-600:]))

    def abort(why):
        _run_git(gt, "merge", "--abort")
        raise gt.Fail(gt.FAILED, "%s; the merge was undone and nothing was changed" % why)

    slugs = sorted({n.split("/")[1] for n in names if n.startswith("games/") and n.count("/") >= 2})
    slugs = [s for s in slugs if os.path.isfile(os.path.join(gt.GAMES, s, "game.json"))]
    res["games"] = slugs
    if args.record and len(slugs) != 1:
        abort("--record needs a branch that changes exactly one game (this one changes %s)" % (", ".join(slugs) or "none"))
    result_path = None
    try:
        if args.record:
            gt.record_precheck(dict(gt.resolve_game(slugs[0]), slug=slugs[0]), args.record)
        for s in ([] if args.no_test else slugs):
            game = gt.resolve_game(s)
            kit = gt.get_kit(game["kit"], "test")
            outdir = os.path.join(gt.ROOT, ".cache", "scratch", "results", "%s-%s" % (s, gt.now_utc().strftime("%Y%m%d-%H%M%S-%f")))
            rc = gt.run_kit(kit, ["test", game["abspath"], "--target", game["target"], "--out", outdir])
            result_path = gt.rel(os.path.join(outdir, "result.json"))
            res["tests"].append({"game": s, "ok": rc == gt.OK, "result": result_path})
            if rc == gt.MISSING:
                abort("the %s kit's tools are not installed (./gametime setup --kit %s), so %s was not tested"
                      % (game["kit"], game["kit"], s))
            if rc != gt.OK:
                abort("./gametime test %s fails with %s merged (result: %s)" % (s, branch, result_path))
    except gt.Fail as e:
        if os.path.exists(os.path.join(gd, "MERGE_HEAD")):
            abort(str(e))
        raise
    rc, out = _run_git(gt, "commit", "--no-edit", "-q")
    if rc != 0:
        abort("the merge commit failed (%s)" % out[-300:])
    res["merged"] = True
    res["commit"] = (_git(gt.ROOT, "rev-parse", "HEAD") or "")[:10]
    entries = [s for s in slugs if os.path.isdir(gt.entry_dir(s))]
    res["plan_check"] = [{"slug": r["slug"], "ok": r["ok"]} for r in gt.run_plan_check(entries)]
    tested = "not tested (--no-test)" if args.no_test else (
        ", ".join("%s passed" % t["game"] for t in res["tests"]) or "no kit game touched")
    print("landed %s into %s as %s: %d file%s; %s" % (branch, info["branch"] or "HEAD", res["commit"], len(names),
                                                      "" if len(names) == 1 else "s", tested),
          file=sys.stderr if getattr(args, "json", False) else None)
    bad = [r["slug"] for r in res["plan_check"] if not r["ok"]]
    if bad:
        print("gametime: plan check fails for %s (./gametime plancheck)" % ", ".join(bad), file=sys.stderr)
    if args.record:
        if args.no_test or not result_path:
            raise gt.Fail(gt.USAGE, "merged, but nothing was recorded: --record needs the test (drop --no-test)")
        res["recorded"] = {"milestone": args.record, "result": result_path, "done": bool(args.done)}
        rc = gt.record_evidence(slugs[0], args.record, result_path, args.done, getattr(args, "author", None))
        if rc != gt.OK:
            return rc
    if getattr(args, "json", False):
        print(json.dumps(res, indent=2))
    return gt.OK


# ---- next (where a game stands, and which skill takes the next step)

CORE_PAGES = ("pitch", "pillars", "mechanics")


def next_step(gt, slug):
    """{slug, stage, mode, next: {skill, what, command}, waiting_on_owner: [...]}. `skill` is None when
    only the owner can take the next step."""
    pack = gt.context_pack(slug)
    mode, stage = pack.get("mode"), pack["stage"]
    out = {"slug": slug, "stage": stage, "mode": mode, "next": None, "waiting_on_owner": []}
    wait = out["waiting_on_owner"]

    def step(skill, what, command=None):
        out["next"] = {"skill": skill, "what": what, "command": command}
        return out

    if pack["entry"] is None:
        return step("game-plan", "the kit game has no plan entry yet: create the concept and write its pitch",
                    "./gametime --main concept %s" % slug)
    if pack["proposals"]:
        n = len(pack["proposals"])
        wait.append("%d proposal%s to accept or reject (SlopPipe, Proposals)" % (n, "" if n == 1 else "s"))
    ms = [m for m in pack["milestones"] if m["status"] != "dropped"]
    for m in ms:
        if m["status"] == "done" and m["evidence"]["state"] == "passing" and m["gate"] and not m["accepted"]:
            wait.append("milestone %s to accept (SlopPipe, Goals; gate %s)" % (m["id"], m["gate"]))
    violations = pack["plan_check"]["violations"]
    if any(v["rule"] == "baseline" for v in violations):
        wait.append("a first reviewed save (SlopPipe, game Settings): until then the plan check fails")
        return step(None, "a %s game without an owner baseline: only the owner can clear this" % mode)
    if violations:
        return step("game-plan", "the plan check fails (%s): put your own change back and send it as a proposal or a note; "
                    "leave other people's changes and tell the owner" % ", ".join(sorted({v["doc"] or v["rule"] for v in violations})),
                    "./gametime --main plancheck %s" % slug)
    if stage == "concept":
        if pack.get("start"):
            return step("game-start", "the owner asked to start building (%s)" % gt.start_label(pack["start"]),
                        "./gametime new %s" % slug)
        have = {p["template"] for p in pack["pages"]} | {p["id"] for p in pack["pages"]}
        missing = [p for p in CORE_PAGES if p not in have]
        if missing or not ms:
            what = ("write the %s page%s" % (", ".join(missing), "" if len(missing) == 1 else "s") if missing
                    else "add three to six milestones that each end in something playable")
            if mode == "strict":
                wait.append("the plan itself (strict mode: the owner writes the pages and milestones)")
                return step(None, "strict mode and the plan is not complete (%s): wait for the owner; notes are allowed" % what)
            return step("game-plan", what + (" (guided: as proposals)" if mode == "guided" else ""),
                        "./gametime --main context %s" % slug)
        return step("game-start", "the plan is ready: choose the kit, target and recipe and create the project",
                    "./gametime kits")
    for m in ms:
        if m["status"] == "done" and m["evidence"]["state"] != "passing":
            return step("game-build", "milestone %s is done but its evidence is %s (%s): test again and record it"
                        % (m["id"], m["evidence"]["state"], m["evidence"]["detail"]),
                        "./gametime --main test %s --record %s" % (slug, m["id"]))
    todo = [m for m in ms if m["status"] == "active"] or [m for m in ms if m["status"] == "planned"]
    if todo:
        m = todo[0]
        return step("game-build", "build milestone %s: %s" % (m["id"], m["title"]), "./gametime --main context %s" % slug)
    if pack["feedback"]["open"]:
        n = pack["feedback"]["open"]
        return step("game-build", "%d open playtest feedback entr%s: fix what blocks the pitch and resolve them"
                    % (n, "y" if n == 1 else "ies"), "./gametime --main feedback %s list" % slug)
    if not ms:
        return step("game-plan", "the game has no milestones: add the next ones", "./gametime --main context %s" % slug)
    if pack["gates"]["release_blocked"]:
        return step(None, "every milestone is done, and the release waits on gates the owner has to accept (%s)"
                    % ", ".join(pack["gates"]["not_passed"]))
    return step("game-release", "every milestone is done: release it, or plan the next milestones (game-plan)",
                "./gametime release %s" % slug)


def cmd_next(gt, args):
    data = next_step(gt, args.game)

    def human():
        n = data["next"]
        print("%s (%s, mode %s)" % (data["slug"], data["stage"], data["mode"] or "none"))
        print("next: %s%s" % ("%s: " % n["skill"] if n["skill"] else "WAITING ON THE OWNER: ", n["what"]))
        if n["command"]:
            print("  %s" % n["command"])
        for w in data["waiting_on_owner"]:
            print("waiting on the owner: %s" % w)
    gt.emit(args, data, human)
    return gt.OK
