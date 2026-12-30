"""Top commands from zsh history. Keeps the command name and nothing after it."""

from __future__ import annotations

import os
import re
from collections import Counter
from pathlib import Path
from typing import Optional

from .sources import local_day

_ENTRY = re.compile(r": (\d{1,19}):\d+;(.*)", re.S)
# VAR=value, where value may hold quoted spaces
_ASSIGN = re.compile(r"""\s*\w+\+?=(?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\()`])*(?:\s+|$)""", re.S)
_ANY_ASSIGN = re.compile(r"\s*\w+(?:\[[^\]]*\])?\+?=")
_WORD = re.compile(r"\s*([^\s;|&<>()]+)")
# Long or odd "names" are more likely a pasted secret or a path than a command.
_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.+-]{0,23}")


def history_file() -> Path:
    if os.environ.get("HISTFILE"):
        return Path(os.environ["HISTFILE"]).expanduser()
    return Path(os.environ.get("ZDOTDIR") or Path.home()) / ".zsh_history"


def command_name(line: str) -> Optional[str]:
    match = _ASSIGN.match(line)
    while match:
        line = line[match.end():]
        match = _ASSIGN.match(line)
    if _ANY_ASSIGN.match(line):
        return None  # an array or $(...) value: its words aren't commands, so don't guess
    word = _WORD.match(line)
    name = word.group(1).rsplit("/", 1)[-1] if word else ""
    return name if _NAME.fullmatch(name) else None


def top_commands(start: float, end: float) -> Optional[dict]:
    try:
        raw = history_file().read_bytes().decode("utf-8", "replace")
    except OSError:
        return None
    dated, undated, times = Counter(), Counter(), []
    # A backslash before a newline continues the same entry.
    for entry in re.split(r"(?<!\\)\n", raw):
        match = _ENTRY.fullmatch(entry)
        name = command_name(match.group(2) if match else entry)
        if not name:
            continue
        if not match:
            undated[name] += 1
        elif start <= int(match.group(1)) < end:
            dated[name] += 1
            times.append(int(match.group(1)))
    counts = dated or undated
    top = [{"name": n, "count": c} for n, c in counts.most_common(5) if c > 1]
    if not top:
        return None
    out = {"scope": "all terminals", "dated": bool(dated), "list": top}
    if dated:
        out.update({"from": local_day(min(times)), "to": local_day(max(times))})
    return out
