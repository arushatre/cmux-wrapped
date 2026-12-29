"""A made-up stats.json for --demo and the landing page. Never mixed with real data."""

from __future__ import annotations

import random
from datetime import date, timedelta

from . import __version__
from .aggregate import PERSONALITIES, SCHEMA_VERSION


def stats() -> dict:
    rng = random.Random(7)
    start, end = date(2026, 9, 1), date(2026, 11, 29)
    span = {"from": start.isoformat(), "to": end.isoformat()}
    prompts, focus = {}, {}
    for i in range((end - start).days + 1):
        day = start + timedelta(days=i)
        level = rng.uniform(0.5, 1.2) if day.weekday() < 5 else rng.choice([0, 0, 0.4])
        if level:
            prompts[day.isoformat()] = round(26 * level)
            focus[day.isoformat()] = round(9000 * level)
    prompts["2026-10-14"], focus["2026-10-14"] = 94, 21240
    shape = [0, 0, 0, 0, 0, 0, 0, 1, 3, 8, 9, 7, 3, 5, 9, 10, 8, 5, 2, 2, 5, 7, 4, 1]
    total = sum(focus.values())
    raw = [[h * rng.uniform(0.5, 1.2) * (1 if d < 5 else 0.12) for h in shape] for d in range(7)]
    raw[2][15] = 15
    scale = total / sum(map(sum, raw))
    count = sum(prompts.values())
    key, name, rule, _ = next(p for p in PERSONALITIES if p[0] == "air-traffic")
    agents = {day: round(seconds * 1.6) for day, seconds in focus.items()}
    return {
        "schema_version": SCHEMA_VERSION, "tool_version": __version__, "generated_at": "2026-11-29T18:00:00.000Z",
        "sample": True, "names_hidden": False, "requested": {"year": 2026, "month": None},
        "range": {**span, "days": (end - start).days + 1}, "gaps": [],
        "stats": {
            "workspaces": {"count": 64, "created": 58, "tabs": 406, "panes": 133, **span},
            "peak_open": {"count": 12, "at": "2026-10-14T15:20:00", **span},
            "switches": {"count": 1840, **span},
            "focus": {"seconds": total, "days": len(focus), "by_day": focus, **span},
            "longest_block": {"seconds": 6840, "start": "2026-10-14T13:05:00", "end": "2026-10-14T15:07:00",
                              "blocks": 412, **span},
            "heatmap": {"unit": "focus_seconds", "cells": [[round(c * scale) for c in row] for row in raw], **span},
            "prompts": {"count": count, "active_days": len(prompts), "by_day": prompts,
                        "longest_characters": 4180, **span},
            "busiest_day": {"day": "2026-10-14", "prompts": 94, "focus_seconds": 21240, **span},
            "streak": {"days": 12, "start": "2026-09-14", "end": "2026-09-25", **span},
            "agent_time": {"seconds": sum(agents.values()), "runs": 1622, "by_day": agents, **span},
            "agents_at_once": {"count": 3, "at": "2026-10-14T15:20:00", **span},
            "longest_run": {"seconds": 8040, "start": "2026-10-14T10:12:00", "end": "2026-10-14T12:26:00",
                            "agent": "codex", **span},
            "unattended": {"seconds": round(sum(agents.values()) * .41), "of": sum(agents.values()), **span},
            "tools": {"count": 24310, "subagents": 512, **span, "list": [
                {"name": n, "count": c} for n, c in
                (("Bash", 11480), ("Read", 6920), ("Edit", 3105), ("Custom tools", 1290), ("WebSearch", 745))]},
            "requests": {"count": 236, "answered": 181, "median_seconds": 7.4,
                         "kinds": {"permission": 171, "question": 44, "plan": 21}, "approved": 139, "denied": 8, **span},
            "waited": {"seconds": 18720, "requests": 229, "unknown": 7, "longest_seconds": 2460, **span},
            "neglected": {"seconds": 792000, "start": "2026-10-16T11:30:00", "end": "2026-10-25T15:30:00",
                          "closed": False, "name": "todo-app", **span},
            "projects": {"unit": "prompts", "total": 9, **span, "list": [
                {"name": n, "count": round(count * s)} for n, s in
                (("moon-base", .34), ("toaster-firmware", .22), ("my-blog-v9", .17), ("dotfiles", .11), ("todo-app", .06))]},
            "agents": {"sessions": 318, **span, "list": [
                {"agent": "claude", "sessions": 201, "prompts": 0}, {"agent": "codex", "sessions": 74, "prompts": 0},
                {"agent": "opencode", "sessions": 43, "prompts": 0}],
                "tokens": {"output": 9400000, "input": 212000, "cache_read": 1310000000, "cache_write": 61000000,
                           "models": [
                               {"model": "Sample Large", "output": 6100000}, {"model": "Sample Medium", "output": 2700000},
                               {"model": "Sample Small", "output": 600000}], **span}},
            "personality": {"key": key, "name": name, "rule": rule},
        },
        "sources": {"collector": True, "event_log": True, "workstream": True},
        "warnings": {"malformed_lines": 0, "unreadable_files": []},
    }
