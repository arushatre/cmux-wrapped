"""The two opt-in background collectors: the event stream and the workspace poller.

Our own events.jsonl is the source of truth. The cursor is saved after each write as a
starting hint, and every event is checked against the ids already on file, so being
killed at any point neither loses nor repeats one.
"""

from __future__ import annotations

import fcntl
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime
from itertools import chain, islice
from pathlib import Path
from typing import Iterator, Optional

from . import paths, sources
from .aggregate import AHEAD
from .sanitize import clean_event
from .socketclient import Refused, connect, parse, request
from .sources import event_key, iso, local_day, parse_ts

TICK = 45
AWAY = 15 * 60
BATCH = 1000  # events held and saved at a time: both of cmux's logs at once took over 200 MB


class NotSaved(Exception):
    """Our own log couldn't be written, for example because the disk is full."""


class Busy(Exception):
    """Another copy of this collector is running."""


def _year(t: float) -> int:
    return datetime.fromtimestamp(t).year


def take_lock(name: str):
    handle = open(paths.ensure_data_dir() / name, "w")
    os.chmod(handle.name, 0o600)
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        handle.close()
        raise Busy(name) from None
    return handle


class Log:
    """One of our JSONL files plus its yearly archives. Each record goes to its own local year."""

    def __init__(self, stem: str):
        self.stem, self.path = stem, paths.ensure_data_dir() / (stem + ".jsonl")
        for path in sources.own_logs(stem):
            self._repair(path)
        first = sources.first_time(self.path)
        self.year = _year(first) if first is not None else None

    @staticmethod
    def _repair(path: Path) -> None:
        """Drop a half-written last line, left by a kill in the middle of a write."""
        try:
            with open(path, "rb+") as f:
                size = end = f.seek(0, os.SEEK_END)
                while end:  # a line can be megabytes long, so look back until one ends
                    start = max(0, end - (1 << 20))
                    f.seek(start)
                    found = f.read(end - start).rfind(b"\n")
                    if found >= 0:
                        end = start + found + 1
                        break
                    end = start
                if end < size:
                    f.truncate(end)
        except FileNotFoundError:
            pass

    def archive(self, year: int) -> Path:
        return self.path.with_name("%s-%d.jsonl" % (self.stem, year))

    def write(self, records, now: float) -> None:
        """Append (time, dict) pairs."""
        current = _year(now)
        if self.year is not None and self.year < current:
            target = self.archive(self.year)
            if target.exists():
                # A crash between these two steps repeats lines, which every reader ignores.
                self._append(target, self.path.read_bytes())
                self.path.unlink()
            else:
                os.replace(self.path, target)
            self.year = None
        batches: dict = {}
        for t, record in records:
            line = json.dumps(record, ensure_ascii=False, separators=(",", ":")).encode("utf-8", "replace") + b"\n"
            batches.setdefault(min(_year(t), current), []).append(line)
        for year, lines in sorted(batches.items()):
            if year == current:
                self.year = current
            self._append(self.path if year == current else self.archive(year), b"".join(lines))

    @staticmethod
    def _append(path: Path, data: bytes) -> None:
        fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o600)
        size = os.fstat(fd).st_size
        try:
            with os.fdopen(fd, "ab") as f:
                f.write(data)
        except OSError:
            os.truncate(path, size)  # leave no half-written line behind
            raise

    def recent(self, size: int) -> Iterator[dict]:
        """Records from about the last `size` bytes, across archives, oldest first, read one at a time."""
        parts = []
        for path in reversed(sources.own_logs(self.stem)):
            if size <= 0:
                break
            try:
                length = path.stat().st_size
            except FileNotFoundError:
                continue
            parts.append((path, length - size))
            size -= length
        for path, skip in reversed(parts):
            with open(path, "rb") as f:
                if skip > 0:
                    f.seek(skip)
                    f.readline()
                for line in f:
                    try:
                        record = paths.parse_json(line)
                    except ValueError:
                        continue
                    if isinstance(record, dict):
                        yield record


