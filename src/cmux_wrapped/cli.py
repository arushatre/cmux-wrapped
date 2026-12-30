"""The command line."""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shlex
import shutil
import subprocess
import sys
import time
import webbrowser
from datetime import datetime
from pathlib import Path

from . import __version__, paths, sources
from .agents import SOURCE, command

DAY = "%Y-%m-%d"


class Stop(Exception):
    """An expected dead end. The message says what happened and what to do next."""


def _year(text: str) -> int:
    if not re.fullmatch(r"20\d\d", text):
        raise argparse.ArgumentTypeError("use a year like 2026")
    return int(text)


def _month(text: str) -> tuple:
    match = re.fullmatch(r"(?:(20\d\d)-)?(0?[1-9]|1[0-2])", text)
    if not match:
        raise argparse.ArgumentTypeError("use a month like 2026-12 or 12")
    return (int(match.group(1)) if match.group(1) else None, int(match.group(2)))


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="cmux-wrapped", description="Build a recap deck from the logs cmux already keeps. "
        "Everything stays on this Mac unless you choose to share.", epilog="An unofficial community project, not affiliated with cmux.")
    p.add_argument("--version", action="version", version=__version__)
    p.add_argument("--year", type=_year, help="the year to show (default: this year, or last year in January)")
    p.add_argument("--month", type=_month, metavar="[YYYY-]MM", help="show one month, by default the latest one")
    p.add_argument("--hide-names", action="store_true", help="hide project, workspace and custom agent names in the whole deck")
    p.add_argument("--demo", action="store_true", help="show a deck of sample data; needs no cmux")
    p.add_argument("--with-zsh", action="store_true", help="add your top zsh commands, from all terminals")
    p.add_argument("--output", type=Path, metavar="FILE", help="write the deck here instead of ~/.cmux-wrapped")
    p.add_argument("--no-open", action="store_true", help="don't open the deck in a browser")
    sub = p.add_subparsers(dest="command", metavar="command")
    s = sub.add_parser("share", help="put your numbers online and get a link, after showing them and asking")
    s.add_argument("--heatmap", action="store_true", help="also send the heatmap, which reveals your daily schedule")
    s.add_argument("--yes", action="store_true", help="don't ask first")
    sub.add_parser("unshare", help="delete your link")
    i = sub.add_parser("install", help="turn on background collection, for fuller stats")
    i.add_argument("--yes", action="store_true", help="don't ask first")
    u = sub.add_parser("uninstall", help="turn background collection off")
    u.add_argument("--purge", action="store_true", help="also delete everything in ~/.cmux-wrapped")
    u.add_argument("--yes", action="store_true", help="don't ask first")
    sub.add_parser("status", help="show what is being collected")
    sub.add_parser("doctor", help="check the setup and print a report that is safe to share")
    return p


def _confirm(question: str, yes: bool) -> bool:
    if yes:
        return True
    if not sys.stdin.isatty():
        raise Stop("This needs a yes, and there is no terminal to ask in. Run it again with --yes.")
    return input(question + " [y/N] ").strip().lower() in ("y", "yes")


def _need_mac() -> None:
    if sys.platform != "darwin":
        raise Stop("Background collection needs macOS, because cmux and launchd do. "
                   "`%s` works anywhere." % command("--demo"))


# The deck

def _log_files() -> list:
    return sources.own_logs("events") + sources.cmux_logs() + [paths.cmux_dir() / "workstream.jsonl"]


def _output(given: Path) -> Path:
    """Where --output points, checked before the logs are read, because that can take a minute."""
    out = Path(os.path.expanduser(given)).absolute()
    if out.is_dir():
        raise Stop("--output needs a file name, and this is a folder: %s\nFor example: --output %s"
                   % (out, shlex.quote(str(out / "deck.html"))))
    if not out.parent.is_dir():
        raise Stop("The folder for --output doesn't exist: %s" % out.parent)
    return out


def _next_steps(shares_this_year: bool, year: int) -> None:
    print("To post a card: open it and press Save image or Copy image.")
    if not shares_this_year:  # `share` has one year, so it may have nothing from this deck
        return
    linked = (paths.data_dir() / "share.json").exists()
    print("%s your %d numbers, shown to you before anything is sent: %s"
          % ("To update your link with" if linked else "For a link to", year, command("share")))


