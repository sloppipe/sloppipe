#!/usr/bin/env python3
"""Hook adapter: client payload in, ./gametime decision out. Usage: dispatch.py PHASE PROVIDER

Phases: session (SessionStart), guard (before a file edit), bash (before a shell command),
stop (end of turn), content-only (design-writer agent: writes stay in content/ and scratch).
Providers: claude, codex. The rules live in ./gametime (lib/gametime_agent.py); this file only
finds the right checkout, calls the CLI there and translates the answer.

Every failure path exits 0 and never blocks work. A failure is not silent, though: when the CLI
cannot answer (it is missing, times out, crashes or prints no JSON) the hook appends a line to
.cache/hooks.log in that checkout and, for Claude Code, returns a `systemMessage` saying the guard
did not run. The checkout that is asked is the one that owns the edited path (or the working
directory), and only when it belongs to this repository: scratch clones and other projects are
left alone.
"""
import json
import os
import re
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
PATCH_FILE_RE = re.compile(r"^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$", re.M)
TIMEOUT = 8
STOP_TIMEOUT = 15  # the stop check reads plans; the hook itself is given 20 seconds
FAILURES = []  # (root, what failed) of this run: reported once, at the end


def git(cwd, *args):
    try:
        p = subprocess.run(["git", "-C", cwd] + list(args), capture_output=True, text=True, timeout=TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return p.stdout.strip() if p.returncode == 0 else None


def common_dir(cwd):
    c = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir")
    return os.path.realpath(c) if c else None


def existing_dir(path):
    d = path if os.path.isdir(path) else os.path.dirname(path)
    while d and not os.path.isdir(d):
        nd = os.path.dirname(d)
        if nd == d:
            return None
        d = nd
    return d or None


def policy_root(path):
    """Checkout root that owns `path`, when it is a checkout of this repository with the CLI."""
    d = existing_dir(os.path.abspath(path))
    if not d:
        return None
    top = git(d, "rev-parse", "--show-toplevel")
    if not top or not os.path.isfile(os.path.join(top, "gametime")):
        return None
    ours = common_dir(HERE)
    return top if ours and common_dir(top) == ours else None


def cli(root, args, stdin=None, timeout=TIMEOUT):
    """(exit code, parsed JSON) of ./gametime in `root`; (None, None) when it cannot answer."""
    what = "./gametime %s" % " ".join(args[:2])
    try:
        p = subprocess.run([sys.executable, "-I", os.path.join(root, "gametime")] + args + ["--json"],
                           input=stdin, capture_output=True, text=True, timeout=timeout, cwd=root)
    except subprocess.TimeoutExpired:
        FAILURES.append((root, "%s did not answer in %d seconds" % (what, timeout)))
        return None, None
    except OSError as e:
        FAILURES.append((root, "%s could not start (%s)" % (what, e.__class__.__name__)))
        return None, None
    try:
        data = json.loads(p.stdout)
    except ValueError:
        tail = (p.stderr or p.stdout or "").strip().splitlines()[-1:] or ["no output"]
        FAILURES.append((root, "%s exited %d without JSON: %s" % (what, p.returncode, tail[0][:200])))
        return None, None
    if not isinstance(data, dict) or p.returncode not in (0, 1):
        FAILURES.append((root, "%s exited %d" % (what, p.returncode)))
        return None, None
    return p.returncode, data


def log_failures(phase):
    """Append this run's failures to <root>/.cache/hooks.log; never raises."""
    for root, what in FAILURES:
        try:
            d = os.path.join(root, ".cache")
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, "hooks.log"), "a", encoding="utf-8") as f:
                f.write("%s %s: %s\n" % (time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), phase, what))
        except OSError:
            pass


def failure_message(phase):
    return ("gametime hook '%s' could not check this step, so its guard did NOT run: %s. "
            "Run ./gametime brief to see the error; the log is .cache/hooks.log." % (phase, "; ".join(w for _, w in FAILURES[:3])))


def deny(reason):
    return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny",
                                   "permissionDecisionReason": reason}}


def reasons(items):
    return " | ".join("%s (%s). Do this instead: %s" % (d["detail"], d["rule"], d["fix"]) for d in items[:4])


def edit_paths(payload):
    ti = payload.get("tool_input")
    if isinstance(ti, str):
        return PATCH_FILE_RE.findall(ti)
    if not isinstance(ti, dict):
        return []
    out = [ti[k] for k in ("file_path", "notebook_path", "path") if isinstance(ti.get(k), str)]
    for k in ("patch", "input", "command", "content"):
        if isinstance(ti.get(k), str) and "*** " in ti[k]:
            out += PATCH_FILE_RE.findall(ti[k])
    return out


