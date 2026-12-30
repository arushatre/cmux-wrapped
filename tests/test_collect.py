import contextlib
import io
import json
import os
import shutil
import signal
import subprocess
import sys
import threading
import time
import tracemalloc
from pathlib import Path
from unittest import mock

from cmux_wrapped import agents, aggregate, cli, collect, sanitize, socketclient, sources
from tests.fake_cmux import FakeCmux
from tests.helpers import Home, at, utc


class CollectTest(Home):
    def setUp(self):
        super().setUp()
        self.data = self.home / ".cmux-wrapped"
        os.environ["CMUX_SOCKET_PATH"] = "/nonexistent/socket"
        # The events here are of 2026, so by the real clock they would go to an archive from 2027 on.
        clock = mock.patch.object(collect.EventStore.__init__, "__defaults__", (lambda: at("2026-12-28 12:00:00"),))
        clock.start()
        self.addCleanup(clock.stop)

    def prompt(self, when="2026-03-02 09:00:00", boot="B1", **kw):
        return self.event(when, "workspace.prompt.submitted", boot, "W1", message_length=6,
                          message_preview="secret prompt", **kw)

    def ids(self, name=None):
        """The saved ids: in one file, or in all of them, as a spawned collector files by the real clock."""
        files = [self.data / name] if name else sources.own_logs("events")
        return [json.loads(line)["id"] for path in files if path.exists() for line in path.read_text().splitlines()]

    def server(self, **kw):
        fake = FakeCmux(**kw)
        self.addCleanup(fake.close)
        os.environ["CMUX_SOCKET_PATH"] = fake.path
        return fake

    def wait(self, check, seconds=10):
        end = time.time() + seconds
        while time.time() < end:
            if check():
                return
            time.sleep(0.02)
        self.fail("timed out; have %s" % self.ids())

    def spawn(self, what="stream"):
        env = dict(os.environ, PYTHONPATH=str(Path(__file__).parent.parent / "src"))
        proc = subprocess.Popen([sys.executable, "-m", "cmux_wrapped", "_" + what], env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(lambda: (proc.poll() is None and proc.kill(), proc.wait()))
        return proc

    # Store

    def test_backfills_from_both_logs_once_and_strips_text(self):
        events = [self.prompt() for _ in range(5)]
        self.write(self.cmux / "events.jsonl.1", events[:3])
        self.write_events(events[2:], tail='{"half":')
        for _ in range(2):  # a second start must add nothing
            store = collect.EventStore()
            collect.DiskTail().sync(store)
            store.close()
        self.assertEqual(self.ids(), [e["id"] for e in events])
        self.assertNotIn("secret", (self.data / "events.jsonl").read_text())
        self.assertEqual(self.data.stat().st_mode & 0o777, 0o700)
        for path in self.data.iterdir():
            self.assertEqual(path.stat().st_mode & 0o777, 0o600, path.name)

    def test_only_a_yes_or_no_is_saved_about_who_wrote_a_message(self):
        texts = ("<task-notification>secret", "typed secret", "<pasted_content>secret")
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1", message_preview=t)
                           for t in texts])
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        rows = [json.loads(line) for line in (self.data / "events.jsonl").read_text().splitlines()]
        self.assertEqual([r["payload"] for r in rows], [{"automatic": True}, {"automatic": False}, {"automatic": False}])
        # And it is still known when our own file is read back.
        read = sources.read_events(sources.own_logs("events"), sources.Warnings())
        self.assertEqual([e["payload"]["automatic"] for _, e in read], [True, False, False])

    def test_half_written_line_of_our_own_is_repaired(self):
        events = [self.prompt() for _ in range(3)]
        self.write_events(events)
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        path = self.data / "events.jsonl"
        path.write_bytes(path.read_bytes()[:-20])  # killed mid-write
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        self.assertEqual(self.ids(), [e["id"] for e in events])

    def test_a_half_written_line_of_any_length_is_repaired(self):
        path = collect.paths.ensure_data_dir() / "sessions.jsonl"
        whole = b'{"t":"2026-03-02T10:00:00Z","session":"a"}\n'
        for text, left in ((whole + b'{"x":"' + b"y" * (3 << 20), whole), (b'{"x":"' + b"y" * (3 << 20), b""),
                           (whole + b"y" * (1 << 20), whole), (whole * 2, whole * 2), (b"", b"")):
            path.write_bytes(text)
            collect.Log("sessions")
            self.assertEqual(path.read_bytes() == left, True, (len(text), path.stat().st_size))

    def test_cursor_is_saved_after_the_line(self):
        self.write_events([self.prompt()])
        store = collect.EventStore()
        seen = []
        real = collect.paths.write_atomic
        collect.paths.write_atomic = lambda p, text: (seen.append((p.name, self.ids())), real(p, text))
        self.addCleanup(setattr, collect.paths, "write_atomic", real)
        collect.DiskTail().sync(store)
        store.close()
        self.assertEqual(seen, [("cursor.json", ["B1-1"])])

    def test_a_failed_write_is_retried_and_leaves_no_half_line(self):
        events = [self.prompt() for _ in range(3)]
        self.write_events(events)
        store, tail = collect.EventStore(), collect.DiskTail()
        real = os.fdopen

        class Full:
            def __init__(self, f):
                self.f = f

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                self.f.close()

            def __getattr__(self, name):
                return getattr(self.f, name)

            def write(self, data):
                self.f.write(data[:40])
                self.f.flush()
                raise OSError(28, "No space left on device")

        collect.os.fdopen = lambda *a, **k: Full(real(*a, **k))
        try:
            self.assertRaises(collect.NotSaved, tail.sync, store)
        finally:
            collect.os.fdopen = real
        tail.poll(store)
        store.close()
        self.assertEqual(self.ids(), [e["id"] for e in events])

    def test_tail_follows_rotation(self):
        store, tail = collect.EventStore(), collect.DiskTail()
        a, b, c, d = (self.prompt() for _ in range(4))
        self.write_events([a])
        tail.sync(store)
        with open(self.cmux / "events.jsonl", "a") as f:
            f.write(json.dumps(b) + "\n")
        os.rename(self.cmux / "events.jsonl", self.cmux / "events.jsonl.1")
        self.write_events([c])
        tail.poll(store)
        with open(self.cmux / "events.jsonl", "a") as f:
            f.write(json.dumps(d)[:30])
            f.flush()
            tail.poll(store)
            f.write(json.dumps(d)[30:] + "\n")
        tail.poll(store)
        store.close()
        self.assertEqual(self.ids(), [e["id"] for e in (a, b, c, d)])

    def test_reports_a_gap_only_when_the_log_rotated_past_us(self):
        first, lost, last = (self.prompt("2026-03-0%d 09:00:00" % d) for d in (1, 2, 3))
        self.write_events([first])
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        self.assertFalse((self.data / "gaps.jsonl").exists())
        self.write_events([last])
        collect.DiskTail().sync(store)
        store.close()
        gap = json.loads((self.data / "gaps.jsonl").read_text())
        self.assertEqual((gap["from"], gap["to"]), (first["occurred_at"], last["occurred_at"]))

    def interrupt(self, step, error):
        """Raise `error` instead of the write number `step`, counting our log, the gap notes and the cursor."""
        count = iter(range(1, 1000))

        def wrap(real):
            def write(*a):
                if next(count) == step:
                    raise error
                return real(*a)
            return write

        return (mock.patch.object(collect.Log, "_append", staticmethod(wrap(collect.Log._append))),
                mock.patch.object(collect.paths, "write_atomic", wrap(collect.paths.write_atomic)))

    def test_stopped_at_any_write_a_long_log_is_still_saved_once_in_order_with_its_gap(self):
        class Killed(BaseException):
            pass

        first = self.prompt("2026-03-01 09:00:00")
        self.seq += 5
        events = [self.prompt("2026-03-02 09:00:%02d" % i) for i in range(9)]
        gap = {"from": first["occurred_at"], "to": events[0]["occurred_at"]}
        full = OSError(28, "No space left on device")
        with mock.patch.object(collect, "BATCH", 2):
            for error in (full, Killed()):
                for step in range(1, 13):  # the gap, then a save and a cursor for each of 5 batches: 11 writes
                    shutil.rmtree(self.data, True)
                    self.write(self.cmux / "events.jsonl.1", [])
                    self.write_events([first])
                    store, tail = collect.EventStore(), collect.DiskTail()
                    tail.sync(store)
                    self.write(self.cmux / "events.jsonl.1", events[:5])
                    self.write_events(events[5:])
                    append, cursor = self.interrupt(step, error)
                    with self.subTest(error=error, step=step), append, cursor:
                        if step == 12:
                            tail.sync(store)
                        else:
                            self.assertRaises((OSError, collect.NotSaved, Killed), tail.sync, store)
                        saved = self.ids()
                        self.assertEqual(saved, [e["id"] for e in [first] + events][:1 + (step - 1) // 2 * 2])
                        self.assertIn("B1-%d" % json.loads((self.data / "cursor.json").read_text())["seq"], saved)
                        if error is not full:
                            store.close()
                            store, tail = collect.EventStore(), collect.DiskTail()
                        tail.poll(store)
                        self.assertEqual(self.ids(), [e["id"] for e in [first] + events])
                        notes = (self.data / "gaps.jsonl").read_text().splitlines()
                        self.assertEqual([json.loads(n) for n in notes], [gap])
                    store.close()

    def test_a_poll_reads_only_what_was_added(self):
        events = [self.prompt() for _ in range(6)]
        self.write_events(events[:3])
        store, tail = collect.EventStore(), collect.DiskTail()
        tail.sync(store)
        read, real = [], store.add
        with mock.patch.object(store, "add", lambda batch: (read.extend(e["id"] for e in batch), real(batch))):
            for e in events[3:]:
                with open(self.cmux / "events.jsonl", "a") as f:
                    f.write(json.dumps(e) + "\n")
                tail.poll(store)
                tail.poll(store)  # nothing new
        store.close()
        self.assertEqual(read, [e["id"] for e in events[3:]])
        self.assertEqual(self.ids(), [e["id"] for e in events])

    def test_lines_that_are_no_records_in_our_own_log_do_not_stop_the_copier(self):
        events = [self.prompt() for _ in range(3)]
        good = [json.dumps(e) for e in events]
        self.data.mkdir()
        (self.data / "events.jsonl").write_text("\n".join(
            ["5", good[0], "[]", "null", '"x"', "{broken", "", good[1], "true"]) + "\n")
        self.write_events(events)
        self.assertEqual(list(collect.Log("events").recent(1 << 20)), events[:2])
        for _ in range(2):
            store = collect.EventStore()
            collect.DiskTail().sync(store)
            store.close()
        saved = sources.read_jsonl(self.data / "events.jsonl", sources.Warnings())
        self.assertEqual([e["id"] for e in saved], [e["id"] for e in events])

    def test_every_gap_is_noted_and_a_restart_of_cmux_between_two_batches_is_not_one(self):
        def day(d, boot):
            return [self.prompt("2026-03-%02d 09:00:0%d" % (d, i), boot) for i in range(2)]

        first, second, third = day(1, "B1") + day(2, "B2"), day(4, "B3") + day(5, "B4"), day(7, "B5")
        with mock.patch.object(collect, "BATCH", 2):
            store, tail = collect.EventStore(), collect.DiskTail()
            self.write_events(first)
            tail.sync(store)
            with open(self.cmux / "events.jsonl", "a") as f:
                f.writelines(json.dumps(e) + "\n" for e in day(3, "B6"))
            tail.poll(store)
            self.assertFalse((self.data / "gaps.jsonl").exists())
            before = store.last[0]
            for events in (second, third):
                self.write_events(events)
                collect.DiskTail().sync(store)
            store.close()
        self.assertEqual([json.loads(n) for n in (self.data / "gaps.jsonl").read_text().splitlines()], [
            {"from": utc(before), "to": second[0]["occurred_at"]},
            {"from": second[-1]["occurred_at"], "to": third[0]["occurred_at"]}])

    def test_a_log_that_stops_being_readable_halfway_is_read_again(self):
        events = [self.prompt() for _ in range(5)]
        self.write_events(events)
        store, tail = collect.EventStore(), collect.DiskTail()
        real = tail._read

        def broken(handle):
            yield from list(real(handle))[:3]
            raise OSError(5, "Input/output error")

        with mock.patch.object(collect, "BATCH", 2):
            with mock.patch.object(tail, "_read", broken):
                self.assertRaises(OSError, tail.sync, store)
            self.assertEqual(self.ids(), [e["id"] for e in events[:2]])
            tail.poll(store)
        store.close()
        self.assertEqual(self.ids(), [e["id"] for e in events])

    def test_a_rotation_between_two_batches_loses_nothing(self):
        events = [self.prompt() for _ in range(12)]
        for turn in (1, 2, 3, 4):
            shutil.rmtree(self.data, True)
            self.write(self.cmux / "events.jsonl.1", events[:4])
            self.write_events(events[4:8])
            store, tail = collect.EventStore(), collect.DiskTail()
            real, turns = store.add, iter(range(1, 100))

            def add(batch):
                if next(turns) == turn:
                    os.replace(self.cmux / "events.jsonl", self.cmux / "events.jsonl.1")
                    self.write_events(events[8:10])
                return real(batch)

            with mock.patch.object(collect, "BATCH", 2), mock.patch.object(store, "add", add):
                tail.sync(store)  # sees the rotation itself: with a live socket no poll follows
                self.assertEqual(self.ids(), [e["id"] for e in events[:10]], turn)
                with open(self.cmux / "events.jsonl", "a") as f:
                    f.writelines(json.dumps(e) + "\n" for e in events[10:])
                tail.poll(store)
            store.close()
            self.assertEqual(self.ids(), [e["id"] for e in events], turn)

    def test_the_copier_holds_neither_log_in_memory(self):
        # 20,000 events are 6 MB in cmux's log. Held as whole records they took 75 MB.
        events = [self.prompt() for _ in range(20000)]
        self.write(self.cmux / "events.jsonl.1", events[:10000])
        self.write_events(events[10000:])
        for start in ("with nothing saved", "with all of it saved"):
            tracemalloc.start()
            try:
                store = collect.EventStore()
                collect.DiskTail().sync(store)
                peak = tracemalloc.get_traced_memory()[1]
            finally:
                tracemalloc.stop()
            store.close()
            self.assertEqual(len(store.seen), 20000)
            self.assertLess(peak, 12e6, start)
        self.assertEqual(self.ids(), [e["id"] for e in events])

    def test_the_last_part_of_our_log_is_read_across_archives(self):
        log = collect.Log("events")
        files = [b"".join(b'{"n":%d}\n' % n for n in range(i, i + 4)) for i in (0, 4, 8)]
        for name, text in zip(("events-2025.jsonl", "events-2026.jsonl", "events.jsonl"), files):
            (self.data / name).write_bytes(text)
        for size in range(len(b"".join(files)) + 3):
            want, left = b"", size
            for text in reversed(files):
                if left > 0:  # the file it starts in gives only its whole lines after that point
                    want = (text if left >= len(text) else text[-left:].partition(b"\n")[2]) + want
                left -= len(text)
            self.assertEqual(list(log.recent(size)), [json.loads(line) for line in want.splitlines()], size)

    def test_an_event_from_a_wrong_clock_does_not_hide_a_gap(self):
        # It is 3 March. The second event says May, then cmux's log rotates past us. The third is 59 minutes ahead.
        now = lambda: at("2026-03-03 09:00:00")
        first, wrong = self.prompt("2026-03-01 09:00:00"), self.prompt("2026-05-01 09:00:00")
        self.seq += 5
        last = self.prompt("2026-03-03 09:59:00")
        cursor = self.data / "cursor.json"
        for restart in (True, False):
            shutil.rmtree(self.data, True)
            store = collect.EventStore(now)
            self.write_events([first, wrong])
            if not restart:
                store.now = lambda: at("2026-05-01 09:00:00")  # the event is in time, until the clock is set right
            collect.DiskTail().sync(store)
            store.now = now
            self.assertEqual(json.loads(cursor.read_text())["at"], (first if restart else wrong)["occurred_at"])
            if restart:
                store.close()
                store = collect.EventStore(now)
            else:
                store.add([self.prompt("2026-03-02 09:00:00")])
            before = store.last[0]
            self.assertLess(before, now())
            self.write_events([last])
            collect.DiskTail().sync(store)
            store.close()
            gap = json.loads((self.data / "gaps.jsonl").read_text())
            self.assertEqual((gap["from"], gap["to"]), (utc(before), last["occurred_at"]))
            self.assertEqual(json.loads(cursor.read_text())["at"], last["occurred_at"])

    def test_a_saved_cursor_from_a_wrong_clock_is_ignored(self):
        for when, kept in (("2026-03-03 09:59:00", True), ("2026-05-01 09:00:00", False)):
            self.write(self.data / "cursor.json", [{"boot_id": "B1", "seq": 7, "at": utc(at(when))}])
            store = collect.EventStore(lambda: at("2026-03-03 09:00:00"))
            store.close()
            self.assertEqual(store.last is not None, kept)

    def test_the_next_number_from_another_boot_is_still_a_gap(self):
        self.write_events([self.prompt("2026-03-01 09:00:00")])  # B1, 1
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        self.write_events([self.prompt("2026-03-02 09:00:00", boot="B2")])  # B2, 2
        collect.DiskTail().sync(store)
        store.close()
        self.assertTrue((self.data / "gaps.jsonl").exists())

    def test_wrongly_typed_fields_do_not_stop_the_copier(self):
        bad = [dict(self.prompt(), **{field: value}) for field, value in
               (("boot_id", {"a": 1}), ("boot_id", ["B1"]), ("seq", True), ("seq", "9"), ("occurred_at", 1e30))]
        good = self.prompt()
        self.write_events([*bad, good])
        for _ in range(2):  # and nothing it saved stops the next start
            store = collect.EventStore()
            collect.DiskTail().sync(store)
            store.close()
        self.assertEqual(self.ids(), [e["id"] for e in bad[:4] + [good]])
        self.assertEqual(store.last[1:], ("B1", good["seq"]))

    def test_odd_ids_are_kept_apart_and_stop_nothing(self):
        events = [self.prompt() for _ in range(4)]
        events[1]["id"], events[3]["id"] = "B1-" + "9" * 5000, "B1-03"  # the third is B1-3
        self.write_events(events)
        for _ in range(2):  # and it is known at the next start
            store = collect.EventStore()
            collect.DiskTail().sync(store)
            store.close()
        self.assertEqual(self.ids(), [e["id"][:1024] for e in events])
        self.assertEqual(aggregate.build(2026, now=at("2026-03-03 09:00:00"))["stats"]["prompts"]["count"], 4)

    def test_new_year_archives_and_late_events_go_to_their_own_year(self):
        old, late = self.prompt("2026-12-31 23:00:00"), self.prompt("2026-12-31 23:59:59")
        new = self.prompt("2027-01-01 00:00:01")
        store = collect.EventStore(now=lambda: at("2026-12-31 23:00:01"))
        store.add([old])
        store.now = lambda: at("2027-01-01 00:00:02")
        store.add([late, new])
        store.close()
        self.assertEqual(self.ids("events-2026.jsonl"), [old["id"], late["id"]])
        self.assertEqual(self.ids("events.jsonl"), [new["id"]])

    def test_a_line_nested_too_deeply_stops_nothing(self):
        deep = '{"usage":"assistant","a":' + "[" * 200000 + "\n"
        t = at("2026-03-02 09:00:00")
        self.write_events([self.prompt()], tail=deep)
        transcript = self.home / ".claude" / "projects" / "p" / "s1.jsonl"
        self.write(transcript, [{"type": "assistant", "timestamp": utc(t), "message": {
            "id": "m", "model": "x", "usage": {"output_tokens": 5}}}])
        transcript.write_text(deep + transcript.read_text())
        self.write(self.cmux / "codex-hook-sessions.json", [], tail=deep)
        self.write(self.data / "events.jsonl", [], tail=deep)
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        self.assertIn("B1-1", (self.data / "events.jsonl").read_text())
        self.assertEqual(sources.read_tokens({"s1"})["m"][3][1], 5)
        self.assertEqual(sources.read_hook_sessions(), [])
        out = aggregate.build(2026, now=t + 86400)
        self.assertEqual((out["stats"]["prompts"]["count"], out["warnings"]["malformed_lines"]), (1, 2))
        self.assertRaises(socketclient.Refused, socketclient.parse, deep.encode())

    def test_only_one_collector_at_a_time(self):
        store = collect.EventStore()
        self.assertRaises(collect.Busy, collect.EventStore)
        store.close()
        collect.EventStore().close()

    # Stream

    def test_stream_gap_is_filled_from_disk(self):
        fake = self.server(retained=2)
        events = [self.prompt() for _ in range(6)]
        self.write_events(events)
        self.write(self.data / "events.jsonl", events[:1])
        for e in events:
            fake.emit(e)
        self.spawn()
        self.wait(lambda: len(self.ids()) == 6 and fake.conns)
        live = self.prompt()
        fake.emit(live)
        self.wait(lambda: len(self.ids()) == 7)
        self.assertEqual(sorted(self.ids()), sorted(e["id"] for e in events + [live]))
        self.assertEqual(fake.asked[0], 1)  # resumed from the cursor

    def test_restart_of_cmux_with_sequence_starting_over(self):
        fake = self.server()
        first = [self.prompt() for _ in range(3)]
        for e in first:
            fake.emit(e)
        self.spawn()
        self.wait(lambda: len(self.ids()) == 3 and fake.conns)
        fake.boot, self.seq, fake.events = "B2", 0, []
        second = [self.prompt(boot="B2") for _ in range(2)]
        for e in second:
            fake.events.append(e)
        fake.drop()
        self.wait(lambda: len(self.ids()) == 5)
        self.assertEqual(self.ids(), [e["id"] for e in first + second])

    def test_refused_socket_follows_the_disk_log(self):
        self.server(refuse=True)
        a, b = self.prompt(), self.prompt()
        self.write_events([a])
        self.spawn()
        self.wait(lambda: len(self.ids()) == 1)
        with open(self.cmux / "events.jsonl", "a") as f:
            f.write(json.dumps(b) + "\n")
        self.wait(lambda: len(self.ids()) == 2)

    def test_killed_over_and_over_loses_and_duplicates_nothing(self):
        fake = self.server(retained=50)
        events = [self.prompt() for _ in range(3000)]
        log = open(self.cmux / "events.jsonl", "a")
        self.addCleanup(log.close)
        done = threading.Event()

        def produce():
            for e in events:
                log.write(json.dumps(e) + "\n")
                log.flush()
                fake.emit(e)
                time.sleep(0.0005)
            done.set()

        threading.Thread(target=produce, daemon=True).start()
        for delay in (0.15, 0.3, 0.2, 0.45, 0.25):
            proc = self.spawn()
            time.sleep(delay)
            proc.send_signal(signal.SIGKILL)
            proc.wait()
        done.wait(20)
        self.spawn()
        self.wait(lambda: len(self.ids()) >= 3000, 20)
        self.assertEqual(sorted(self.ids()), sorted(e["id"] for e in events))

    # Poller

    def poller(self, idle=0.0):
        p = collect.Poller()
        p.idle, p.slept = lambda: idle, lambda: 0.0
        return p

    def rows(self):
        return [json.loads(line) for line in (self.data / "workspaces.jsonl").read_text().splitlines()]

    def test_poller_writes_only_changes(self):
        fake = self.server()
        fake.windows = [("N1", True, "W1", [{"id": "W1", "title": "vim secret", "custom_title": None,
                                             "current_directory": "/work/alpha", "latest_submitted_message": "secret"}]),
                        ("N2", False, "W2", [{"id": "W2", "title": "x", "custom_title": "Beta",
                                              "current_directory": "/work/beta"}])]
        p = self.poller()
        t = at("2026-03-02 09:00:00")
        for i in range(4):
            p.tick(t + 45 * i)
        self.assertEqual(self.rows(), [{"t": utc(t), "state": "present", "open": [
            {"id": "W1", "name": "alpha", "folder": "/work/alpha"}, {"id": "W2", "name": "Beta", "folder": "/work/beta"}]}])

    def test_a_missing_answer_from_cmux_is_not_a_change(self):
        # Answers: A, none, A, none, B, then away without an answer, then B again, also for a poller that just started.
        a, b = [{"id": "W1", "name": "x", "folder": "/x"}], []
        none, p, t = None, self.poller(), at("2026-03-02 09:00:00")
        for i, (answer, idle) in enumerate(((a, 0), (none, 0), (a, 0), (none, 0), (b, 0), (none, 2000), (b, 2045), (b, 2090))):
            if i == 7:
                p = self.poller()
            p.idle = lambda: float(idle)
            with mock.patch.object(collect, "snapshot", lambda: answer):
                p.tick(t + 45 * i)
        self.assertEqual([(r["state"], r["open"]) for r in self.rows()],
                         [("present", a), ("present", b), ("away", none)])

    def test_only_a_change_of_workspaces_or_presence_is_saved(self):
        fake, p, t = self.server(), self.poller(), at("2026-03-02 09:00:00")

        def tick(front, idle=0.0, **names):
            nonlocal t
            t += 45
            fake.windows = [("N1", True, front, [{"id": i, "custom_title": name} for i, name in names.items()])]
            p.idle = lambda: idle
            p.tick(t)
            return len(self.rows())
        self.assertEqual([tick("W1", W1="a", W2="b"), tick("W2", W1="a", W2="b"), tick("W1", W1="a", W2="b"), tick(None, W1="a", W2="b")],
                         [1, 1, 1, 1])  # the workspace in front is no change
        self.assertEqual([tick("W1", W1="a", W2="b", W3="c"), tick("W1", W1="a", W2="b"), tick("W1", W1="a", W2="new")], [2, 3, 4])
        self.assertEqual([tick("W1", 2000.0, W1="a", W2="new"), tick("W1", W1="a", W2="new")], [5, 6])
        # Older rows also hold the workspace in front, which is ignored.
        self.write(self.data / "workspaces.jsonl", [{**r, "active": "W2"} for r in self.rows()])
        p = self.poller()
        self.assertEqual([tick("W1", W1="a", W2="new"), tick("W2", W1="a", W2="new"), tick("W1", W1="a")], [6, 6, 7])

    def test_a_new_order_of_workspaces_is_no_change(self):
        fake, p, t = self.server(), self.poller(), at("2026-03-02 09:00:00")

        def tick(*windows):
            nonlocal t
            t += 45
            fake.windows = [("N%d" % n, n == 0, None, [{"id": i, "custom_title": "x", "current_directory": folder} for i, folder in w])
                            for n, w in enumerate(windows)]
            p.tick(t)
            return len(self.rows())
        a, b, c = ("W1", "/a"), ("W2", "/b"), ("W3", "/a")  # two in one folder
        self.assertEqual([tick([a, b], [c]), tick([b, a], [c]), tick([c], [a, b]), tick([c, b, a])], [1, 1, 1, 1])
        self.assertEqual([tick([c, b, ("W1", "/moved")]), tick([b, ("W1", "/moved")]), tick([]), tick([]), tick([b])], [2, 3, 4, 4, 5])
        # An older poller saved the sidebar's order: one more row at most, then none.
        self.write(self.data / "workspaces.jsonl", [{"t": utc(t), "state": "present", "open": [
            {"id": i, "name": "x", "folder": folder} for i, folder in (c, a, b)]}])
        p = self.poller()
        self.assertEqual([tick([c, a, b]), tick([a, c, b]), tick([b, c, a])], [2, 2, 2])

    def test_a_used_day_without_a_change_of_workspaces_still_counts(self):
        self.server().windows = [("N1", True, "W1", [{"id": "W1", "custom_title": "a"}])]
        p = self.poller()
        for day in ("02", "03", "04"):
            for clock, idle in (("09:00:00", 0.0), ("09:00:45", 0.0), ("17:00:00", 2000.0)):
                p.idle = lambda: idle
                p.last_tick = p.last_tick and at("2026-03-%s %s" % (day, clock)) - 45  # it ran throughout
                p.tick(at("2026-03-%s %s" % (day, clock)))
        rows = [(at(r["t"][:-1] + "+00:00"), r) for r in self.rows()]
        self.assertNotIn("asleep", [r["state"] for _, r in rows])
        self.assertEqual(aggregate._peak([], rows)[::2], (1, 3))

    def test_a_lone_surrogate_is_saved_and_still_makes_a_deck(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", cwd="/work/x\ud800y")])
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        self.server().windows = [("N1", True, "W1", [{"id": "W1", "custom_title": "a\ud800b"}])]
        self.poller().tick(at("2026-03-02 09:00:00"))
        self.assertEqual(self.rows()[0]["open"][0]["name"], "a?b")
        self.assertIn("/work/x?y", (self.data / "events.jsonl").read_text())
        deck = subprocess.run([sys.executable, "-m", "cmux_wrapped", "--year", "2026", "--no-open"], capture_output=True,
                              env=dict(os.environ, PYTHONPATH=str(Path(__file__).parent.parent / "src")))
        self.assertEqual(deck.returncode, 0, deck.stderr)

    def test_poller_dates_away_from_the_last_touch(self):
        p = self.poller()
        t = at("2026-03-02 09:00:00")
        p.tick(t)
        p.idle = lambda: 901.0
        p.last_tick = t + 1000
        p.tick(t + 1001)
        self.assertEqual([(r["t"], r["state"]) for r in self.rows()],
                         [(utc(t), "present"), (utc(t + 100), "away")])

    def focus_after(self, checks, failing=None):
        """Focus seconds on a day with cmux in front from 10:00 to 18:00, given (seconds after 10:00, idle seconds,
        open workspaces) for each check. The check numbered `failing` meets a full disk."""
        start = at("2026-03-02 10:00:00")
        self.write_events(self.keyed(start, start + 8 * 3600))
        p = self.poller()
        for i, (after, idle, count) in enumerate(checks):
            p.idle = lambda: idle
            broken = mock.patch.object(collect.Log, "_append", side_effect=OSError(28, "No space left on device"))
            with mock.patch.object(collect, "snapshot", lambda: ([{"id": "W%d" % n} for n in range(count)], None)):
                if i == failing:
                    with broken:
                        self.assertRaises(OSError, p.tick, start + after)
                else:
                    p.tick(start + after)
        return aggregate.build(2026, now=at("2026-03-04 00:00:00"))["stats"].get("focus", {}).get("seconds")

    def test_away_is_saved_at_the_next_check_if_the_disk_was_full(self):
        # Last touch at 10:07:30, gone for good. Check 31 is the first past 15 idle minutes, and can't be saved.
        checks = [(k, max(0, k - 450), 1) for k in range(0, 7200, 45)]
        self.assertEqual(checks[31][1], 945)
        self.assertEqual(self.focus_after(checks, failing=31), 450)
        self.assertEqual([r["state"] for r in self.rows()], ["present", "away"])

    def test_sleep_is_saved_at_the_next_check_if_the_disk_was_full(self):
        # There 10:00-10:09, then five hours of sleep, then back for 405 s. The first check back can't be
        # saved, so being back counts from the second one: 540 + 360 s.
        checks = [(k, 0, 1) for k in range(0, 541, 45)] + [(18000 + k, 0, 1) for k in range(0, 406, 45)]
        self.assertEqual(self.focus_after(checks, failing=13), 540 + 360)
        self.assertEqual([r["state"] for r in self.rows()], ["present", "asleep", "present"])

    def test_a_workspace_opened_while_away_is_not_the_user(self):
        # Last touch at 10:05. An agent opens a workspace at 10:18, before 15 idle minutes are up. Focus: 5 min.
        checks = [(k, max(0, k - 300), 1 if k < 1080 else 2) for k in range(0, 3600, 45)]
        self.assertEqual(self.focus_after(checks), 300)
        self.assertEqual([r["state"] for r in self.rows()], ["present", "present", "away"])

    def test_sleep_starts_at_the_last_touch_even_after_a_restart(self):
        # Last touch at 10:05. The Mac sleeps after the check at 10:18, 13 idle minutes in. Focus: 5 min, whether the
        # same poller or a new one meets the user five hours later.
        checks = [(k, max(0, k - 300), 1) for k in range(0, 1081, 45)]
        self.assertEqual(self.focus_after(checks + [(18000, 0, 1)]), 300)
        shutil.rmtree(self.data)
        self.focus_after(checks)
        self.assertEqual(self.focus_after([(18000, 0, 1)]), 300)
        self.assertEqual(self.rows()[1]["touched"], utc(at("2026-03-02 10:05:00")))

    def test_an_hour_on_a_wrong_clock_is_unknown_and_costs_nothing_else(self):
        # There 10:00-12:00 and 14:00-15:00. From 10:30 to 11:30 the clock is 60 days off, with the user there or gone.
        # The last good check before that is at 10:29:15. Focus: 1755 s + 30 min + 1 h.
        for off in (60 * 86400, -60 * 86400):
            for gone in (False, True):
                shutil.rmtree(self.data, True)
                checks = [(k + off, k - 1800.0 if gone else 0.0, 1) if 1800 <= k < 5400 else
                          (k, max(0, k - 7200) if k < 14400 else 0, 1) for k in range(0, 18001, 45)]
                self.assertEqual(self.focus_after(checks), 1755 + 1800 + 3600, (off, gone))
                late = aggregate.build(2026, now=at("2026-12-01 00:00:00"))["stats"]["focus"]
                self.assertEqual(late["by_day"], {"2026-03-02": 1755 + 1800 + 3600})
                self.assertNotIn("slept", json.dumps(self.rows()))  # nothing says that the Mac slept

    def test_away_is_never_dated_ahead_of_now(self):
        # The last row has a date to come, and the file that says when the last check was is gone.
        t = at("2026-03-02 09:00:00")
        self.write(self.data / "workspaces.jsonl", [{"t": utc(t + 86400), "state": "present", "open": []}])
        self.poller(idle=1000.0).tick(t)
        self.assertEqual([(r["t"], r["state"]) for r in self.rows()][1:], [(utc(t), "away")])

    def test_reading_for_under_15_minutes_still_counts(self):
        # Idle for 14 minutes from 10:05, then back until 10:30, where the checks stop.
        checks = [(k, max(0, k - 300) if k < 1140 else 0, 1) for k in range(0, 1801, 45)]
        self.assertEqual(self.focus_after(checks), 1800)

    def test_nothing_is_claimed_while_idle_time_cannot_be_read(self):
        p = self.poller(idle=None)
        p.tick(at("2026-03-02 09:00:00"))
        self.assertEqual((self.data / "workspaces.jsonl").exists() or (self.data / "poller-state.json").exists(), False)
        # Readable 10:00-10:05, then not for an hour, then readable again: the hour isn't focus.
        checks = [(k, None if 300 < k < 3900 else 0, 1) for k in range(0, 4201, 60)]
        self.assertEqual(self.focus_after(checks), 300 + 300)

    def test_poller_marks_a_missed_stretch_asleep(self):
        t = at("2026-03-02 23:00:00")
        clock = mock.patch.object(collect.time, "monotonic", return_value=0.0)  # or the first scan's own time shows
        clock.start()
        self.addCleanup(clock.stop)
        self.poller().tick(t)
        for _ in range(2):  # killed and restarted right after waking: still one asleep row
            self.poller().tick(t + 8 * 3600)
        self.assertEqual([(r["t"], r["state"]) for r in self.rows()],
                         [(utc(t), "present"), (utc(t), "asleep"), (utc(t + 8 * 3600), "present")])

    def test_poller_says_when_a_missed_stretch_was_real_sleep(self):
        # Ten minutes are missed each time. The Mac slept for 9 of them, then for none (the clock was set, or
        # the poller hung), then slept again but with a poller that wasn't there before, so it can't know.
        t = at("2026-03-02 09:00:00")
        p = self.poller()
        p.tick(t)
        p.slept = lambda: 540.0
        p.tick(t + 600)
        p.tick(t + 1200)
        p = self.poller()
        p.slept = lambda: 1080.0
        p.tick(t + 1800)
        self.assertEqual([r.get("slept") for r in self.rows() if r["state"] == "asleep"], [True, None, None])

    def test_the_sleep_clock_ignores_awake_time(self):
        before = collect.slept_seconds()
        time.sleep(0.2)
        self.assertAlmostEqual(collect.slept_seconds(), before, delta=0.1)

    def test_poller_quiet_when_refused_but_still_knows_away(self):
        self.server(refuse=True)
        self.poller().tick(at("2026-03-02 09:00:00"))
        self.assertEqual(self.rows()[0]["open"], None)

    def test_install_and_the_readme_name_everything_that_is_saved(self):
        # Every kind of row a collector writes, with every field filled. A new field needs a word here, and in both lists.
        words = {
            "event names and times": "name category source occurred_at hook_event_name phase status kind t first last from to last_tick sessions_day",
            "ids (of sessions": "boot_id id seq workspace_id window_id surface_id session_id _opencode_request_id previous_workspace_id "
                                "item_id request_id session workspace",
            "workspace names": "open", "full folder paths": "cwd folder", "agent, model and tool names": "_source tool_name agent",
            "token counts": "messages", "how many tabs and workspaces were open": "tab_count workspace_count",
            "how long each prompt was": "message_length prompt_length", "typed or automatic": "automatic",
            "whether you approved or denied a request": "mode", "when you were at your Mac": "state", "when it slept": "slept",
            "when you last used the keyboard or mouse": "touched last_touch"}
        around = {"payload", "result", "decision", "params"}  # these only hold the others
        t = at("2026-03-02 09:00:00")
        full = {key: 1 if key in sanitize.NUMBERS else "x" for key in sanitize.ENVELOPE}
        full.update(occurred_at=utc(t), payload={
            **{key: 1 if key in sanitize.NUMBERS else "x" for key in sanitize.PAYLOAD}, "message_preview": "secret",
            "result": {"status": "x", "item_id": "x", "decision": {"kind": "x", "mode": "once"}}, "params": {"request_id": "x", "mode": "once"}})
        self.write_events([full])
        store = collect.EventStore()
        collect.DiskTail().sync(store)
        store.close()
        self.write(self.cmux / "codex-hook-sessions.json", [{"sessions": {"s": {
            "sessionId": "s", "workspaceId": "W1", "cwd": "/work/a", "startedAt": t, "updatedAt": t}}}])
        self.server().windows = [("N1", True, "W1", [{"id": "W1", "custom_title": "a", "current_directory": "/work/a"}])]
        p = self.poller()
        for later, idle, slept in ((0, 0.0, 0.0), (45, 2000.0, 0.0), (3600, 0.0, 3500.0)):
            p.idle, p.slept = lambda: idle, lambda: slept
            p.tick(t + later)
        saved = set()

        def fields(value):
            for item in value if isinstance(value, list) else value.values() if isinstance(value, dict) else ():
                fields(item)
            saved.update(value if isinstance(value, dict) else ())
        for name in ("events.jsonl", "workspaces.jsonl", "sessions.jsonl"):
            for line in (self.data / name).read_text().splitlines():
                fields(json.loads(line))
        fields(json.loads((self.data / "poller-state.json").read_text()))
        known = {key for keys in words.values() for key in keys.split()} | around
        self.assertEqual(saved - known, set())
        self.assertEqual(known - saved, {"from", "to"})  # gaps.jsonl, which has only these

        shown = io.StringIO()
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "temporary_copy", return_value=False), \
                mock.patch("sys.stdin.isatty", return_value=True), mock.patch("builtins.input", return_value="n"), \
                mock.patch.object(agents, "start") as start, contextlib.redirect_stdout(shown):
            cli.main(["install"])
        start.assert_not_called()
        listed = shown.getvalue().split("It stores, in")[1].split("It never stores")[0]
        readme = (Path(__file__).parent.parent / "README.md").read_text(encoding="utf-8")
        readme = readme[readme.index("- What the background collector saves"):readme.index("- The latest deck and its numbers")]
        for word in words:
            self.assertIn(word, listed)
            self.assertIn(word, readme)

    def test_sessions_saved_daily_and_only_when_changed(self):
        t = at("2026-03-02 09:00:00")
        self.write(self.cmux / "codex-hook-sessions.json", [
            {"version": 1, "sessions": {"s1": {"sessionId": "s1", "workspaceId": "W1", "cwd": "/work/alpha",
                                               "startedAt": t, "updatedAt": t + 60, "lastBody": "secret"}}}])
        p = self.poller()
        p.tick(t)
        p.tick(t + 45)
        p.tick(t + 86400)
        lines = (self.data / "sessions.jsonl").read_text().splitlines()
        self.assertEqual(len(lines), 1)
        row = json.loads(lines[0])
        self.assertEqual((row["agent"], row["workspace"], row["messages"]), ("codex", "W1", []))
        self.assertNotIn("secret", lines[0])

    def test_sessions_save_each_message_once(self):
        t = at("2026-03-02 09:00:00")
        self.write(self.cmux / "claude-hook-sessions.json", [
            {"sessions": {"s1": {"sessionId": "s1", "startedAt": t, "updatedAt": t}}}])
        message = lambda i: {"type": "assistant", "timestamp": utc(t), "message": {
            "id": "m%d" % i, "model": "x", "usage": {"output_tokens": 100}, "content": "secret"}}
        main = self.home / ".claude" / "projects" / "p" / "s1.jsonl"
        self.write(main, [message(1)])
        p = self.poller()
        p.tick(t)
        p.tick(t + 86400)  # nothing new, so no row
        self.write(main, [message(2)])  # m1's lines are gone, m2 is new
        p.tick(t + 2 * 86400)
        rows = [json.loads(line) for line in (self.data / "sessions.jsonl").read_text().splitlines()]
        self.assertEqual([[m[0] for m in r["messages"]] for r in rows], [["m1"], ["m2"]])
        self.assertNotIn("secret", json.dumps(rows))

    def test_a_token_day_is_local(self):
        self.write(self.home / ".claude" / "projects" / "p" / "s1.jsonl", [  # already 3 March in UTC
            {"type": "assistant", "timestamp": utc(at("2026-03-02 22:00:00")),
             "message": {"id": "m", "model": "x", "usage": {"output_tokens": 1}}}])
        self.assertEqual(sources.read_tokens({"s1"})["m"][1], "2026-03-02")

    def test_a_message_logged_in_parts_keeps_its_final_count(self):
        t = at("2026-03-02 09:00:00")
        self.write(self.home / ".claude" / "projects" / "p" / "s1.jsonl", [
            {"type": "assistant", "timestamp": utc(t), "message": {"id": "m", "model": "x", "usage": {"output_tokens": n}}}
            for n in (3, 40, 40)])
        self.assertEqual(sources.read_tokens({"s1"})["m"][3][1], 40)

    def test_an_error_reply_counts_as_refused(self):
        with self.assertRaises(socketclient.Refused):
            socketclient.parse(b'{"id": "x", "ok": false, "error": {"code": "denied"}}\n')

    def test_a_slow_daily_scan_is_not_sleep(self):
        t = at("2026-03-02 09:00:00")
        p = self.poller()
        clock = iter([0.0, 300.0])
        real = collect.time.monotonic
        collect.time.monotonic = lambda: next(clock, 300.0)
        self.addCleanup(setattr, collect.time, "monotonic", real)
        p.tick(t)
        p.tick(t + 345)
        self.assertEqual([r["state"] for r in self.rows()], ["present"])