class EventStore:
    def __init__(self, now=time.time):
        self.now = now
        self.lock = take_lock("stream.lock")
        self.log = Log("events")
        self.seen: set = set()
        self.last: Optional[tuple] = None  # (time, boot id, seq) of the newest event on file
        # Our lines are never longer than cmux's, so twice its log is more than enough overlap.
        limit = now() + AHEAD
        size = sum(p.stat().st_size for p in sources.cmux_logs() if p.exists())
        for e in self.log.recent(max(2 * size, 40 << 20)):
            self.seen.add(event_key(e))
            self._note(e)
        if self.last is None:
            c = paths.read_json(paths.data_dir() / "cursor.json")
            if (parse_ts(c.get("at")) or limit) < limit and isinstance(c.get("seq"), int):
                self.last = (parse_ts(c["at"]), c.get("boot_id"), c["seq"])

    def _note(self, e: dict) -> None:
        t, seq, limit = parse_ts(e.get("occurred_at")), e.get("seq"), self.now() + AHEAD
        # An event dated further ahead comes from a clock that was wrong, and would hide every hole until that date.
        if t is not None and t < limit and isinstance(seq, int) and (
                self.last is None or self.last[0] >= limit or (t, seq) > (self.last[0], self.last[2])):
            self.last = (t, e.get("boot_id"), seq)

    def add(self, events) -> int:
        fresh, keys = [], set()
        for raw in events:
            t = parse_ts(raw.get("occurred_at"))
            key = event_key(raw)
            if t is None or key[1] is None or key in self.seen or key in keys:
                continue
            keys.add(key)
            fresh.append((t, clean_event(raw)))
        if fresh:
            try:
                self.log.write(fresh, self.now())
            except OSError as error:
                raise NotSaved(error.strerror) from error
            self.seen |= keys
            for _, e in fresh:
                self._note(e)
            self.save_cursor()
        return len(fresh)

    def save_cursor(self) -> None:
        if self.last:
            t, boot, seq = self.last
            paths.write_atomic(paths.data_dir() / "cursor.json",
                               json.dumps({"boot_id": boot, "seq": seq, "at": iso(t)}))

    @staticmethod
    def note_gap(last: Optional[tuple], oldest: dict) -> None:
        """Record lost time when cmux's log starts after `last`, the newest event we had."""
        t = parse_ts(oldest.get("occurred_at"))
        if last is None or t is None or t <= last[0]:
            return
        if oldest.get("boot_id") == last[1] and oldest.get("seq") == last[2] + 1:
            return
        path, line = paths.data_dir() / "gaps.jsonl", json.dumps({"from": iso(last[0]), "to": iso(t)}).encode() + b"\n"
        if not path.exists() or line not in path.read_bytes():  # noted already if the save after it failed
            Log._append(path, line)

    def close(self) -> None:
        self.lock.close()


class DiskTail:
    """Follows cmux's own events.jsonl, read-only, across rotations."""

    def __init__(self) -> None:
        self.inode, self.offset = None, 0

    def sync(self, store: EventStore) -> None:
        """Read everything cmux still has on disk."""
        rotated, current = sources.cmux_logs()
        while True:
            try:
                handle = open(current, "rb")
            except FileNotFoundError:
                return
            with handle:  # opened before .1, so a rotation in between can't hide it
                self.inode, self.offset = os.fstat(handle.fileno()).st_ino, 0
                self._add(store, chain(sources.read_jsonl(rotated, sources.Warnings()), self._read(handle)), True)
            try:
                if os.stat(current).st_ino == self.inode:
                    return
            except FileNotFoundError:
                return

    def poll(self, store: EventStore) -> None:
        try:
            info = os.stat(sources.cmux_logs()[1])
        except FileNotFoundError:
            return
        if info.st_ino != self.inode or info.st_size < self.offset:
            self.sync(store)
        elif info.st_size > self.offset:
            with open(sources.cmux_logs()[1], "rb") as handle:
                if os.fstat(handle.fileno()).st_ino != self.inode:
                    return  # rotated this instant; the next poll syncs
                handle.seek(self.offset)
                self._add(store, self._read(handle))

    def _add(self, store: EventStore, events: Iterator[dict], whole: bool = False) -> None:
        """Save events a batch at a time. `whole` means they start with the oldest one cmux still has."""
        try:
            for batch in iter(lambda: list(islice(events, BATCH)), []):
                if whole:  # before the first save, which moves store.last and with it hides the gap
                    store.note_gap(store.last, batch[0])
                    whole = False
                store.add(batch)
        except Exception:
            self.inode = None  # read it all again next time
            raise

    def _read(self, handle) -> Iterator[dict]:
        """Whole lines from here on. A half-written last line waits for the next read."""
        for line in handle:
            if not line.endswith(b"\n"):
                break
            self.offset += len(line)
            try:
                value = paths.parse_json(line)
            except ValueError:
                continue
            if isinstance(value, dict):
                yield value