def deck(args) -> int:
    from . import aggregate, demo
    from .deck import render
    chosen = _output(args.output) if args.output else None
    folder = paths.ensure_data_dir()
    if args.demo:
        stats, name = demo.stats(), "demo.html"
    else:
        starts = [t for t in map(sources.first_time, _log_files()) if t is not None]
        if not starts:
            raise Stop("No cmux logs found in ~/.cmuxterm, so there is nothing to recap yet.\n"
                       "If you use cmux, open it, do some work and try again.\n"
                       "To see what a deck looks like, run: " + command("--demo"))
        now = time.time()
        year, month = args.month if args.month else (None, None)
        if year and args.year and year != args.year:
            raise Stop("--year %d and --month %d-%02d disagree. Use one of them." % (args.year, year, month))
        if not year and not args.year and month:
            today = datetime.fromtimestamp(now)
            year = today.year - (month > today.month)  # a month that hasn't started yet means last year's
        year = year or args.year or aggregate.default_year(now)
        print("Reading your cmux logs. A long history can take a minute.")
        stats = aggregate.build(year, month, args.hide_names, now)
        if not stats["stats"]:
            raise Stop("No cmux activity found in %s. Your logs start on %s.\nTry another --year or --month."
                       % ("%d-%02d" % (year, month) if month else year, sources.local_day(min(starts))))
        if args.with_zsh:
            from .zsh import top_commands
            commands = top_commands(*aggregate.bounds(year, month))
            if commands:
                stats["stats"]["commands"] = commands
            else:
                print("No zsh history found for that time, so there is no commands card.")
        paths.write_atomic(folder / "stats.json", json.dumps(stats, indent=1, ensure_ascii=False) + "\n")
        name = "deck-no-names.html" if args.hide_names else "deck.html"
        warned = stats["warnings"]
        if warned["malformed_lines"]:
            print("Skipped %d damaged log line%s." % (warned["malformed_lines"], "s" * (warned["malformed_lines"] != 1)))
        for unreadable in warned["unreadable_files"]:
            print("Couldn't read %s, so its data is missing. Check the file's permissions." % unreadable)
        r = stats["range"]
        print("Covers %s to %s." % (r["from"], r["to"]))
        today = datetime.fromtimestamp(now)
        if not args.year and not args.month and year != today.year:
            print("It's January, so this is last year's deck. For this year so far: " + command("--year %d" % today.year))
    out, page = chosen or folder / name, render(stats)
    try:
        paths.write_atomic(out, page)
    except OSError as error:
        if not chosen:
            raise
        raise Stop("Couldn't write %s: %s.\nChoose another place with --output, or leave it out to use ~/.cmux-wrapped."
                   % (out, error.strerror or type(error).__name__))
    print("Your deck: %s" % out if not args.demo else "Sample deck: %s" % out)
    if not args.no_open:
        if sys.platform == "darwin":
            subprocess.run(["/usr/bin/open", str(out)], capture_output=True)
        else:
            webbrowser.open(out.as_uri())
    if not args.demo:
        _next_steps(year == aggregate.default_year(now), year)
    if not args.demo and not stats["sources"]["collector"]:
        print("cmux keeps only its last 32 MB of events. For a fuller deck next time: " + command("install"))
    return 0


# Sharing

def share(args) -> int:
    from . import online
    try:
        old = online.saved()
        print("Reading your cmux logs. A long history can take a minute.")
        data = online.payload(time.time(), args.heatmap)
        if not data:
            raise Stop("There is nothing to share yet, so nothing was sent. `share` covers the same year as your deck.\n"
                       "Use cmux for a while and try again, or see what is there with: " + command().strip())
        body = json.dumps(data, indent=2)
        print("\nThis is exactly what will be sent to %s:\n\n%s\n" % (online.site(), body))
        if "heatmap" in data["deck"]:
            print("It includes the heatmap, which reveals your daily schedule: the hours you usually work, and when you don't.")
        elif args.heatmap:
            print("The heatmap is left out: there isn't enough activity yet to show a habit.")
        print("Anyone with the link can see it. To delete it, run: %s\n"
              "Chat apps and social sites may keep their own copy of the preview image.\n" % command("unshare"))
        if not _confirm("Update your link with this?" if old else "Put this online?", args.yes):
            print("Nothing was sent.")
            return 0
        try:
            url, claim = online.publish(body)
        except online.Failed as failed:
            raise Stop("%s\nRunning `%s` again is safe: it always uses the same link." % (failed, command("share")))
    except online.Failed as failed:
        raise Stop(failed)
    print("Your link: %s" % url)
    if claim:
        print("\nOptional, for the leaderboard: %s\n"
              "That one works once and lasts an hour. Don't pass it on: it ties these numbers to whoever opens it." % claim)
    return 0