def by_root(paths, cwd):
    groups = {}
    for p in paths:
        ap = os.path.normpath(os.path.join(cwd, os.path.expanduser(p)))
        root = policy_root(ap)
        if root:
            groups.setdefault(root, []).append(ap)
    return groups


def phase_session(payload, cwd):
    root = policy_root(cwd) or HERE
    rc, data = cli(root, ["brief"])
    text = (data or {}).get("text")
    if not text:
        return {}
    return {"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": text[:3000]}}


def phase_guard(payload, cwd):
    denied, warnings = [], []
    for root, paths in by_root(edit_paths(payload), cwd).items():
        rc, data = cli(root, ["guard", "--cwd", root, "--write"] + paths)
        if data:
            warnings += data.get("warnings", [])
        if rc == 1 and data:
            denied += data.get("denied", [])
    if denied:
        return deny(reasons(denied))
    if warnings:  # allowed, with something the agent has to do afterwards
        text = "gametime: " + " | ".join("%s (%s). %s" % (w["detail"], w["rule"], w["fix"]) for w in warnings[:4])
        return {"hookSpecificOutput": {"hookEventName": "PreToolUse", "additionalContext": text}, "systemMessage": text}
    return {}


def phase_bash(payload, cwd):
    ti = payload.get("tool_input")
    cmd = ti.get("command") if isinstance(ti, dict) else None
    if isinstance(cmd, list):
        cmd = " ".join(str(c) for c in cmd)
    root = policy_root(cwd)
    if not root or not isinstance(cmd, str) or not cmd.strip():
        return {}
    rc, data = cli(root, ["guard", "--cwd", cwd, "--bash", "-"], stdin=cmd)
    return deny(reasons(data["denied"])) if rc == 1 and data and data.get("denied") else {}


def phase_stop(payload, cwd):
    root = policy_root(cwd)
    if not root:
        return {}
    rc, data = cli(root, ["agent-hook", "stop"], timeout=STOP_TIMEOUT)
    if rc != 1 or not data or not data.get("blocking"):
        return {}
    msg = "Plan check: " + " | ".join("%s (%s). Fix: %s" % (b["detail"], b["rule"], b["fix"]) for b in data["blocking"][:4])
    if payload.get("stop_hook_active"):
        return {"systemMessage": msg + " (still failing; not blocking again)"}
    return {"decision": "block", "reason": msg}


def phase_content_only(payload, cwd):
    bad = []
    for p in edit_paths(payload):
        ap = os.path.normpath(os.path.join(cwd, os.path.expanduser(p)))
        root = policy_root(ap)
        if not root:
            continue
        r = os.path.relpath(os.path.realpath(ap), os.path.realpath(root)).replace(os.sep, "/")
        if not (r.startswith("content/") or r.startswith(".cache/scratch/")):
            bad.append(r)
    if not bad:
        return {}
    return deny("design-writer writes only under content/ and .cache/scratch/ (tried: %s). Report what should change "
                "elsewhere instead of editing it." % ", ".join(bad[:4]))


PHASES = {"session": phase_session, "guard": phase_guard, "bash": phase_bash, "stop": phase_stop,
          "content-only": phase_content_only}


def main():
    try:
        phase = sys.argv[1] if len(sys.argv) > 1 else ""
        try:
            payload = json.load(sys.stdin)
        except ValueError:
            payload = {}
        if not isinstance(payload, dict) or phase not in PHASES:
            payload, out = {}, {}
        else:
            cwd = payload.get("cwd") if isinstance(payload.get("cwd"), str) and os.path.isdir(payload.get("cwd")) else os.getcwd()
            out = PHASES[phase](payload, cwd)
    except Exception as e:  # fail open, always
        out = {}
        FAILURES.append((HERE, "the hook adapter raised %s" % e.__class__.__name__))
    if FAILURES:
        try:
            log_failures(phase)
            provider = sys.argv[2] if len(sys.argv) > 2 else ""
            # Fail open, but say so. Only Claude Code documents systemMessage; a denial that was
            # already decided stays as it is.
            if provider == "claude" and isinstance(out, dict) and "systemMessage" not in out:
                out = dict(out, systemMessage=failure_message(phase))
        except Exception:
            pass
    sys.stdout.write(json.dumps(out) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