def _stream_live(store: EventStore, tail: DiskTail, connected) -> None:
    """Follow the socket until it drops. Subscribes first, then backfills, so nothing falls between."""
    after = store.last[2] if store.last else 0
    while True:
        s, reader = connect("events.stream", {"after_seq": after}, timeout=60)  # heartbeats come every 15 s
        with s, reader:
            ack = parse(reader.readline())
            stale = ack.get("resume", {}).get("gap") or not store.last or ack.get("boot_id") != store.last[1]
            if stale and after != 0:
                after = 0  # our cursor means nothing to this cmux: take all it has, known ids are skipped
                continue
            connected()
            tail.sync(store)
            while True:
                frame = parse(reader.readline())
                if frame.get("type") == "event":
                    store.add([frame])


def _say(message: str) -> None:
    print("%s %s" % (datetime.now().isoformat(timespec="seconds"), message), file=sys.stderr, flush=True)


def run_stream() -> int:
    os.umask(0o077)
    try:
        store = EventStore()
    except Busy:
        _say("another collector is already running")
        return 0
    tail, state, backoff, refused_until = DiskTail(), None, 1.0, 0.0

    def enter(new: str) -> None:
        nonlocal state, backoff
        if new == "live":
            backoff = 1.0
        if new != state:
            state = new
            _say({"live": "streaming from the cmux socket",
                  "refused": "the socket refused access, following cmux's log on disk instead",
                  "down": "cmux isn't reachable, following its log on disk until it is",
                  "stuck": "events can't be saved, trying again every 30 seconds"}[new])

    while True:
        try:
            if time.monotonic() < refused_until:
                tail.poll(store)
                time.sleep(2)
                continue
            try:
                _stream_live(store, tail, lambda: enter("live"))
            except Refused:
                enter("refused")
                refused_until = time.monotonic() + 300
            except (OSError, ValueError):
                enter("down")
                tail.poll(store)
                time.sleep(backoff)
                backoff = min(backoff * 2, 60)
        except NotSaved:
            enter("stuck")
            time.sleep(30)


# Poller

def idle_seconds() -> Optional[float]:
    """Seconds since the last keyboard or mouse input, from macOS."""
    try:
        out = subprocess.run(["/usr/sbin/ioreg", "-c", "IOHIDSystem", "-d", "4"],
                             capture_output=True, timeout=10).stdout
    except (OSError, subprocess.TimeoutExpired):
        return None
    match = re.search(rb'"HIDIdleTime" = (\d+)', out)
    return int(match.group(1)) / 1e9 if match else None


def slept_seconds() -> float:
    """Seconds this Mac has slept since it started, however the time of day was set meanwhile."""
    # On macOS, time.monotonic() is mach_absolute_time(), which stops during sleep. The raw clock runs on.
    return time.clock_gettime(time.CLOCK_MONOTONIC_RAW) - time.monotonic()


