"""What `share` would upload. Nothing here uses the network."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Optional

from . import aggregate, sources

SCHEMA_VERSION = 1
# (name online, stat, field). Only what is listed here can leave the Mac.
NUMBERS = (
    ("workspaces", "workspaces", "count"), ("tabs", "workspaces", "tabs"), ("panes", "workspaces", "panes"),
    ("peak_workspaces", "peak_open", "count"), ("switches", "switches", "count"),
    ("focus_seconds", "focus", "seconds"), ("focus_days", "focus", "days"),
    ("longest_block_seconds", "longest_block", "seconds"),
    ("prompts", "prompts", "count"), ("prompt_days", "prompts", "active_days"), ("streak_days", "streak", "days"),
    ("requests", "requests", "count"), ("answered", "requests", "answered"),
    ("median_answer_seconds", "requests", "median_seconds"),
    ("approved", "requests", "approved"), ("denied", "requests", "denied"),
    ("waited_seconds", "waited", "seconds"), ("neglected_seconds", "neglected", "seconds"),
    ("agent_seconds", "agent_time", "seconds"), ("agent_runs", "agent_time", "runs"),
    ("agents_at_once", "agents_at_once", "count"), ("longest_run_seconds", "longest_run", "seconds"),
    ("unattended_seconds", "unattended", "seconds"),
    ("tool_calls", "tools", "count"), ("subagents", "tools", "subagents"),
    ("projects", "projects", "total"), ("sessions", "agents", "sessions"),
    ("output_tokens", "tokens", "output"), ("cache_read_tokens", "tokens", "cache_read"))
BOARD = [row for row in NUMBERS if row[0] in ("focus_seconds", "prompts", "peak_workspaces", "agents_at_once")]
# Which stats say what days each group of numbers covers.
RANGES = {"events": ("workspaces", "peak_open", "switches", "focus", "agent_time", "tools", "neglected"),
          "prompts": ("prompts", "requests"), "tokens": ("tokens",)}


def _numbers(stats: dict, rows) -> dict:
    return {name: stats[stat][field] for name, stat, field in rows if field in stats.get(stat, {})}


def _range(stats: dict, names) -> Optional[dict]:
    days = [stats[name][k] for name in names if "from" in stats.get(name, {}) for k in ("from", "to")]
    return {"from": min(days), "to": max(days)} if days else None


def _period(key: str, stats: dict) -> Optional[dict]:
    covered = _range(stats, [stat for _, stat, _ in BOARD])
    return covered and {"key": key, **covered, **_numbers(stats, BOARD)}


def payload(now: float, heatmap: bool = False) -> dict:
    """The upload described in docs/ARCHITECTURE.md section 5, or {} if there is nothing to share."""
    today = datetime.fromtimestamp(now).date()
    this_week = today - timedelta(days=today.weekday())
    mondays = [this_week, this_week - timedelta(days=7)]
    # build() looks a day past each edge.
    since = aggregate.bounds(mondays[1].year, mondays[1].month, mondays[1].day)[0] - 86400
    first, recent = [], []

    def pairs():
        """Every event, noting on the way what the weeks need: the recent ones, and the first for when the log starts."""
        for pair in sources.read_events(sources.own_logs("events") + sources.cmux_logs(), sources.Warnings()):
            if pair[0] >= since:
                recent.append(pair)
            elif not first or pair[0] < first[0][0]:
                first[:] = [pair]
            yield pair

    year = aggregate.default_year(now)
    stats = aggregate.build(year, now=now, pairs=pairs())["stats"]
    if not stats:
        return {}
    stats["tokens"] = stats.get("agents", {}).get("tokens", {})
    ranges = {group: _range(stats, names) for group, names in RANGES.items()}
    deck = {
        "range": _range(stats, stats),
        "ranges": {group: covered for group, covered in ranges.items() if covered},
        "personality": stats["personality"]["key"],
        "agents": list(dict.fromkeys(a["agent"] if a["agent"] in sources.AGENTS else "other"
                                     for a in stats.get("agents", {}).get("list", []))),
        "stats": _numbers(stats, NUMBERS)}
    if heatmap and "heatmap" in stats:
        deck["heatmap"] = stats["heatmap"]["cells"]
    periods = [_period("week:%d-W%02d" % tuple(monday.isocalendar())[:2],
                       aggregate.build(monday.year, monday.month, now=now, day=monday.day, pairs=first + recent)["stats"])
               for monday in mondays]
    periods.append(_period("year:%d" % year, stats))
    return {"schema_version": SCHEMA_VERSION, "deck": deck, "periods": [p for p in periods if p]}
