"""Turn the logs into stats.json. The schema is documented in docs/stats-schema.md."""

from __future__ import annotations

import bisect
import time
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from pathlib import Path
from statistics import median
from typing import Optional

from . import __version__, paths, sources
from .sources import iso, local_day

SCHEMA_VERSION = 1
QUIET = 15 * 60      # without collector data, this long with no human event ends focus
AHEAD = 3600         # how far ahead a time can be and still count; the site takes no date past tomorrow, in UTC
BRIDGE = 2 * 60      # a look at another app shorter than this doesn't end a focus block

# Signs that a person is there. A script that opens, closes or switches tabs, panes or workspaces logs the same surface.*,
# pane.focused and workspace.selected. Three kinds are missing on purpose, because they come while you're out: agent hooks,
# workspace.reordered (a notification moves its workspace up) and window.focused (a command asked for the window).
HUMAN = {"window.keyed", "window.unkeyed", "workspace.selected", "workspace.prompt.submitted",
         "surface.selected", "surface.focused", "pane.focused", "feed.item.resolved"}
RUN_QUIET = 10 * 60  # an agent silent for longer than this has stopped, or is waiting for someone
# Tool names that ship with an agent. Any other name can describe private work, so it is only counted.
TOOLS = {"Bash", "BashOutput", "Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Glob", "Grep", "LS", "Agent", "Task",
         "Skill", "WebSearch", "WebFetch", "TodoWrite", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "TaskOutput",
         "TaskStop", "KillShell", "ToolSearch", "SendMessage", "AskUserQuestion", "EnterPlanMode", "ExitPlanMode",
         "Monitor", "Workflow", "shell", "apply_patch", "update_plan", "view_image", "web_search", "bash", "read",
         "write", "edit", "glob", "grep", "list", "patch", "webfetch", "todowrite", "todoread", "task"}
ASKS = {"PermissionRequest": "permission", "ExitPlanMode": "plan", "AskUserQuestion": "question"}
APPROVALS = {"once", "always", "all", "bypass", "ultraplan", "bypassPermissions", "autoAccept", "manual"}
# The hooks cmux itself takes as proof that a request was dealt with. A Notification only says it is still waiting.
MOVED_ON = {"PreToolUse", "PostToolUse", "PostToolUseFailure", "UserPromptSubmit", "Stop", "SessionEnd"}


# Interval helpers. An interval list is sorted and non-overlapping.

def _merge(spans, gap=0.0):
    out: list = []
    for a, b in sorted(spans):
        if out and a - out[-1][1] <= gap:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [(a, b) for a, b in out if b > a]


def _intersect(xs, ys):
    out, i, j = [], 0, 0
    while i < len(xs) and j < len(ys):
        a, b = max(xs[i][0], ys[j][0]), min(xs[i][1], ys[j][1])
        if a < b:
            out.append((a, b))
        if xs[i][1] < ys[j][1]:
            i += 1
        else:
            j += 1
    return out


def _subtract(xs, ys):
    edges = [float("-inf")] + [e for span in ys for e in span] + [float("inf")]
    return _intersect(xs, list(zip(edges[::2], edges[1::2])))


def _seconds_outside(runs, front):
    """Time in `runs`, which may overlap, that isn't in `front`. Each run is held against only the spans it touches,
    because a long history has thousands of both."""
    starts, ends = [a for a, _ in front], [b for _, b in front]
    return sum(y - x for a, b in runs for x, y in _subtract(
        [(a, b)], front[bisect.bisect_right(ends, a):bisect.bisect_left(starts, b)]))


# Focus

def _key_spans(events):
    """When a cmux window was the key window. A restart ends a span at that boot's last event."""
    last_of_boot: dict = {}
    for t, e in events:
        last_of_boot[e.get("boot_id")] = t
    spans, current = [], None  # current = (window, start, boot)
    for t, e in events:
        name, boot = e["name"], e.get("boot_id")
        if current and current[2] != boot:
            spans.append((current[1], min(last_of_boot[current[2]], t)))
            current = None
        if name == "window.keyed":
            current = (e.get("window_id"), current[1] if current else t, boot)
        elif name in ("window.unkeyed", "window.closed") and current and current[0] == e.get("window_id"):
            spans.append((current[1], t))
            current = None
    if current:
        spans.append((current[1], last_of_boot[current[2]]))
    return _merge(spans)


def _clocks(snapshots):
    """The poller's rows, cut wherever one is dated before the row above it: there the clock was set back."""
    out: list = []
    for row in snapshots:
        if not out or row[0] < out[-1][-1][0]:
            out.append([])
        out[-1].append(row)
    return out


