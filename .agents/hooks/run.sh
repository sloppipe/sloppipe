#!/bin/sh
# Bootstrap for the project hooks of Claude Code (.claude/settings.json) and Codex
# (.codex/hooks.json). No policy here: dispatch.py asks ./gametime (guard, brief, agent-hook).
# Fails open: without python3 it prints an empty decision and the tool call goes ahead.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd) || { printf '{}\n'; exit 0; }
command -v python3 >/dev/null 2>&1 || { printf '{}\n'; exit 0; }
exec python3 -I "$dir/dispatch.py" "$@"
