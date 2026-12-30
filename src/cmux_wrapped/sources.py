"""Read-only access to the logs. Nothing here writes, locks or truncates."""

from __future__ import annotations

import base64
import binascii
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Optional

from . import paths
from .sanitize import clean_event, is_automatic, pick_decision

# Agent types cmux knows. Any other name can be the user's own words, so `doctor` and uploads leave it out.
AGENTS = {"claude", "codex", "pi", "amp", "cursor", "opencode", "gemini", "grok", "hermes-agent", "copilot",
          "codebuddy", "factory", "qoder"}
_FRACTION = re.compile(r"\.(\d+)")


def parse_ts(value) -> Optional[float]:
    """Seconds since the epoch from an ISO 8601 string or a number."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if 0 <= value < 1e11 else None  # datetime can't show a time far outside this
    if not isinstance(value, str):
        return None
    # Python 3.9 accepts neither "Z" nor fractions that aren't 3 or 6 digits long.
    text = _FRACTION.sub(lambda m: "." + m.group(1)[:6].ljust(6, "0"), value.replace("Z", "+00:00"))
    try:
        parsed = datetime.fromisoformat(text)
        return parse_ts((parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).timestamp())
    except (ValueError, OverflowError):
        return None


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def local_day(t: float) -> str:
    return datetime.fromtimestamp(t).strftime("%Y-%m-%d")


class Warnings:
    def __init__(self) -> None:
        self.malformed = 0
        self.unreadable: list[str] = []


def read_jsonl(path: Path, warnings: Warnings) -> Iterator[dict]:
    try:
        handle = open(path, "rb")
    except FileNotFoundError:
        return
    except OSError:
        warnings.unreadable.append(path.name)
        return
    with handle:
        for line in handle:
            if not line.strip():
                continue
            try:
                value = paths.parse_json(line)
            except ValueError:
                warnings.malformed += 1
                continue
            if isinstance(value, dict):
                yield value
            else:
                warnings.malformed += 1


def own_logs(stem: str) -> list[Path]:
    """Our own log plus its yearly archives, oldest first."""
    folder = paths.data_dir()
    return sorted(folder.glob(stem + "-[0-9][0-9][0-9][0-9].jsonl")) + [folder / (stem + ".jsonl")]


def cmux_logs() -> list[Path]:
    folder = paths.cmux_dir()
    return [folder / "events.jsonl.1", folder / "events.jsonl"]


def read_events(files, warnings: Warnings) -> Iterator[tuple[float, dict]]:
    """Every distinct event as (time, sanitized event). Distinct means boot_id + id."""
    seen: dict = defaultdict(set)
    unsure = {}  # prompts we saved before noting which messages are automatic
    for path in files:
        for raw in read_jsonl(path, warnings):
            t = parse_ts(raw.get("occurred_at"))
            if t is None or not isinstance(raw.get("name"), str):
                warnings.malformed += 1
                continue
            boot, key = event_key(raw)
            repeated = key is not None and key in seen[boot]
            if repeated and (boot, key) not in unsure:
                continue
            event = clean_event(raw)
            if repeated:
                if "automatic" in event["payload"]:  # the reader still holds the first copy, so that one is corrected
                    unsure.pop((boot, key))["payload"]["automatic"] = event["payload"]["automatic"]
                continue
            if key is not None:
                seen[boot].add(key)
                if raw["name"] == "workspace.prompt.submitted" and "automatic" not in event["payload"]:
                    unsure[boot, key] = event
            yield t, event


def event_key(event: dict) -> tuple:
    """(boot_id, id), with the usual "<boot_id>-<seq>" id shortened to an int to save memory."""
    boot, key = event.get("boot_id"), event.get("id")
    boot = boot if isinstance(boot, str) else None
    if isinstance(key, str) and boot is not None and key.startswith(boot + "-"):
        tail = key[len(boot) + 1:]
        # The round trip keeps "7" and "07" apart. Python refuses to convert thousands of digits.
        if len(tail) < 20 and tail.isascii() and tail.isdigit() and str(int(tail)) == tail:
            return boot, int(tail)
    if isinstance(key, str):
        return boot, key[:1024]  # as clean_event saves it, or the copier would save it again at every start
    return boot, key if type(key) is int else None


def decode_session(value, agent: str = "") -> tuple[str, str]:
    """(agent, session id) from any form cmux has used for a feed session id."""
    if not isinstance(value, str) or not value:
        return agent, ""
    if value.startswith("cmux-feed-v1:"):
        try:
            a, s = value.split(":", 2)[1:]
            return base64.b64decode(a).decode(), base64.b64decode(s).decode()
        except (ValueError, binascii.Error):
            return agent, value
    if agent and value.startswith(agent + "-"):
        return agent, value[len(agent) + 1:]
    return agent, value


_REQUESTS = {"permissionRequest": "permission", "exitPlan": "plan", "question": "question"}


def read_workstream(warnings: Warnings) -> list[dict]:
    """The latest version of each feed item, without its text."""
    items: dict = {}
    for raw in read_jsonl(paths.cmux_dir() / "workstream.jsonl", warnings):
        t = parse_ts(raw.get("createdAt"))
        kind = raw.get("kind")
        if t is None or not isinstance(kind, str):
            warnings.malformed += 1
            continue
        agent = raw.get("sourceID") or raw.get("source")
        agent, session = decode_session(raw.get("workstreamId"), agent if isinstance(agent, str) else "")
        cwd = raw.get("cwd")
        item = {"t": t, "kind": kind, "agent": agent, "session": session,
                "cwd": cwd if isinstance(cwd, str) else None}
        payload = raw.get("payload")
        body = payload.get(kind) if isinstance(payload, dict) else None
        if kind in _REQUESTS:
            item["request"] = _REQUESTS[kind]
            rid = body.get("requestId") if isinstance(body, dict) else None
            item["request_id"] = rid if isinstance(rid, str) else None
            status = raw.get("status")
            resolved = status.get("resolved") if isinstance(status, dict) else None
            if isinstance(resolved, dict):
                item["resolved"] = parse_ts(resolved.get("at"))
                # Swift writes {"permission": {"_0": mode}} or {"exitPlan": {"_0": mode, "feedback": text}}.
                decision = resolved.get("_0")
                for chosen in decision.values() if isinstance(decision, dict) else ():
                    if isinstance(chosen, dict):
                        item["mode"] = pick_decision({"mode": chosen.get("_0"), "feedback": chosen.get("feedback")},
                                                     ("mode",)).get("mode")
        elif kind == "userPrompt" and isinstance(body, dict) and isinstance(body.get("text"), str):
            item["length"] = len(body["text"])
            item["automatic"] = is_automatic(body["text"])
        key = raw.get("id")
        items[key if isinstance(key, str) and key else (t, kind, session)] = item
    return sorted(items.values(), key=lambda i: i["t"])


def read_hook_sessions() -> list[dict]:
    out = []
    for path in sorted(paths.hook_dir().glob("*-hook-sessions.json")):
        agent = path.name[:-len("-hook-sessions.json")]
        sessions = paths.read_json(path).get("sessions")
        if not isinstance(sessions, dict):
            continue
        for key, raw in sessions.items():
            if not isinstance(raw, dict):
                continue
            first, last = parse_ts(raw.get("startedAt")), parse_ts(raw.get("updatedAt"))
            if first is None or last is None:
                continue
            session = raw.get("sessionId")
            out.append({"agent": agent, "session": session if isinstance(session, str) and session else key,
                        "workspace": raw.get("workspaceId"), "cwd": raw.get("cwd"),
                        "first": first, "last": last})
    return out


def read_tokens(session_ids: set) -> dict:
    """{message id: (session, day, model, [input, output, cache read, cache write])} for known sessions.

    Claude Code writes one line per content block and repeats the message's usage on
    each, and a resumed session can copy old messages, so each message id counts once.
    """
    messages: dict = {}
    root = paths.claude_projects()
    if not root.is_dir() or not session_ids:
        return {}
    for path in sorted(root.glob("**/*.jsonl")):
        # Subagent transcripts live at <session>/subagents/agent-*.jsonl.
        parts = path.relative_to(root).with_suffix("").parts
        session = next((p for p in parts if p in session_ids), None)
        if session is None:
            continue
        try:
            handle = open(path, "rb")
        except OSError:
            continue
        with handle:
            for line in handle:
                if b'"usage"' not in line or b'"assistant"' not in line:
                    continue
                try:
                    raw = paths.parse_json(line)
                except ValueError:
                    continue
                if not isinstance(raw, dict) or raw.get("type") != "assistant":
                    continue
                message = raw.get("message")
                t = parse_ts(raw.get("timestamp"))
                if not isinstance(message, dict) or t is None:
                    continue
                usage, model, mid = message.get("usage"), message.get("model"), message.get("id")
                if not isinstance(usage, dict) or not isinstance(model, str) or model.startswith("<"):
                    continue
                counts = [usage.get(k) if isinstance(usage.get(k), int) else 0 for k in
                          ("input_tokens", "output_tokens", "cache_read_input_tokens",
                           "cache_creation_input_tokens")]
                key = next((k for k in (mid, raw.get("uuid")) if isinstance(k, str) and k), None)
                old = messages.get(key)
                if old is None:
                    messages[key] = (session, local_day(t), model, counts)
                elif counts[1] > old[3][1]:
                    messages[key] = old[:3] + (counts,)
    return messages


def first_time(path: Path) -> Optional[float]:
    """When a log starts, from its first readable line."""
    for raw in read_jsonl(path, Warnings()):
        t = parse_ts(raw.get("occurred_at") or raw.get("createdAt") or raw.get("t"))
        if t is not None:
            return t
    return None


def last_time(stem: str, limit: float) -> Optional[float]:
    """When our own log ends, from its last readable line dated before `limit`."""
    for path in reversed(own_logs(stem)):
        try:
            with open(path, "rb") as f:
                f.seek(max(0, f.seek(0, 2) - (1 << 20)))  # the end is enough, and the log can be huge
                lines = f.read().splitlines()
        except OSError:
            continue
        for line in reversed(lines):
            try:
                raw = paths.parse_json(line)
            except ValueError:
                continue
            t = parse_ts(raw.get("occurred_at")) if isinstance(raw, dict) else None
            if t is not None and t < limit:
                return t
    return None