def _presence(snapshots, last_tick):
    """(covered, present) from the poller: when it was watching, and when the user was there. Rows of one clock only."""
    covered, present, idle = [], [], []
    ends = [t for t, _ in snapshots[1:]] + [last_tick or 0]
    for (t, record), end in zip(snapshots, ends):
        touched = sources.parse_ts(record.get("touched"))  # logs from before this was saved don't have it
        if touched is not None:
            idle.append((touched, t))
        if record.get("state") == "asleep" or end <= t:
            continue
        covered.append((t, end))
        if record.get("state") == "present":
            present.append((t, end))
    return _merge(covered), _subtract(_merge(present), _merge(idle))


def _focus_spans(events, snapshots, last_tick):
    human = sorted(t for t, e in events if e["name"] in HUMAN)
    lively = _merge([(a, b) for a, b in zip(human, human[1:]) if b - a <= QUIET])
    asleep, slept, unsure = [], [], []
    for i, (t, record) in enumerate(snapshots):
        if record.get("state") == "asleep" and i + 1 < len(snapshots):
            asleep.append((t, snapshots[i + 1][0]))
            (slept if record.get("slept") else unsure).append(asleep[-1])
    covered, present = [], []
    clocks = _clocks(snapshots)
    for rows in clocks:
        watched, active = _presence(rows, last_tick if rows is clocks[-1] else None)
        covered += watched
        present += active
    # "Asleep" without "slept" can mean the poller was off. Events from inside such a stretch prove someone was there.
    awake = []
    for a, b in unsure:
        inside = human[bisect.bisect_right(human, a):bisect.bisect_left(human, b)]
        awake += [(x, y) for x, y in zip(inside, inside[1:]) if y - x <= QUIET]
    # A clock that jumped ahead leaves a stretch like that over days when the poller did know.
    lively = _merge(awake + _subtract(lively, _merge(asleep)))
    there = _merge(present + _subtract(_subtract(lively, _merge(covered)), _merge(slept)))
    return _intersect(_key_spans(events), there)


def _split_hours(spans):
    """Cut spans at local hour edges, so days and heatmap cells add up to the total."""
    for a, b in spans:
        while a < b:
            here = datetime.fromtimestamp(a)
            edge = a + 3600 - (here.minute * 60 + here.second + here.microsecond / 1e6)
            yield a, min(edge, b)
            a = min(edge, b)


# Agent runs

def _runs(hooks):
    """[(start, end, agent)]: stretches in which one session was working.

    A prompt or tool call starts a run and the agent's Stop ends it. Prompts sent mid-run join it, and
    a tool call after a Stop starts a new one, because background tasks wake agents without a prompt.
    """
    sessions, runs = defaultdict(list), []
    for t, agent, session, hook in hooks:
        sessions[(agent, session)].append((t, hook))
    for (agent, _), rows in sessions.items():
        begun = last = None
        for t, hook in sorted(rows, key=lambda row: row[0]):
            if begun is not None and t - last > RUN_QUIET:
                runs.append((begun, last, agent, False))
                begun = None
            if hook in ("UserPromptSubmit", "PreToolUse"):
                begun, last = t if begun is None else begun, t
            elif begun is not None and hook == "SubagentStop":
                last = t
            elif begun is not None and hook in ("Stop", "SessionEnd"):
                runs.append((begun, t if hook == "Stop" else last, agent, hook == "Stop"))
                begun = None
        if begun is not None:
            runs.append((begun, last, agent, False))
    # An agent whose finishes mostly go unlogged can't be timed, so it is left out.
    total, finished = Counter(r[2] for r in runs), Counter(r[2] for r in runs if r[3])
    return sorted((a, b, agent) for a, b, agent, _ in runs if b > a and finished[agent] * 2 >= total[agent])


def _most_at_once(spans):
    best = now = 0
    when = None
    # At equal times -1 sorts first, so a run that starts as another ends doesn't overlap it.
    for t, step in sorted([(a, 1) for a, _ in spans] + [(b, -1) for _, b in spans]):
        now += step
        if now > best:
            best, when = now, t
    return best, when


def _streak(days):
    """(length, first day, last day) of the longest run of consecutive days; the earliest wins a tie."""
    best, first, previous, length = (0, None, None), None, None, 0
    for text in sorted(days):
        day = datetime.fromisoformat(text)
        if previous and day - previous == timedelta(days=1):
            length += 1
        else:
            first, length = text, 1
        previous = day
        if length > best[0]:
            best = (length, first, text)
    return best


# Counting

def _peak(events, snapshots):
    """(most workspaces open at once, when, on how many days they were counted): the latest count per window, added up."""
    best, when, boot, windows, closed, days = 0, None, None, {}, set(), set()
    for t, e in events:
        if e.get("boot_id") != boot:
            boot, windows, closed = e.get("boot_id"), {}, set()
        p, window = e["payload"], e.get("window_id")
        count = p.get("workspace_count")
        if e["name"] == "window.closed":
            windows.pop(window, None)
            closed.add(window)
            continue
        if e["name"].startswith("window.") and window and window not in closed and isinstance(count, int):
            windows[window] = count
            total = sum(windows.values())
        elif e["name"].startswith("workspace.") and isinstance(p.get("tab_count"), int):
            total = p["tab_count"]  # one window's count, so a lower bound
        else:
            continue
        days.add(local_day(t))
        if total > best:
            best, when = total, t
    for t, record in snapshots:
        if record.get("open"):
            days.add(local_day(t))
        if len(record.get("open") or []) > best:
            best, when = len(record["open"]), t
    return best, when, len(days)