def unshare(_args) -> int:
    from . import online
    try:
        if not online.saved():
            print("Nothing from this Mac is online.")
            return 0
    except online.Failed as failed:
        raise Stop(failed)
    try:
        online.remove()
    except online.Failed as failed:
        raise Stop("%s\nYour link may still be online. The key to it was kept, so you can try again: %s"
                   % (failed, command("unshare")))
    print("Deleted. Your link no longer works.")
    return 0


# Background collection

def install(args) -> int:
    from . import agents
    _need_mac()
    if agents.temporary_copy():
        raise Stop("This is a temporary copy (uvx or pipx run), and its files can vanish, "
                   "which would break background collection.\nInstall it properly first:\n\n"
                   "  uv tool install %s\n"
                   "  cmux-wrapped install" % SOURCE)
    print("""This turns on two small background jobs for your account:

  1. An event copier. It keeps cmux's events, which cmux itself deletes after about 32 MB.
  2. A poller. Every 45 seconds it notes which workspaces are open and whether you're away.
     Once a day it saves token counts per agent session.

It adds two files to ~/Library/LaunchAgents:
  %s
  %s

It stores, in ~/.cmux-wrapped, readable only by you:
  - event names and times, and ids (of sessions, workspaces and so on)
  - workspace names, full folder paths, and agent, model and tool names
  - token counts, how many tabs and workspaces were open, and how long each prompt was
  - whether a prompt was typed or automatic, and whether you approved or denied a request
  - when you were at your Mac, when it slept, and when you last used the keyboard or mouse
It never stores prompt text, your typed answers, command arguments or file contents, and sends nothing anywhere.

Optional: cmux only answers programs started inside cmux, so the poller can't list workspaces by
default. Everything else still works from cmux's log. To add workspace snapshots, choose
Automation mode in cmux Settings > Automation. Know the trade: it lets any app running under
your macOS account control cmux. This tool never changes that setting.
""" % tuple(agents.plist_path(j).name for j in agents.JOBS))
    if not _confirm("Turn it on?", args.yes):
        print("Nothing was changed.")
        return 0
    failed = [job for job in agents.JOBS if not agents.start(job)]
    if failed:
        raise Stop("macOS wouldn't start: %s. Run this from a normal terminal window while logged in, "
                   "then check: cmux-wrapped doctor" % ", ".join(failed))
    time.sleep(3)  # launchd accepts a job that then dies at once
    dead = [job for job in agents.JOBS if agents.pid(job) is None]
    if dead:
        raise Stop("These jobs started but didn't stay running: %s. The reason is in ~/.cmux-wrapped/%s.log.\n"
                   "Reinstalling with uv or pipx usually fixes it. To stop them: cmux-wrapped uninstall"
                   % (", ".join(dead), dead[0]))
    print("On. Check it any time with: cmux-wrapped status\nTurn it off with: cmux-wrapped uninstall")
    return 0


def uninstall(args) -> int:
    from . import agents
    _need_mac()
    folder = paths.data_dir()
    if args.purge and (folder / "share.json").exists():
        warning = ("You have shared a link, and the only key to it is in ~/.cmux-wrapped. If you delete that, the link "
                   "stays online and this Mac can't delete it.\nTo delete the link first: " + command("unshare"))
        if args.yes:
            raise Stop(warning + "\nNothing was changed. To purge anyway, run this again without --yes.")
        print(warning)
        if not _confirm("Leave the link online and purge anyway?", False):
            print("Nothing was changed.")
            return 0
    if args.purge and folder.is_dir() and not args.yes:
        names = sorted(p.name for p in folder.iterdir())
        print("This deletes ~/.cmux-wrapped and these files:\n  " + "\n  ".join(names or ["(empty)"]))
        if not _confirm("Delete them for good?", False):
            print("Nothing was changed.")
            return 0
    removed = [agents.remove(job) for job in agents.JOBS]
    print("Background collection is off." if any(removed) else "Background collection wasn't installed.")
    if args.purge:
        if folder.is_symlink():
            raise Stop("~/.cmux-wrapped is a link to another folder, so it was left alone. Delete it yourself.")
        shutil.rmtree(folder, ignore_errors=True)
        print("Deleted ~/.cmux-wrapped." if not folder.exists() else "Some files in ~/.cmux-wrapped couldn't be deleted.")
    elif folder.is_dir():
        print("Your data is still in ~/.cmux-wrapped. To delete it: " + command("uninstall --purge"))
    return 0


