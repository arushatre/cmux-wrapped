"""What `share` uploads, and the only code that uses the internet. Only `share` and `unshare` run that part."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
from datetime import datetime, timedelta
from typing import Optional

from . import agents, aggregate, paths, sources

SITE = "https://cmux-wrapped.vercel.app"
TIMEOUT = 20  # seconds
MAX_REPLY = 64 * 1024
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
    if stats.get("waited", {}).get("requests", 0) < 2:
        stats.pop("waited", None)  # the card needs two measured waits, and the site isn't told how many there were
    stats["tokens"] = stats.get("agents", {}).get("tokens", {})
    ranges = {group: _range(stats, names) for group, names in RANGES.items()}
    deck = {
        "range": _range(stats, stats),
        "ranges": {group: covered for group, covered in ranges.items() if covered},
        **({"personality": stats["personality"]["key"]} if "personality" in stats else {}),
        "agents": list(dict.fromkeys(a["agent"] if a["agent"] in sources.AGENTS else "other"
                                     for a in stats.get("agents", {}).get("list", []))),
        "stats": _numbers(stats, NUMBERS)}
    if heatmap and "heatmap" in stats:
        deck["heatmap"] = stats["heatmap"]["cells"]
    periods = [_period("week:%d-W%02d" % tuple(monday.isocalendar())[:2],
                       aggregate.build(monday.year, monday.month, now=now, day=monday.day, pairs=first + recent)["stats"])
               for monday in mondays]
    periods.append(_period("year:%d" % year, stats))
    if year != today.year:
        # In January the deck is last year's, and this year's board is open too.
        # Reading the logs again costs a little time. Keeping a month of events would cost memory.
        periods.append(_period("year:%d" % today.year, aggregate.build(today.year, now=now)["stats"]))
    return {"schema_version": SCHEMA_VERSION, "deck": deck, "periods": [p for p in periods if p]}


# Sending it

class Failed(Exception):
    """The site said no or couldn't be reached, or share.json is unusable. The message is fit to show."""


def site() -> str:
    address = os.environ.get("CMUX_WRAPPED_SITE", SITE)  # Set but empty is a mistake, not a wish for the real site
    if not re.fullmatch(r"(https://[A-Za-z0-9.-]+|http://(127\.0\.0\.1|localhost))(:[0-9]+)?", address):
        raise Failed("CMUX_WRAPPED_SITE must be an https address with nothing after the host name. "
                     "Correct it, or unset it to use %s." % SITE)
    return address


def saved() -> dict:
    """{} if nothing was shared, or the edit token and whether the site confirmed the link."""
    path = paths.data_dir() / "share.json"
    if not path.exists():
        return {}
    state = paths.read_json(path)
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", str(state.get("token"))):
        raise Failed("~/.cmux-wrapped/share.json is damaged or can't be read. It holds the only key that can change or "
                     "delete your link, so it was left alone.\nRestore the file from a backup if you have one. If you "
                     "move it away, `%s` makes a new link, but the old one stays online." % agents.command("share"))
    return state


def _save(token: str, online: bool) -> None:
    paths.write_atomic(paths.ensure_data_dir() / "share.json", json.dumps({"token": token, "online": online}) + "\n")


def _id(token: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(("cmux-wrapped-id:" + token).encode()).digest()).decode()[:12]


def link(token: str) -> str:
    return "%s/s/%s" % (site(), _id(token))


def _call(method: str, token: str, body: Optional[bytes] = None) -> dict:
    """The site's reply. http.client never follows a redirect, which would carry the token elsewhere."""
    # shortcut: proxy settings are ignored, use urllib.request if someone can only get out through one
    import http.client
    import ssl
    scheme, host = site().split("://")
    if scheme == "http":
        connection = http.client.HTTPConnection(host, timeout=TIMEOUT)
    else:
        context = ssl.create_default_context()
        if not context.cert_store_stats()["x509_ca"] and os.path.exists("/etc/ssl/cert.pem"):
            context.load_verify_locations("/etc/ssl/cert.pem")  # python.org builds ship without certificates
        connection = http.client.HTTPSConnection(host, timeout=TIMEOUT, context=context)
    try:
        connection.request(method, "/api/shares/" + _id(token), body, {
            "Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "cmux-wrapped"})
        response = connection.getresponse()
        status, text = response.status, response.read(MAX_REPLY)
    except ssl.SSLCertVerificationError:
        raise Failed("Couldn't confirm that %s is the real site, so nothing was sent. Check this Mac's date and time, "
                     "or try another network." % site()) from None
    except (OSError, http.client.HTTPException):
        raise Failed("Couldn't reach %s, or its reply was lost. Check your connection and try again." % site()) from None
    finally:
        connection.close()
    try:
        reply = paths.parse_json(text)
    except ValueError:
        reply = None
    reply = reply if isinstance(reply, dict) else {}
    if 200 <= status < 300:
        return reply
    if 300 <= status < 400:
        raise Failed("The site tried to send this on to another address, so it was stopped. "
                     "Update cmux-wrapped and try again.")
    reason = reply.get("error")
    if isinstance(reason, str) and reason.strip():
        raise Failed("The site said no: " + "".join(c for c in reason[:300] if c.isprintable()))
    raise Failed("The site had a problem (error %d). Try again in a few minutes. "
                 "If it keeps happening, update cmux-wrapped." % status)


def publish(body: str) -> tuple:
    """Send body. Returns the link, and a claim link or None."""
    token = saved().get("token")
    if not token:
        token = secrets.token_urlsafe(32)
        _save(token, False)  # before sending, so a lost reply can't leave a link nobody can delete
    reply = _call("PUT", token, body.encode())
    if reply.get("url") != link(token):
        raise Failed("The site's reply made no sense, so the link isn't confirmed. Try again in a few minutes. "
                     "If it keeps happening, update cmux-wrapped.")
    _save(token, True)
    claim = str(reply.get("claim_url"))
    return link(token), claim if re.fullmatch(re.escape(site()) + r"/claim#[A-Za-z0-9_=-]{1,200}", claim) else None


def remove() -> None:
    _call("DELETE", saved()["token"])
    (paths.data_dir() / "share.json").unlink()