def _take(rows, times, t, reach, fits=lambda row: True):
    """The row closest to t, within `reach` seconds, that nothing has taken yet. `times` are the rows' times, in order."""
    near = rows[bisect.bisect_left(times, t - reach):bisect.bisect_right(times, t + reach)]
    row = min((r for r in near if "taken" not in r and fits(r)), key=lambda r: abs(r["t"] - t), default=None)
    if row:
        row["taken"] = True
    return row


def _prompts(events, workstream, log_start, holes=()):
    """(one entry per prompt someone typed, ids of the workspace events that nobody typed).

    Prompts are hook events, plus workspace events no hook explains. Only a workspace event knows whether
    its message was automatic. In logs saved before that was noted, the workstream still does.
    Before the event log, and in the holes in it, there is only the workstream.
    """
    hooks: dict = {}
    plain = []
    for t, e in events:
        p = e["payload"]
        if e["name"] == "workspace.prompt.submitted":
            plain.append({"t": t, "ws": e.get("workspace_id"), "length": p.get("message_length"),
                          "automatic": p.get("automatic"), "event": id(e)})
        elif p.get("hook_event_name") == "UserPromptSubmit" and p.get("phase", "received") == "received":
            agent, session = sources.decode_session(p.get("session_id"), p.get("_source") or "")
            hooks.setdefault(p.get("_opencode_request_id") or e.get("id"), {
                "t": t, "ws": e.get("workspace_id"), "agent": agent, "session": session,
                "cwd": p.get("cwd"), "length": p.get("prompt_length")})
    out = sorted(hooks.values(), key=lambda h: h["t"])
    waiting = defaultdict(list)
    for h in out:
        waiting[h["ws"]].append(h)
    times = {ws: [h["t"] for h in rows] for ws, rows in waiting.items()}

    def explained(p, fits):
        hook = _take(waiting[p["ws"]], times.get(p["ws"], []), p["t"], 5, fits)
        if hook:
            hook.update(automatic=p["automatic"], event=p["event"])
        return hook

    # Both logs give the length, so equal lengths pair first. An automatic message never takes a hook of another length.
    plain = [p for p in plain if not explained(p, lambda h: p["length"] is not None and h["length"] == p["length"])]
    out += [p for p in plain
            if not explained(p, lambda h: not p["automatic"] or p["length"] is None or h["length"] is None)]

    items = [{"t": i["t"], "ws": None, "agent": i["agent"], "session": i["session"], "cwd": i["cwd"],
              "length": i.get("length"), "automatic": i.get("automatic")} for i in workstream if i["kind"] == "userPrompt"]
    by_session = defaultdict(list)
    for i in items:
        by_session[i["session"]].append(i)
    times = {session: [i["t"] for i in rows] for session, rows in by_session.items()}
    every = [i["t"] for i in items]
    for p in out:
        # workstream times are whole seconds, and can be two seconds off. A prompt no hook explains has no session,
        # but it still must not count again as history. Those come last in `out`, so they only get what is left.
        session = p.get("session")
        item = _take(*((by_session[session], times.get(session, [])) if session else (items, every)), int(p["t"]), 2)
        if item and session and p.get("automatic") is None:
            p["automatic"] = item["automatic"]
    out += [i for i in items if "taken" not in i and
            (log_start is None or i["t"] < int(log_start) or any(int(a) < i["t"] < int(b) for a, b in holes))]
    return (sorted((p for p in out if not p.get("automatic")), key=lambda p: p["t"]),
            {p["event"] for p in out if p.get("automatic") and "event" in p})


def _requests(events, workstream):
    """Permission requests, plans and questions, keyed by request id, with any answer time and decision."""
    asks: dict = {}
    for i in workstream:
        if "request" in i:
            key = i["request_id"] or (i["t"], i["session"])
            asks[key] = {"id": key, "t": i["t"], "kind": i["request"], "session": i["session"],
                         "answered": i.get("resolved"), "mode": i.get("mode")}
    replies = {}
    for t, e in events:
        p = e["payload"]
        if e["name"] == "feed.item.resolved":
            params = p.get("params", {})
            replies.setdefault(params.get("request_id"), (t, params.get("mode")))
            continue
        kind, rid = ASKS.get(p.get("hook_event_name")), p.get("_opencode_request_id")
        if not kind or not rid:
            continue
        _, session = sources.decode_session(p.get("session_id"), p.get("_source") or "")
        ask = asks.setdefault(rid, {"id": rid, "t": t, "kind": kind, "session": session, "answered": None, "mode": None})
        if p.get("phase", "received") == "received":
            ask["t"] = t if ask["t"] > t or ask["t"] == int(t) else ask["t"]  # prefer the finer clock
        elif p.get("result", {}).get("status") == "resolved":
            ask["answered"] = min(ask["answered"] or t, t)
            ask["mode"] = ask["mode"] or p["result"].get("decision", {}).get("mode")
    for rid, ask in asks.items():
        if ask["answered"] is None and rid in replies:
            ask["answered"], ask["mode"] = replies[rid]
    return sorted(asks.values(), key=lambda a: a["t"])