def _ago(t) -> str:
    if t is None:
        return "never"
    s = max(0, time.time() - t)
    for size, unit in ((86400, "day"), (3600, "hour"), (60, "minute")):
        if s >= size:
            return "%d %s%s ago" % (s // size, unit, "s" * (s // size != 1))
    return "just now"


def _collected() -> dict:
    """Counts and times from our own files. No names."""
    count, last = 0, None
    for path in sources.own_logs("events"):
        for raw in sources.read_jsonl(path, sources.Warnings()):
            count += 1
            t = sources.parse_ts(raw.get("occurred_at"))
            last = t if last is None or (t and t > last) else last
    state = paths.read_json(paths.data_dir() / "poller-state.json")
    gaps = sum(1 for _ in sources.read_jsonl(paths.data_dir() / "gaps.jsonl", sources.Warnings()))
    return {"events": count, "last_event": last, "last_tick": sources.parse_ts(state.get("last_tick")), "gaps": gaps}


def _file_stats() -> list:
    """Stats for our files. The collector replaces files as it works, so some can vanish mid-list."""
    out = []
    for path in paths.data_dir().iterdir():
        try:
            out.append(path.stat())
        except FileNotFoundError:
            continue
    return out


def _mode(agents) -> str:
    words = agents.last_words("stream")
    for key, meaning in (("streaming", "live from cmux's socket"), ("refused", "from cmux's log on disk (normal)"),
                         ("reachable", "waiting for cmux, from its log on disk")):
        if key in words:
            return meaning
    return "starting"


def _shared() -> str:
    from . import online
    try:
        state = online.saved()
        if not state:
            return "none"
        url = online.link(state["token"])
    except online.Failed as failed:
        return str(failed)
    return url if state.get("online") else "may be online, because the last `share` didn't finish: " + url


def status(_args) -> int:
    from . import agents
    _need_mac()
    running = {job: agents.pid(job) is not None for job in agents.JOBS}
    installed = {job: agents.plist_path(job).exists() for job in agents.JOBS}
    if not any(installed.values()):
        print("Background collection is off. Decks still work, from cmux's own recent logs.\n"
              "Turn it on with: " + command("install"))
    else:
        for job, name in (("stream", "Event copier"), ("poller", "Poller")):
            print("%-13s %s" % (name + ":", "running" if running[job] else
                                "not running. Try: cmux-wrapped install" if installed[job] else "not installed"))
        print("%-13s %s" % ("Reading:", _mode(agents)))
    c = _collected()
    if c["events"] or c["last_tick"]:
        size = sum(s.st_size for s in _file_stats())
        print("%-13s %s, the latest from %s" % ("Events:", format(c["events"], ","), _ago(c["last_event"])))
        print("%-13s %s" % ("Last check:", _ago(c["last_tick"])))
        print("%-13s %.1f MB in ~/.cmux-wrapped" % ("Stored:", size / 1e6))
        if c["gaps"]:
            print("%-13s %d. cmux's log rotated while the copier was off." % ("Gaps:", c["gaps"]))
    print("%-13s %s" % ("Shared link:", _shared()))
    return 0


def _cmux_version() -> str:
    for exe in (shutil.which("cmux"), "/Applications/cmux.app/Contents/Resources/bin/cmux"):
        if exe and os.path.exists(exe):
            try:
                out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=10).stdout
            except (OSError, subprocess.TimeoutExpired):
                continue
            match = re.search(r"\d+(?:\.\d+)+(?: \(\d+\))?", out)
            if match:
                return match.group(0)
    return "not found"