def snapshot() -> Optional[list]:
    """The open workspaces across all windows, or None if cmux won't say."""
    try:
        found = []
        for window in request("window.list", {}).get("windows", []):
            for w in request("workspace.list", {"window_id": window["id"]}).get("workspaces", []):
                folder = w.get("current_directory") or ""
                # Never `title`: until it is customised it can hold a command line.
                found.append({"id": w["id"], "name": (w.get("custom_title") or Path(folder).name)[:80],
                              "folder": folder})
        # Not in the sidebar's order: a notification moves its workspace up, and that is no change worth a row.
        return sorted(found, key=lambda w: w["id"])
    except (Refused, OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


class Poller:
    def __init__(self) -> None:
        self.log, self.sessions = Log("workspaces"), Log("sessions")
        rows = list(self.log.recent(1 << 20))
        self.last = rows[-1] if rows else None
        self.known = next((r["open"] for r in reversed(rows) if r.get("open") is not None), None)
        self.state_path = paths.data_dir() / "poller-state.json"
        state = paths.read_json(self.state_path)
        self.last_tick = parse_ts(state.get("last_tick"))
        self.last_touch = parse_ts(state.get("last_touch"))
        self.sessions_day = state.get("sessions_day")
        self.idle, self.slept = idle_seconds, slept_seconds
        self.last_slept: Optional[float] = None  # not saved: only a poller that ran throughout can vouch for sleep

    def _write(self, t: float, record: dict, now: float) -> None:
        record = {"t": iso(t), **record}
        self.log.write([(t, record)], now)
        self.last = record  # only now, so that a failed write is tried again
        if record.get("open") is not None:
            self.known = record["open"]

    def tick(self, now: float) -> None:
        idle, slept = self.idle(), self.slept()
        if idle is None:
            return  # can't tell, so claim nothing; the stretch will read as asleep
        last_t = parse_ts(self.last["t"]) if self.last else None
        # A clock that was set back also ends the stretch: times from before and after it can't be compared.
        if (self.last_tick and self.last and self.last["state"] != "asleep"
                and (now - self.last_tick > 3 * TICK or now < max(self.last_tick, last_t))):
            real = self.last_slept is not None and (slept - self.last_slept) * 2 > max(now - self.last_tick, 3 * TICK)
            touched = {"touched": iso(self.last_touch)} if self.last_touch is not None else {}
            self._write(self.last_tick, {"state": "asleep", **touched, **({"slept": True} if real else {})}, now)
        open_now = snapshot()
        record = {"state": "away" if idle > AWAY else "present", "open": open_now}
        # cmux not answering for once is no change, and neither is the same answer after that.
        if not self.last or self.last["state"] != record["state"] or open_now is not None and open_now != self.known:
            changed = self.last is not None and self.last["state"] not in ("asleep", record["state"])
            # Away starts at the last touch, not 15 minutes later when we notice.
            t = min(now, max(now - idle, last_t)) if changed else now
            # A workspace that opened meanwhile can hold t back, so the last touch is saved too.
            self._write(t, {**record, "touched": iso(now - idle)} if idle > AWAY else record, now)
        self.last_tick, self.last_slept, self.last_touch = now, slept, now - idle
        if self.sessions_day != local_day(now):
            started = time.monotonic()
            save_sessions(self.sessions, now)
            self.sessions_day = local_day(now)
            # A long scan isn't sleep. This clock stops while the Mac sleeps, so real sleep still shows.
            now += time.monotonic() - started
            self.last_tick = now
        paths.write_atomic(self.state_path, json.dumps({
            "last_tick": iso(now), "last_touch": iso(self.last_touch), "sessions_day": self.sessions_day}))


def save_sessions(log: Log, now: float) -> None:
    """Keep each session's agent, workspace and token counts before their sources are pruned."""
    found: dict = {}
    for i in sources.read_workstream(sources.Warnings()):
        if i["session"]:
            s = found.setdefault(i["session"], {"agent": i["agent"], "workspace": None, "folder": i["cwd"],
                                                "first": i["t"], "last": i["t"]})
            s["first"], s["last"] = min(s["first"], i["t"]), max(s["last"], i["t"])
    for h in sources.read_hook_sessions():
        s = found.setdefault(h["session"], {"agent": h["agent"], "first": h["first"], "last": h["last"]})
        s.update(workspace=h["workspace"], folder=h["cwd"],
                 first=min(s["first"], h["first"]), last=max(s["last"], h["last"]))
    # Each row holds only messages no earlier row has, so readers just add rows up.
    saved, latest = set(), {}
    for r in log.recent(1 << 30):
        saved.update((m[0], m[4]) for m in r.get("messages") or [])
        latest[r.get("session")] = {k: v for k, v in r.items() if k not in ("t", "messages")}
    new: dict = {}
    for mid, (sid, day, model, counts) in sources.read_tokens(set(found)).items():
        if (mid, counts[1]) not in saved:
            new.setdefault(sid, []).append([mid, day, model, *counts])
    fresh = []
    for sid, s in found.items():
        row = {"session": sid, **s}
        if row != latest.get(sid) or sid in new:
            fresh.append((now, {"t": iso(now), **row, "messages": new.get(sid, [])}))
    if fresh:
        log.write(fresh, now)


def run_poller() -> int:
    os.umask(0o077)
    try:
        lock = take_lock("poller.lock")
    except Busy:
        _say("another poller is already running")
        return 0
    with lock:
        poller = Poller()
        while True:
            try:
                poller.tick(time.time())
            except OSError as error:
                _say("skipped a tick: %s" % error.strerror)
            time.sleep(TICK)