def _waits(asks, steps, log_start, lost):
    """{session: [(asked, answered)]}. An answer that isn't logged shows as the session's next step."""
    waits, ordered = defaultdict(list), {}
    for a in asks:
        end = a["answered"]
        if end is None and log_start is not None and a["t"] >= log_start:
            if a["session"] not in ordered:  # once per session: a long one has thousands of steps and requests
                rows = sorted(steps[a["session"]], key=lambda s: s[0])
                ordered[a["session"]] = rows, [s[0] for s in rows]
            rows, times = ordered[a["session"]]
            end, _, hook = next((rows[i] for i in range(bisect.bisect_right(times, a["t"]), len(rows))
                                 if rows[i][1] != a["id"]), (None, None, None))
            # A session that had to start again had stopped waiting at some unknown time before that.
            if end is not None and (hook == "SessionStart" or lost(a["t"], end)):
                end = None
        if end is not None:
            waits[a["session"]].append((a["t"], max(a["t"], end)))
    return waits


def _neglected(events, lost):
    """(start, end, workspace id, closed) of the longest time a workspace went without a visit.

    Both ends are logged, so a workspace that was never seen again makes no claim.
    """
    visited, best = {}, None
    for t, e in events:
        ws, closed = e.get("workspace_id"), e["name"] == "workspace.closed"
        if not ws or not (closed or e["name"] in ("workspace.selected", "workspace.prompt.submitted")):
            continue
        last = visited.pop(ws, None)
        if last is not None and (best is None or t - last > best[1] - best[0]) and not lost(last, t):
            best = (last, t, ws, closed)
        if not closed:
            visited[ws] = t
    return best


def _project(cwd: str, cache: dict) -> tuple[str, str]:
    """(key, name): the enclosing git repository if there is one, otherwise the folder."""
    if cwd not in cache:
        home, folder = Path.home(), Path(cwd)
        root = folder
        try:
            for parent in (folder, *folder.parents):
                if parent == home or parent == parent.parent:
                    break
                git = parent / ".git"
                if git.exists():
                    root = parent
                    # In a linked worktree, .git is a file: "gitdir: <repository>/.git/worktrees/<name>"
                    main, found, _ = git.read_text().partition("/.git/worktrees/") if git.is_file() else ("", "", "")
                    if found and main.startswith("gitdir: /"):
                        root = Path(main[len("gitdir: "):])
                    break
        except (OSError, ValueError):
            pass  # a folder we may not look into still has a name
        cache[cwd] = (str(root), "Home folder" if root == home else root.name or "/")
    return cache[cwd]


def _agent(name: str, hide: bool) -> str:
    """An unknown agent's name can be the user's own words, so a deck without names calls it "other"."""
    return "other" if hide and name not in sources.AGENTS and name != "unknown" else name


def _alias(i: int) -> str:
    return "Project " + (chr(65 + i) if i < 26 else str(i + 1))


def _standing(cells, dates):
    """Whether the brightest hour was active on 2 dates. The card, too, shows the first of equals."""
    return len(dates[max(((d, h) for d in range(7) for h in range(24)), key=lambda at: cells[at[0]][at[1]])]) >= 2


# Personality. First match wins. The README lists the same rules in the same order.
# None at all without activity on 3 days, and 20 prompts or an hour of focus.

PERSONALITIES = [
    ("night-shift", "The Night Shift", "30% or more of your prompts came between 10 pm and 5 am",
     lambda f: f["prompts"] >= 20 and f["night"] >= 0.30),
    ("orchestrator", "The Orchestrator", "4 or more agents working at the same moment",
     lambda f: f["at_once"] >= 4),
    ("air-traffic", "The Air Traffic Controller", "10 or more workspaces open at once",
     lambda f: f["peak"] >= 10),
    ("talent-agent", "The Talent Agent", "3 or more different agents on the payroll, with 2 or more sessions each",
     lambda f: f["agents"] >= 3),
    ("delegator", "The Delegator", "half or more of your agents' hours came while cmux wasn't in front",
     lambda f: f["agent_time"] >= 3 * 3600 and f["unattended"] * 2 >= f["agent_time"]),
    ("deep-diver", "The Deep Diver", "a focus block of 90 minutes or more",
     lambda f: f["block"] >= 5400),
    ("channel-surfer", "The Channel Surfer", "20 or more workspace switches per hour of focus",
     lambda f: f["focus"] >= 3600 and f["switches"] * 3600 / f["focus"] >= 20),
    ("conversationalist", "The Conversationalist", "25 or more prompts a day on the days you prompted",
     lambda f: f["prompt_days"] >= 3 and f["prompts"] / f["prompt_days"] >= 25),
    ("minimalist", "The Minimalist", "never more than 2 workspaces open at once",
     lambda f: 1 <= f["peak"] <= 2 and f["peak_days"] >= 3),
    ("regular", "The Regular", "none of the extreme patterns, which is a pattern", lambda f: True),
]