def doctor(_args) -> int:
    """Every line is built from fixed words, counts, sizes and dates: no names, ids or paths."""
    from . import agents
    from .collect import idle_seconds
    from .socketclient import Refused, request
    lines, problems = [], []

    def say(name, value, problem=None):
        lines.append("%-20s %s" % (name, value))
        if problem:
            problems.append(problem)

    say("cmux-wrapped", __version__ + (" (temporary copy)" if agents.temporary_copy() else ""))
    say("Python", platform.python_version())
    say("System", "macOS %s %s" % (platform.mac_ver()[0], platform.machine()) if sys.platform == "darwin" else sys.platform)
    version = _cmux_version()
    say("cmux", version, "cmux wasn't found. Install it, or ignore this if it lives somewhere unusual."
        if version == "not found" else None)
    warnings = sources.Warnings()
    found = False
    for path in sources.cmux_logs() + [paths.cmux_dir() / "workstream.jsonl"]:
        first = sources.first_time(path)
        found = found or first is not None
        say(path.name, "%.1f MB, starts %s" % (path.stat().st_size / 1e6, sources.local_day(first))
            if first is not None else "none")
    names = set()
    for _, e in sources.read_events(sources.cmux_logs(), warnings):
        if e["payload"].get("_source"):
            names.add(e["payload"]["_source"])
    for item in sources.read_workstream(warnings):
        names.add(item["agent"])
    if not found:
        problems.append("There are no cmux logs yet. Open cmux, do some work and try again.")
    custom = len(names - sources.AGENTS - {""})
    say("Agents seen", ", ".join(sorted(names & sources.AGENTS) + (["%d other" % custom] if custom else [])) or "none")
    say("Damaged lines", warnings.malformed)
    if warnings.unreadable:
        say("Unreadable files", len(warnings.unreadable), "Some cmux logs can't be read. Check that you own the files in ~/.cmuxterm.")
    say("Claude transcripts", "found" if paths.claude_projects().is_dir() else "none (token stats need them)")
    try:
        request("window.list", {})
        socket_state = "answers this terminal"
    except Refused:
        socket_state = "refuses this terminal (fine: the log on disk is used)"
    except OSError:
        socket_state = "not reachable (is cmux open?)"
    say("cmux socket", socket_state)
    if sys.platform == "darwin":
        say("Idle time", "readable" if idle_seconds() is not None else "not readable",
            None if idle_seconds() is not None else "macOS didn't report idle time, so the poller can't tell when you're away.")
        installed = [job for job in agents.JOBS if agents.plist_path(job).exists()]
        if installed:
            for job in agents.JOBS:
                ok = agents.pid(job) is not None
                say("Job: " + job, "running" if ok else "not running",
                    None if ok else "The %s job isn't running. Run: cmux-wrapped install" % job)
            say("Reading", _mode(agents))
            c = _collected()
            say("Collected", "%d events, latest %s, last check %s, %d gaps"
                % (c["events"], _ago(c["last_event"]), _ago(c["last_tick"]), c["gaps"]))
            if c["last_tick"] and time.time() - c["last_tick"] > 600:
                problems.append("The poller hasn't checked in for a while. Run: cmux-wrapped install")
        else:
            say("Background jobs", "off (optional)")
    folder = paths.data_dir()
    if folder.is_dir():
        loose = folder.stat().st_mode & 0o077 or any(s.st_mode & 0o077 for s in _file_stats())
        say("Data folder", "open to other users" if loose else "private",
            "~/.cmux-wrapped can be read by other users. Run: chmod -R go= ~/.cmux-wrapped" if loose else None)
    print("cmux-wrapped doctor (no personal data; safe to paste into an issue)\n")
    print("\n".join(lines))
    print("\n" + ("To fix:\n  - " + "\n  - ".join(problems) if problems else "No problems found."))
    return 1 if problems else 0


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv in (["_stream"], ["_poll"]):  # what the LaunchAgents run
        from . import collect
        return collect.run_stream() if argv == ["_stream"] else collect.run_poller()
    p = parser()
    args = p.parse_args(argv)
    if args.command:  # otherwise `--demo share` would share the real numbers
        ignored = ["--" + key.replace("_", "-") for key, default in vars(p.parse_args([])).items()
                   if key != "command" and getattr(args, key) != default]
        if ignored:
            p.error("only for a deck, not for `%s`: %s. Run this instead: %s"
                    % (args.command, ", ".join(ignored), command(args.command)))
    try:
        return {None: deck, "share": share, "unshare": unshare, "install": install, "uninstall": uninstall,
                "status": status, "doctor": doctor}[args.command](args)
    except Stop as stop:
        print(stop, file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("\nStopped.", file=sys.stderr)
        return 130
    except Exception as error:  # the last resort, so nobody meets a stack trace
        if os.environ.get("CMUX_WRAPPED_DEBUG"):
            raise
        reason = error.strerror if isinstance(error, OSError) and error.strerror else type(error).__name__
        print("Something went wrong: %s.\nRun `%s` and include its report in a GitHub issue.\n"
              "Set CMUX_WRAPPED_DEBUG=1 to see the details." % (reason, command("doctor")), file=sys.stderr)
        return 1