def bounds(year: int, month: Optional[int], day: Optional[int] = None) -> tuple[float, float]:
    """A year, a month, or the seven days from `day`."""
    start = datetime(year, month or 1, day or 1)
    if day:
        end = start + timedelta(days=7)
    else:
        end = datetime(year + 1, 1, 1) if month in (None, 12) else datetime(year, month + 1, 1)
    return start.timestamp(), end.timestamp()


def default_year(now: float) -> int:
    """This year, except in January, when last year is the one people want to see."""
    today = datetime.fromtimestamp(now)
    if today.month == 1:
        files = sources.own_logs("events") + sources.cmux_logs() + [paths.cmux_dir() / "workstream.jsonl"]
        starts = [t for t in map(sources.first_time, files) if t is not None]
        if starts and min(starts) < datetime(today.year, 1, 1).timestamp():
            return today.year - 1
    return today.year


def build(year: Optional[int] = None, month: Optional[int] = None, hide_names: bool = False,
          now: Optional[float] = None, day: Optional[int] = None, pairs=None) -> dict:
    """`pairs` stands in for reading the event logs, so several builds can share one read."""
    now = time.time() if now is None else now
    year = year or default_year(now)
    start, end = bounds(year, month, day)
    # Anything later comes from a clock that was wrong, and would stretch every date in the deck.
    end = max(start, min(end, now + AHEAD))
    warnings = sources.Warnings()

    # One pass over the events. Tool calls are most of the volume, so only their effect is kept.
    events, workspaces, sessions = [], {}, {}
    log_start = log_end = None
    hooks, steps, tools, made = [], defaultdict(list), Counter(), Counter()
    seen_from = seen_to = None

    def saw_session(agent, session, t, days=()):
        if not session:
            return
        times = sessions.setdefault((agent or "", session), [t, t])
        times[:] = min(times[0], t), max(times[1], t)

    own = sources.own_logs("events")
    for t, e in sources.read_events(own + sources.cmux_logs(), warnings) if pairs is None else pairs:
        if t >= now + AHEAD:
            continue
        log_start = t if log_start is None else min(log_start, t)
        log_end = t if log_end is None else max(log_end, t)
        # A day either side keeps spans that cross the edge whole until they are clipped.
        if not start - 86400 <= t < end + 86400:
            continue
        p = e["payload"]
        if start <= t < end:
            seen_from = t if seen_from is None else min(seen_from, t)
            seen_to = t if seen_to is None else max(seen_to, t)
            if e.get("workspace_id"):
                workspaces.setdefault(e["workspace_id"], t)
            if p.get("session_id"):
                saw_session(*sources.decode_session(p["session_id"], p.get("_source") or ""), t)
            made[e["name"]] += e["name"] in ("surface.created", "pane.created")
        # Hooks are logged when received and again when completed. Only the first counts.
        if e["name"].startswith("agent.hook.") and p.get("phase", "received") == "received" and p.get("session_id"):
            hook = p.get("hook_event_name")
            agent, session = sources.decode_session(p["session_id"], p.get("_source") or "")
            hooks.append((t, agent, session, hook))
            # Claude logs a question or plan as a tool call too, and that call is the ask, not a step after it.
            if hook == "SessionStart" or hook in MOVED_ON and not (hook == "PreToolUse" and p.get("tool_name") in ASKS):
                steps[session].append((t, p.get("_opencode_request_id"), hook))
            if start <= t < end:
                made[hook] += hook == "SubagentStop"
                if hook == "PreToolUse" and p.get("tool_name"):
                    name = p["tool_name"]
                    tools[name if name in TOOLS else "Custom tools"] += 1
        if (e["name"] in HUMAN or e["name"].startswith(("window.", "workspace."))
                or p.get("hook_event_name") in ASKS or p.get("hook_event_name") == "UserPromptSubmit"
                or not events or events[-1][1].get("boot_id") != e.get("boot_id")):
            events.append((t, e))
        else:
            tail = (t, {"name": "", "boot_id": e.get("boot_id"), "payload": {}})
            if events[-1][1]["name"] == "":
                events[-1] = tail  # keep only the newest filler: it marks how long the boot lived
            else:
                events.append(tail)
    events.sort(key=lambda pair: (pair[0], pair[1].get("seq") or 0))

    workstream = sources.read_workstream(warnings)
    # In the order they were saved: a time that goes back shows that the clock was changed.
    snapshots = [(t, r) for path in sources.own_logs("workspaces") for r in sources.read_jsonl(path, warnings)
                 for t in [sources.parse_ts(r.get("t"))] if t is not None]
    last_tick = sources.parse_ts(paths.read_json(paths.data_dir() / "poller-state.json").get("last_tick"))
    if last_tick is not None and last_tick >= now + AHEAD:
        last_tick = None  # Saved by a clock that was wrong. Believing it would call everything since the last row watched.
    inside = lambda t: t is not None and start <= t < end
    stats: dict = {}
    holes = [(sources.parse_ts(r.get("from")), sources.parse_ts(r.get("to")), r)
             for r in sources.read_jsonl(paths.data_dir() / "gaps.jsonl", warnings)]
    holes = [hole for hole in holes if None not in hole]
    # A collector that was turned off can't note the hole between its last event and cmux's oldest one.
    own_end = sources.last_time("events", now + AHEAD)
    cmux_start = next((t for t in map(sources.first_time, sources.cmux_logs()) if t is not None), None)
    if (own_end is not None and cmux_start is not None and own_end < cmux_start < now + AHEAD
            and not any(b > own_end for _, b, _ in holes)):
        holes.append((own_end, cmux_start, {"from": iso(own_end), "to": iso(cmux_start)}))
    gaps = [{"from": r["from"], "to": r["to"]} for a, b, r in holes if a < end and b > start]
    lost = lambda a, b: any(x < b and y > a for x, y, _ in holes)

    def dated(key, first, last, **values):
        stats[key] = dict(values, **{"from": local_day(first), "to": local_day(last)})

    prompts, automatic = _prompts(events, workstream, log_start, [(a, b) for a, b, _ in holes])
    prompts = [p for p in prompts if inside(p["t"])]
    # From here on, a message nobody typed is no sign of anyone being there.
    events = [(t, {**e, "name": ""} if id(e) in automatic else e) for t, e in events]

    # Workspaces, peak, switches
    for t, r in snapshots:
        if inside(t):
            for w in r.get("open") or []:
                if isinstance(w, dict) and isinstance(w.get("id"), str):
                    workspaces.setdefault(w["id"], t)
    in_range = [(t, e) for t, e in events if inside(t)]
    shots = [(t, r) for t, r in snapshots if inside(t)]
    times = [t for t in (seen_from, seen_to) if t is not None] + [t for t, _ in shots]
    peak = peak_days = 0
    if times:
        first, last = min(times), max(times)
        if workspaces:
            created = sum(e["name"] == "workspace.created" for _, e in in_range)
            dated("workspaces", first, last, count=len(workspaces), created=created,
                  tabs=made["surface.created"], panes=made["pane.created"])
        peak, when, peak_days = _peak(in_range, shots)
        if peak:
            dated("peak_open", first, last, count=peak, at=iso(when))
        switches = [t for t, e in in_range if e["name"] == "workspace.selected"
                    and e["payload"].get("previous_workspace_id") not in (None, e.get("workspace_id"))]
        if switches:
            dated("switches", first, last, count=len(switches))

    # Focus
    focus = [(max(a, start), min(b, end)) for a, b in _focus_spans(events, snapshots, last_tick)
             if b > start and a < end]
    focus_total = sum(b - a for a, b in focus)
    cells = [[0.0] * 24 for _ in range(7)]
    focus_days: Counter = Counter()
    hours: Counter = Counter()
    for a, b in _split_hours(focus):
        here = datetime.fromtimestamp(a)
        cells[here.weekday()][here.hour] += b - a
        hours[here.weekday(), here.hour, local_day(a)] += b - a
        focus_days[here.strftime("%Y-%m-%d")] += b - a
    longest = 0
    if focus_total >= 60:
        dated("focus", first, last, seconds=round(focus_total), days=len(focus_days),
              by_day={d: round(n) for d, n in sorted(focus_days.items())})
        blocks = _merge(focus, BRIDGE)
        begins = [a for a, _ in focus]
        sized = []
        for a, b in blocks:
            inner = focus[bisect.bisect_left(begins, a):bisect.bisect_right(begins, b)]
            sized.append((sum(y - x for x, y in inner), a, b))
        longest, a, b = max(sized, key=lambda s: s[0])
        dated("longest_block", first, last, seconds=round(longest), start=iso(a), end=iso(b), blocks=len(blocks))

    # Agent runs
    runs = [(max(a, start), min(b, end), agent) for a, b, agent in _runs(hooks) if b > start and a < end]
    agent_total = sum(b - a for a, b, _ in runs)
    at_once = elsewhere = agent_count = 0
    if agent_total >= 60:
        agent_days: Counter = Counter()
        for a, b in _split_hours([(a, b) for a, b, _ in runs]):
            agent_days[local_day(a)] += b - a
        dated("agent_time", first, last, seconds=round(agent_total), runs=len(runs),
              by_day={d: round(n) for d, n in sorted(agent_days.items())})
        at_once, when = _most_at_once([(a, b) for a, b, _ in runs])
        dated("agents_at_once", first, last, count=at_once, at=iso(when))
        a, b, agent = max(runs, key=lambda r: r[1] - r[0])
        dated("longest_run", first, last, seconds=round(b - a), start=iso(a), end=iso(b),
              agent=_agent(agent or "unknown", hide_names))
        front = _merge(_key_spans(events))
        if front:  # without any window events there is no telling
            elsewhere = _seconds_outside([(a, b) for a, b, _ in runs], front)
            dated("unattended", first, last, seconds=round(elsewhere), of=round(agent_total))
    if tools or made["SubagentStop"]:
        dated("tools", first, last, count=sum(tools.values()), subagents=made["SubagentStop"],
              list=[{"name": n, "count": c} for n, c in sorted(tools.items(), key=lambda kv: (-kv[1], kv[0]))[:5]])

    # Prompts and requests
    prompt_days = Counter(local_day(p["t"]) for p in prompts)
    history = [i["t"] for i in workstream if inside(i["t"])]
    known = times + history
    if prompts:
        lengths = [p["length"] for p in prompts if isinstance(p.get("length"), int)]
        dated("prompts", min(known), max(known), count=len(prompts), active_days=len(prompt_days),
              by_day=dict(sorted(prompt_days.items())),
              **({"longest_characters": max(lengths)} if lengths else {}))
        length, a, b = _streak(prompt_days)
        dated("streak", min(known), max(known), days=length, start=a, end=b)
    asks = [a for a in _requests(events, workstream) if inside(a["t"])]
    if asks:
        waits = [max(0.0, a["answered"] - a["t"]) for a in asks if a["answered"] is not None]
        approved, denied = sum(a["mode"] in APPROVALS for a in asks), sum(a["mode"] == "deny" for a in asks)
        dated("requests", min(known), max(known), count=len(asks), answered=len(waits),
              kinds=dict(Counter(a["kind"] for a in asks)),
              **({"median_seconds": round(median(waits), 1)} if waits else {}),
              **({"approved": approved, "denied": denied} if approved or denied else {}))
        measured = _waits(asks, steps, log_start, lost)
        spans = [span for rows in measured.values() for span in rows]
        if spans:
            dated("waited", min(known), max(known), requests=len(spans), unknown=len(asks) - len(spans),
                  seconds=round(sum(b - a for rows in measured.values() for a, b in _merge(rows))),
                  longest_seconds=round(max(b - a for a, b in spans)))

    # When: focus if there is an hour of it, otherwise prompts if there are 20. A shared deck works the unit out again
    # from the rounded number, so focus that fails the test for a habit isn't replaced by prompts.
    dates = defaultdict(set)
    if round(focus_total) >= 3600:
        cells = [[round(c) for c in row] for row in cells]
        for (weekday, hour, day), seconds in hours.items():
            if seconds >= 60:
                dates[weekday, hour].add(day)
        if _standing(cells, dates):
            dated("heatmap", first, last, unit="focus_seconds", cells=cells)
    elif len(prompts) >= 20:
        cells = [[0] * 24 for _ in range(7)]
        for p in prompts:
            here = datetime.fromtimestamp(p["t"])
            cells[here.weekday()][here.hour] += 1
            dates[here.weekday(), here.hour].add(local_day(p["t"]))
        if _standing(cells, dates):
            dated("heatmap", min(known), max(known), unit="prompts", cells=cells)
    focused = {day for day, seconds in focus_days.items() if seconds >= 60}
    # Most prompts wins, then most focus. It takes 3 days, and one ahead of all others, to call a day the busiest.
    ranking = sorted(((prompt_days[d], round(focus_days[d]), d) for d in prompt_days or focused), reverse=True)
    if len(ranking) >= 3 and ranking[0][:2] > ranking[1][:2]:
        count, seconds, day = ranking[0]
        span = (min(known), max(known)) if prompt_days else (first, last)
        dated("busiest_day", *span, day=day, prompts=count, focus_seconds=seconds)

    # Projects
    cache: dict = {}
    tally, names = Counter(), {}
    for p in prompts:
        if p.get("cwd"):
            key, name = _project(p["cwd"], cache)
            tally[key] += 1
            names[key] = name
    unit = "prompts"
    if not tally:
        unit = "visits"
        for _, e in in_range:
            if e["name"] == "workspace.selected" and e["payload"].get("cwd"):
                key, name = _project(e["payload"]["cwd"], cache)
                tally[key] += 1
                names[key] = name
    if tally:
        top = sorted(tally.items(), key=lambda kv: (-kv[1], names[kv[0]].lower(), kv[0]))
        span = (min(known), max(known)) if unit == "prompts" else (first, last)
        dated("projects", *span, unit=unit, total=len(tally), list=[
            {"name": _alias(i) if hide_names else names[key], "count": n} for i, (key, n) in enumerate(top[:5])])

    # The workspace left alone the longest
    neglected = _neglected(in_range, lost)
    if neglected:
        a, b, ws, closed = neglected
        name = next((w["name"] for _, r in reversed(snapshots) for w in r.get("open") or []
                     if isinstance(w, dict) and w.get("id") == ws and w.get("name")), None)
        cwd = next((e["payload"]["cwd"] for _, e in reversed(events)
                    if e.get("workspace_id") == ws and e["payload"].get("cwd")), None)
        name = name or (_project(cwd, cache)[1] if cwd else None)
        dated("neglected", first, last, seconds=round(b - a), start=iso(a), end=iso(b), closed=closed,
              **({"name": "Workspace A" if hide_names else name} if name else {}))

    # Agents and tokens
    for i in workstream:
        if inside(i["t"]):
            saw_session(i["agent"], i["session"], i["t"])
    for h in sources.read_hook_sessions():
        if h["last"] >= start and h["first"] < end:
            saw_session(h["agent"], h["session"], min(max(h["first"], start), end - 1))
    messages: dict = {}  # one entry per message id, however many places it turns up in
    for path in sources.own_logs("sessions"):
        for r in sources.read_jsonl(path, warnings):
            f, l, sid = r.get("first"), r.get("last"), r.get("session")
            if not isinstance(f, (int, float)) or not isinstance(l, (int, float)) or not isinstance(sid, str):
                continue
            if l >= start and f < end:
                saw_session(r.get("agent"), sid, min(max(f, start), end - 1))
            for mid, day, model, *counts in r.get("messages") or []:
                if mid not in messages or counts[1] > messages[mid][3][1]:
                    messages[mid] = (sid, day, model, counts)
    # A session can turn up in one log without its agent and in another with it. That is one session.
    named = {session: agent for agent, session in sessions if agent}
    for _, session in [key for key in sessions if not key[0]]:
        if session in named:
            sessions[named[session], session] += sessions.pop(("", session))
    if sessions:
        spans = [t for times in sessions.values() for t in times]
        agent_count = sum(n >= 2 for n in Counter(agent for agent, _ in sessions if agent).values())
        by_agent = Counter(_agent(agent or "unknown", hide_names) for agent, _ in sessions)
        talk = Counter(_agent(p.get("agent") or "unknown", hide_names) for p in prompts)
        agents = {"sessions": len(sessions), "list": [
            {"agent": a, "sessions": n, "prompts": talk[a]} for a, n in by_agent.most_common()]}
        for mid, message in sources.read_tokens({session for _, session in sessions}).items():
            if mid not in messages or message[3][1] > messages[mid][3][1]:
                messages[mid] = message
        lo, hi = local_day(start), local_day(end - 1)
        sums, models, token_days = [0, 0, 0, 0], Counter(), []
        for _, day, model, counts in messages.values():
            if lo <= day <= hi:
                sums = [a + b for a, b in zip(sums, counts)]
                models[model] += counts[1]
                token_days.append(day)
        if sums[1]:
            agents["tokens"] = {"output": sums[1], "input": sums[0], "cache_read": sums[2], "cache_write": sums[3],
                                "from": min(token_days), "to": max(token_days),
                                "models": [{"model": m, "output": n} for m, n in models.most_common(3)]}
        dated("agents", min(spans), max(spans), **agents)

    if len(focused | set(prompt_days)) >= 3 and (len(prompts) >= 20 or round(focus_total) >= 3600):
        night = sum(datetime.fromtimestamp(p["t"]).hour in (22, 23, 0, 1, 2, 3, 4) for p in prompts)
        facts = {"prompts": len(prompts), "night": night / len(prompts) if prompts else 0, "peak": peak,
                 "peak_days": peak_days, "agents": agent_count, "block": longest, "focus": focus_total,
                 "switches": stats.get("switches", {}).get("count", 0), "prompt_days": len(prompt_days),
                 "at_once": at_once, "agent_time": agent_total, "unattended": elsewhere}
        key, name, rule, _ = next(p for p in PERSONALITIES if p[3](facts))
        stats["personality"] = {"key": key, "name": name, "rule": rule}

    found = [s[k] for s in stats.values() for k in ("from", "to") if k in s]
    covered = None
    if found:
        a, b = min(found), max(found)
        days = (datetime.fromisoformat(b) - datetime.fromisoformat(a)) // timedelta(days=1) + 1
        covered = {"from": a, "to": b, "days": days}
    return {"schema_version": SCHEMA_VERSION, "tool_version": __version__, "generated_at": iso(now),
            "sample": False, "names_hidden": hide_names, "requested": {"year": year, "month": month},
            "range": covered, "stats": stats, "gaps": gaps,
            "sources": {"collector": bool(snapshots) or any(p.exists() for p in own),
                        "event_log": log_start is not None, "workstream": bool(workstream)},
            "warnings": {"malformed_lines": warnings.malformed, "unreadable_files": warnings.unreadable}}
