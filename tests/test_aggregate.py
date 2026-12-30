"""Every expected number below was worked out by hand; the comments show how."""

import json
import unittest

from cmux_wrapped import aggregate, sources
from cmux_wrapped.sanitize import clean_event
from tests.helpers import Home, at, utc


class AggregateTest(Home):
    def build(self, year=2026, month=None, **kw):
        return aggregate.build(year=year, month=month, now=at("2027-06-01 00:00:00"), **kw)

    # Focus

    def test_focus_joins_short_gaps_and_counts_only_key_time(self):
        self.write_events(
            self.keyed("2026-03-02 09:00:00", "2026-03-02 09:10:00")      # 10 min
            + self.keyed("2026-03-02 09:11:00", "2026-03-02 09:19:00")    # 8 min, 1 min gap: same block
            + self.keyed("2026-03-02 09:22:00", "2026-03-02 09:27:00"))   # 5 min, 3 min gap: new block
        s = self.build()["stats"]
        self.assertEqual(s["focus"]["seconds"], 23 * 60)
        self.assertEqual(s["longest_block"]["seconds"], 18 * 60)
        self.assertEqual(s["longest_block"]["start"], utc(at("2026-03-02 09:00:00")))
        self.assertEqual(s["longest_block"]["end"], utc(at("2026-03-02 09:19:00")))

    def test_agents_working_while_the_user_is_away_is_not_focus(self):
        # Key from 09:00 to 13:00. The last human event before the 4 h hole is the prompt
        # at 09:10. Agents run all morning. 10 min count; 09:10 to 13:00 does not.
        events = [self.event("2026-03-02 09:00:00", "window.keyed", ws="W1", win="N1", workspace_count=1),
                  self.event("2026-03-02 09:10:00", "workspace.prompt.submitted", ws="W1", message_length=5)]
        for minute in range(11, 60):
            events.append(self.hook("2026-03-02 09:%d:00" % minute, "PreToolUse", tool_name="Bash"))
        events.append(self.event("2026-03-02 13:00:00", "window.unkeyed", ws="W1", win="N1", workspace_count=1))
        self.write_events(events)
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 600)

    def test_what_cmux_does_by_itself_is_not_a_person(self):
        # Two Mondays 09:00-10:00 with a prompt every 10 minutes: 2 h. Then the window stays key from 22:00 to 08:00, with
        # one prompt at 22:01: 1 min. All night, a notification moves a workspace up or a command asks for the window.
        base = self.keyed("2026-03-02 22:00:00", "2026-03-03 08:00:00") + self.typed("2026-03-02 22:01:00")
        for day in ("02", "09"):
            base += self.keyed("2026-03-%s 09:00:00" % day, "2026-03-%s 10:00:00" % day)
            for minute in range(10, 60, 10):
                base += self.typed("2026-03-%s 09:%d:00" % (day, minute))
        self.write_events(base)
        quiet = self.build()["stats"]
        self.assertEqual((quiet["focus"]["seconds"], quiet["longest_block"]["seconds"]), (2 * 3600 + 60, 3600))
        self.assertIn("heatmap", quiet)
        for name in ("workspace.reordered", "window.focused"):
            with self.subTest(name):
                self.write_events(base + [self.event(at("2026-03-02 22:05:00") + 600 * i, name, ws="W1", win="N1") for i in range(59)])
                self.assertEqual(self.build()["stats"], quiet)

    def test_what_a_person_does_bridges_a_quiet_half_hour(self):
        # Key 09:00-09:30 and one event at 09:15. Without it the half hour is too long to count.
        for name, seconds in (("workspace.selected", 1800), ("workspace.prompt.submitted", 1800), ("surface.selected", 1800),
                              ("surface.focused", 1800), ("pane.focused", 1800), ("feed.item.resolved", 1800),
                              ("window.keyed", 1800), ("workspace.reordered", 0), ("window.focused", 0), ("notification.created", 0)):
            with self.subTest(name):
                self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:30:00")
                                  + [self.event("2026-03-02 09:15:00", name, ws="W1", win="N1")])
                self.assertEqual(self.build()["stats"].get("focus", {}).get("seconds", 0), seconds)

    def test_the_poller_beats_events_from_a_script(self):
        # Key 09:00-12:00 with a tab opened every 10 minutes. The poller saw the user leave at 10:00.
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 12:00:00")
                          + [self.event(at("2026-03-02 09:00:00") + 600 * i, "surface.selected", ws="W1") for i in range(1, 18)])
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 3 * 3600)
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 08:00:00")), "state": "present"}, {"t": utc(at("2026-03-02 10:00:00")), "state": "away"},
            {"t": utc(at("2026-03-02 13:00:00")), "state": "asleep"}])
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 3600)

    def test_exactly_fifteen_quiet_minutes_still_count(self):
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:15:00")
                          + self.keyed("2026-03-02 11:00:00", "2026-03-02 11:15:01"))
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 900)

    def test_restart_closes_a_window_left_key_at_the_last_event_of_that_boot(self):
        # Boot 1 dies with its window key; its last event is 09:05. Boot 2 starts at 09:12.
        self.write_events([
            self.event("2026-03-02 09:00:00", "window.keyed", "B1", "W1", "N1", workspace_count=1),
            self.event("2026-03-02 09:05:00", "workspace.selected", "B1", "W2", previous_workspace_id="W1"),
        ] + self.keyed("2026-03-02 09:12:00", "2026-03-02 09:14:00", boot="B2"))
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 5 * 60 + 2 * 60)

    def test_overnight_sleep_with_collector(self):
        # Key from 22:00 to 08:00. The poller saw the user until 22:30, then the Mac slept
        # until 07:50. Focus is 22:00-22:30 plus 07:50-08:00 = 40 min.
        self.write_events(self.keyed("2026-03-02 22:00:00", "2026-03-03 08:00:00"))
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 21:00:00")), "state": "present", "open": None, "active": None},
            {"t": utc(at("2026-03-02 22:30:00")), "state": "asleep"},
            {"t": utc(at("2026-03-03 07:50:00")), "state": "present", "open": None, "active": None},
            {"t": utc(at("2026-03-03 09:00:00")), "state": "asleep"},
        ])
        s = self.build()["stats"]
        self.assertEqual(s["focus"]["seconds"], 40 * 60)
        self.assertEqual(s["longest_block"]["seconds"], 30 * 60)

    def test_collector_away_beats_a_key_window(self):
        # Reading without typing for 40 min counts, because the poller saw activity.
        # Away from 10:00. 09:00-10:00 = 60 min.
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 12:00:00"))
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 08:00:00")), "state": "present"},
            {"t": utc(at("2026-03-02 10:00:00")), "state": "away"},
            {"t": utc(at("2026-03-02 13:00:00")), "state": "asleep"}])
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 3600)

    def test_midnight_splits_days_but_not_the_block(self):
        # The same quarter of an hour on 4 Mondays, and 5 minutes more on the first: enough for a heatmap and a busiest day.
        nights = [self.keyed("2026-03-%02d 23:50:00" % d, "2026-03-%02d 00:05:00" % (d + 1)) for d in (2, 9, 16, 23)]
        self.write_events(self.keyed("2026-03-02 12:00:00", "2026-03-02 12:05:00") + sum(nights, []))
        s = self.build()["stats"]
        self.assertEqual(s["longest_block"]["seconds"], 900)
        # 2 March 2026 is a Monday (0). Minutes land in Monday 23h and Tuesday 0h.
        self.assertEqual(s["heatmap"]["cells"][0][23], 4 * 600)
        self.assertEqual(s["heatmap"]["cells"][1][0], 4 * 300)
        self.assertEqual(s["busiest_day"]["day"], "2026-03-02")

    def test_year_boundary_is_local_midnight(self):
        self.write_events(self.keyed("2026-12-31 23:55:00", "2027-01-01 00:07:00")
                          + [self.event("2026-12-31 23:59:59", "workspace.prompt.submitted", ws="W1"),
                             self.event("2027-01-01 00:00:00", "workspace.prompt.submitted", ws="W1")])
        old, new = self.build(2026)["stats"], self.build(2027)["stats"]
        self.assertEqual((old["focus"]["seconds"], new["focus"]["seconds"]), (300, 420))
        self.assertEqual((old["prompts"]["count"], new["prompts"]["count"]), (1, 1))

    def test_month_filter(self):
        self.write_events([self.event("2026-02-28 12:00:00", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-03-01 00:00:00", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-03-31 23:59:59", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-04-01 00:00:00", "workspace.prompt.submitted", ws="W1")])
        self.assertEqual(self.build(month=3)["stats"]["prompts"]["count"], 2)

    def test_older_rows_for_the_workspace_in_front_change_nothing(self):
        # Present 09:00-10:00 and 11:00-12:00 on three days, with a window in front from 09:00 to 12:00: 6 h.
        # Alpha is open all day, beta from 09:30. Only alpha shows up in the events, so one workspace was used and two were
        # open. An older poller also saved a row for each switch between them.
        new, old, one = [], [], {"id": "W1", "name": "alpha", "folder": "/a"}
        two = [one, {"id": "W2", "name": "beta", "folder": "/b"}]
        for day in ("2026-03-02 ", "2026-03-03 ", "2026-03-04 "):
            for clock, row, switches in (
                    ("09:00:00", {"state": "present", "open": [one]}, 9), ("09:30:00", {"state": "present", "open": two}, 30),
                    ("10:00:00", {"state": "away", "open": two, "touched": utc(at(day + "10:00:00"))}, 0),
                    ("11:00:00", {"state": "present", "open": two}, 70), ("11:59:00", {"state": "present", "open": None}, 0),
                    ("12:00:00", {"state": "asleep", "slept": True}, 0)):
                t = at(day + clock)
                new.append({"t": utc(t), **row})
                old += [{"t": utc(t + 45 * i), **row, **({"active": "W%d" % (i % 2 + 1)} if "open" in row else {})}
                        for i in range(switches + 1)]
        self.write_events([e for day in ("2026-03-02 ", "2026-03-03 ", "2026-03-04 ") for e in (
            self.event(day + "09:00:00", "window.keyed", ws="W1", win="N1"), *self.typed(day + "09:05:00", 10),
            self.event(day + "12:00:00", "window.unkeyed", ws="W1", win="N1"))])
        built = []
        for rows in (new, old):
            self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", rows)
            built.append(self.build())
        self.assertEqual((len(new), len(old)), (18, 345))
        self.assertEqual(built[1], built[0])
        s = built[0]["stats"]
        self.assertEqual((s["focus"]["seconds"], s["peak_open"]["count"], s["workspaces"]["count"], s["personality"]["key"]),
                         (6 * 3600, 2, 1, "minimalist"))

    def test_a_workspace_that_was_only_open_was_not_worked_in(self):
        # Twelve used in November and left open all December, when one of them was used.
        used = [self.visit("2026-11-10 09:%02d:00" % i, "W%d" % i) for i in range(12)]
        self.write_events(used + [self.visit("2026-12-02 09:00:00", "W3")])
        for poller in (True, False):
            self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
                {"t": utc(at(day + " 09:00:00")), "state": "present", "open": [{"id": "W%d" % i, "name": "x", "folder": "/x"} for i in range(12)]}
                for day in ("2026-11-10", "2026-12-02")] if poller else [])
            counts = [(s["workspaces"]["count"], s.get("peak_open", {}).get("count"))
                      for s in (self.build(month=12)["stats"], self.build(month=11)["stats"], self.build()["stats"])]
            self.assertEqual(counts, [(1, 12), (12, 12), (12, 12)] if poller else [(1, None), (12, None), (12, None)])
        # Open all month and never used: no count of workspaces, and still a peak.
        self.write_events(used)
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-12-02 09:00:00")), "state": "present", "open": [{"id": "W1"}, {"id": "W2"}]}])
        s = self.build(month=12)["stats"]
        self.assertNotIn("workspaces", s)
        self.assertEqual(s["peak_open"]["count"], 2)

    def test_a_stretch_without_the_poller_still_uses_the_event_log(self):
        # The poller was off from 2 to 5 March, which reads as asleep. The user clearly was not: 10 min.
        self.write_events(self.keyed("2026-03-03 09:00:00", "2026-03-03 09:10:00"))
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 09:00:00")), "state": "present"},
            {"t": utc(at("2026-03-02 10:00:00")), "state": "asleep"},
            {"t": utc(at("2026-03-05 10:00:00")), "state": "present"}])
        self.assertEqual(self.build()["stats"]["focus"]["seconds"], 600)

    def test_typing_on_both_sides_of_a_short_sleep_is_not_focus_in_between(self):
        # Key 09:00-09:20. Last check 09:05:00, typing 09:05:20, sleep, typing 09:15:10, next check 09:15:30.
        # Known sleep: 5 min + 4.5 min. Without that word the poller may have been off, so the typing
        # proves another 9 min 50 s.
        self.write_events([self.event("2026-03-02 09:00:00", "window.keyed", ws="W1", win="N1", workspace_count=1),
                           self.event("2026-03-02 09:05:20", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-03-02 09:15:10", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-03-02 09:20:00", "window.unkeyed", ws="W1", win="N1", workspace_count=1)])
        for extra, seconds in (({"slept": True}, 570), ({}, 570 + 590)):
            self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
                {"t": utc(at("2026-03-02 08:00:00")), "state": "present"},
                {"t": utc(at("2026-03-02 09:05:00")), "state": "asleep", **extra},
                {"t": utc(at("2026-03-02 09:15:30")), "state": "present"},
                {"t": utc(at("2026-03-02 10:00:00")), "state": "asleep"}])
            self.assertEqual(self.build()["stats"]["focus"]["seconds"], seconds)

    def test_rows_saved_while_the_clock_ran_ahead_hide_no_focus(self):
        # An older poller, whose clock was two days ahead for a moment on 2 March, dated "away" to match. There 10:00-10:30
        # that day and 10:00-11:00 on the next two. The visits at 13:00 on the 3rd came while the poller saw nobody there.
        rows = [("02 10:00", "present"), ("02 10:30", "asleep"), ("04 10:30", "present"), ("04 10:30", "away", "02 12:00"),
                ("02 14:00", "asleep", "02 12:00"), ("03 10:00", "present"), ("03 11:00", "away", "03 11:00"),
                ("04 10:00", "present"), ("04 11:00", "away", "04 11:00")]
        when = lambda text: utc(at("2026-03-%s:00" % text))
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": when(t), "state": state, **({"touched": when(touched[0])} if touched else {})} for t, state, *touched in rows])
        self.write(self.home / ".cmux-wrapped" / "poller-state.json", [{"last_tick": when("04 14:00")}])
        self.write_events([e for d in (2, 3, 4) for e in self.keyed("2026-03-0%d 10:00:00" % d, "2026-03-0%d 14:00:00" % d)]
                          + [self.visit("2026-03-03 13:0%d:00" % i, "W1") for i in (0, 5)])
        self.assertEqual(self.build()["stats"]["focus"]["by_day"],
                         {"2026-03-02": 1800, "2026-03-03": 3600, "2026-03-04": 3600})

    def test_a_last_check_in_the_future_hides_no_focus(self):
        # Away since 09:00 by the last row, then an hour in front with typing every 5 minutes.
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 08:00:00")), "state": "present"}, {"t": utc(at("2026-03-02 09:00:00")), "state": "away"}])
        self.write_events([self.event("2026-03-02 10:00:00", "window.keyed", ws="W1", win="N1", workspace_count=1)]
                          + [self.visit("2026-03-02 10:%02d:00" % m, "W1") for m in range(0, 60, 5)]
                          + [self.event("2026-03-02 10:55:00", "window.unkeyed", ws="W1", win="N1", workspace_count=1)])
        state, now = self.home / ".cmux-wrapped" / "poller-state.json", at("2026-03-02 11:00:00")
        focus = lambda: aggregate.build(2026, now=now)["stats"].get("focus", {}).get("seconds")
        self.assertEqual(focus(), 3300)
        for tick, seconds in (("2027-01-15 12:00:00", 3300), ("2026-03-02 12:00:00", 3300),  # wrong clocks
                              ("2026-03-02 11:00:30", None), ("2026-03-02 10:59:00", None)):  # it checks while a deck is built, too
            self.write(state, [{"last_tick": utc(at(tick))}])
            self.assertEqual(focus(), seconds, tick)

    def test_too_little_focus_for_a_busiest_day(self):
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:00:15")
                          + self.keyed("2026-03-03 09:00:00", "2026-03-03 09:00:15"))
        s = self.build()["stats"]
        self.assertNotIn("focus", s)
        self.assertNotIn("busiest_day", s)

    # Reading

    def test_duplicates_half_line_and_unknown_events(self):
        events = [self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1"),
                  self.event("2026-03-02 09:01:00", "quantum.flux.changed", ws="W2", secret="hunter2")]
        self.write(self.cmux / "events.jsonl.1", events)
        self.write_events(events, tail='{"type":"event","boot_id":"B1","na')
        out = self.build()
        self.assertEqual(out["stats"]["prompts"]["count"], 1)
        self.assertEqual(out["stats"]["workspaces"]["count"], 2)
        self.assertEqual(out["warnings"]["malformed_lines"], 1)
        self.assertNotIn("hunter2", json.dumps(out))

    def test_wrongly_typed_fields_are_ignored(self):
        def broken(place, field, value):
            e = self.hook("2026-03-02 09:01:00", "UserPromptSubmit")
            (e if place == "event" else e["payload"])[field] = value
            return e
        events = [broken(*row) for row in (
            ("event", "boot_id", {"a": 1}), ("event", "seq", "9"), ("event", "seq", True), ("event", "workspace_id", 5),
            ("payload", "_source", 5), ("payload", "cwd", 5), ("payload", "session_id", ["s"]),
            ("payload", "hook_event_name", 5), ("payload", "tool_name", 5))]
        self.write_events(events + [dict(events[0], id="x", occurred_at=1e30)])
        self.write(self.cmux / "workstream.jsonl", [
            dict(self.item("2026-02-01 09:00:00", "userPrompt", {"a": 1}), sourceID=5, cwd=5)])
        self.write(self.cmux / "codex-hook-sessions.json", [{"sessions": {"s7": {
            "sessionId": {"a": 1}, "startedAt": at("2026-03-02 09:00:00"), "updatedAt": at("2026-03-02 09:01:00")}}}])
        self.transcript("s1.jsonl", [("2026-03-02 09:01:00", {"a": 1}, 3, 20)])
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 09:00:00")), "state": "present", "open": [{"id": {"a": 1}}]}])
        s = self.build()["stats"]
        # Eight hooks still say they are prompts, and the workstream has one more.
        self.assertEqual((s["prompts"]["count"], s["agents"]["tokens"]["output"]), (9, 20))
        self.assertIn("codex", [a["agent"] for a in s["agents"]["list"]])

    def test_same_seq_after_a_restart_is_a_different_event(self):
        self.seq = 0
        first = self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", "B1", "W1")
        self.seq = 0
        second = self.event("2026-03-02 10:00:00", "workspace.prompt.submitted", "B2", "W1")
        self.write_events([first, second])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 2)

    def test_collected_events_and_cmux_log_overlap(self):
        a, b, c = (self.event("2026-03-02 09:0%d:00" % i, "workspace.prompt.submitted", ws="W1") for i in range(3))
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", [a, b])
        self.write_events([b, c])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 3)

    # Workspaces

    def test_peak_adds_up_windows_and_forgets_closed_ones(self):
        # N1 has 4, N2 has 3: 7 open. N2 closes, N1 grows to 5: 5 open.
        self.write_events([
            self.event("2026-03-02 09:00:00", "window.keyed", ws="W1", win="N1", workspace_count=4),
            self.event("2026-03-02 09:01:00", "window.keyed", ws="W2", win="N2", workspace_count=3),
            self.event("2026-03-02 09:02:00", "window.closed", ws="W2", win="N2", workspace_count=3),
            self.event("2026-03-02 09:03:00", "window.keyed", ws="W1", win="N1", workspace_count=5)])
        s = self.build()["stats"]
        self.assertEqual(s["peak_open"]["count"], 7)
        self.assertEqual(s["peak_open"]["at"], utc(at("2026-03-02 09:01:00")))

    def test_peak_starts_over_when_cmux_restarts(self):
        # Boot 1 had 3 open and never logged its window closing. Boot 2 has 2: never 5.
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:05:00", win="N1", count=3)
                          + self.keyed("2026-03-02 10:00:00", "2026-03-02 10:05:00", win="N2", count=2, boot="B2"))
        self.assertEqual(self.build()["stats"]["peak_open"]["count"], 3)

    def test_a_late_event_from_a_closed_window_does_not_reopen_it(self):
        # N2 closes, then loses key status. N1 grows to 7. The peak is 7, not 7 + 3.
        self.write_events([
            self.event("2026-03-02 09:00:00", "window.keyed", ws="W1", win="N1", workspace_count=4),
            self.event("2026-03-02 09:01:00", "window.keyed", ws="W2", win="N2", workspace_count=3),
            self.event("2026-03-02 09:02:00", "window.closed", ws="W2", win="N2", workspace_count=3),
            self.event("2026-03-02 09:02:01", "window.unkeyed", ws="W2", win="N2", workspace_count=3),
            self.event("2026-03-02 09:03:00", "window.keyed", ws="W1", win="N1", workspace_count=7)])
        self.assertEqual(self.build()["stats"]["peak_open"]["count"], 7)

    def test_switches_skip_the_first_selection(self):
        self.write_events([
            self.event("2026-03-02 09:00:00", "workspace.selected", ws="W1"),
            self.event("2026-03-02 09:01:00", "workspace.selected", ws="W2", previous_workspace_id="W1"),
            self.event("2026-03-02 09:02:00", "workspace.selected", ws="W2", previous_workspace_id="W2"),
            self.event("2026-03-02 09:03:00", "workspace.selected", ws="W1", previous_workspace_id="W2")])
        self.assertEqual(self.build()["stats"]["switches"]["count"], 2)

    # Prompts and requests

    def test_a_prompt_logged_twice_counts_once(self):
        # Two prompts: one has both a hook and a workspace event, one only a hook.
        self.write_events([
            self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", prompt_length=40),
            self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", phase="completed"),
            self.event("2026-03-02 09:00:01", "workspace.prompt.submitted", ws="W1", message_length=40),
            self.hook("2026-03-02 09:00:20", "UserPromptSubmit", request="b", agent="codex", session="s2",
                      prompt_length=7)])
        s = self.build()["stats"]
        self.assertEqual(s["prompts"]["count"], 2)
        self.assertEqual(s["prompts"]["longest_characters"], 40)
        self.assertEqual({a["agent"]: a["prompts"] for a in s["agents"]["list"]}, {"claude": 1, "codex": 1})

    def item(self, when, kind, ident, body=None, status=None, session="s1", cwd="/work/alpha"):
        return {"id": ident, "workstreamId": "claude-" + session, "source": "claude", "kind": kind,
                "createdAt": utc(at(when)), "cwd": cwd, "payload": {kind: body or {}},
                "status": status or {"telemetry": {}}}

    def test_workstream_adds_only_history_from_before_the_event_log(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1")])
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-02-01 09:00:00", "userPrompt", "i1", {"text": "do not keep me"}),
            self.item("2026-03-02 09:00:00", "userPrompt", "i2", {"text": "nor me"})])
        out = self.build()
        self.assertEqual(out["stats"]["prompts"]["count"], 2)
        self.assertEqual(out["stats"]["prompts"]["from"], "2026-02-01")
        self.assertEqual(out["stats"]["workspaces"]["from"], "2026-03-02")
        self.assertNotIn("keep me", json.dumps(out))

    # Messages nobody typed

    AUTOMATIC = ("<agent-message from=x>", "<task-notification>", "<cross-session-message>", "[Cross-session idle notification]",
                 "Your claude.ai usage limit has reset. Continue the task")

    def sent(self, when, text, ws="W1", session="s1", **kw):
        """What cmux logs for one message: the workspace event, with the start of its text, then the hook without any."""
        return [self.event(when, "workspace.prompt.submitted", ws=ws, message_preview=text, message_length=len(text)),
                self.hook(when, "UserPromptSubmit", session, ws=ws, prompt_length=len(text), **kw)]

    def test_automatic_messages_are_neither_prompts_nor_presence(self):
        # Key 09:00-10:00. Typed: 09:05, with a pasted block. Automatic: every 8 minutes from 09:10, and on 3 March.
        # Focus is 09:00-09:05. The messages at 09:10-09:50 would have bridged the rest of the hour.
        typed = self.sent("2026-03-02 09:05:00", "<pasted_content>secret")
        auto = [r for i, text in enumerate(self.AUTOMATIC + self.AUTOMATIC[:1])
                for r in self.sent("2026-03-02 09:%d:00" % (8 * i + 10), " " * i + text + "secret", cwd="/work/robot")]
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 10:00:00") + typed + auto
                          + self.sent("2026-03-03 09:00:00", self.AUTOMATIC[0] * 9, cwd="/work/robot")
                          + [self.hook("2026-03-03 09:02:00", "Stop")])
        out = self.build()
        s = out["stats"]
        self.assertEqual(s["prompts"]["by_day"], {"2026-03-02": 1})
        self.assertEqual(s["prompts"]["longest_characters"], len("<pasted_content>secret"))
        self.assertEqual((s["streak"]["days"], s["prompts"]["count"], s["focus"]["seconds"]), (1, 1, 300))
        self.assertEqual(s["projects"]["list"], [{"name": "alpha", "count": 1}])
        self.assertEqual([a["prompts"] for a in s["agents"]["list"]], [1])
        # An agent that such a message woke still worked: 3 March, 2 minutes.
        self.assertEqual(s["agent_time"]["by_day"]["2026-03-03"], 120)
        self.assertNotIn("secret", json.dumps(out))

    def test_a_typed_message_about_the_usage_limit_counts(self):
        for text in ("It says: Your claude.ai usage limit has reset. Now what?", "Your claude.ai usage limit", "your limit"):
            self.write_events(self.sent("2026-03-02 09:00:00", text))
            self.assertEqual(self.build()["stats"]["prompts"]["count"], 1, text)

    def test_an_automatic_message_is_not_a_visit(self):
        self.write_events([self.visit("2026-03-02 09:00:00", "W1"), *self.sent("2026-03-03 09:00:00", self.AUTOMATIC[0]),
                           self.visit("2026-03-05 09:00:00", "W1")])
        self.assertEqual(self.build()["stats"]["neglected"]["seconds"], 72 * 3600)

    def test_a_typed_prompt_and_an_automatic_message_seconds_apart_stay_apart(self):
        # Both hooks come after both workspace events, in the other order, so only the lengths tell them apart.
        for first, second in ((self.AUTOMATIC[0], "typed"), ("typed", self.AUTOMATIC[0])):
            a, b = self.sent("2026-03-02 09:00:00", first), self.sent("2026-03-02 09:00:01", second, session="s2")
            a[1]["occurred_at"], b[1]["occurred_at"] = b[0]["occurred_at"], a[1]["occurred_at"]
            self.write_events([a[0], b[0], b[1], a[1]])
            s = self.build()["stats"]
            self.assertEqual((s["prompts"]["count"], s["prompts"]["longest_characters"]), (1, 5))
            who = "s2" if second == "typed" else "s1"
            hooks = aggregate._prompts(sorted(((at("2026-03-02 09:00:00"), clean_event(e)) for e in (a[0], b[0], b[1], a[1])),
                                              key=lambda p: p[0]), [], None)[0]
            self.assertEqual([p["session"] for p in hooks], [who])

    def test_an_automatic_message_without_a_hook_leaves_a_typed_prompts_hook_alone(self):
        self.write_events([self.sent("2026-03-02 09:00:00", self.AUTOMATIC[0])[0],
                           self.sent("2026-03-02 09:00:02", "typed")[1]])
        s = self.build()["stats"]
        self.assertEqual((s["prompts"]["count"], s["prompts"]["longest_characters"]), (1, 5))

    def saved_before(self, records):
        """As an older collector saved them: no text, and no word on whether anyone typed it."""
        out = [clean_event(r) for r in records]
        for r in out:
            r["payload"].pop("automatic", None)
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", out)

    def test_logs_saved_without_the_flag_ask_the_workstream(self):
        # In one session: an automatic message at 09:05:00.2 and a typed one at 09:05:00.8, the same second in the
        # workstream. In another session, a typed one that second. Then one message the workstream doesn't have.
        # Two typed on 2 March, and the unknown one counts.
        t = at("2026-03-02 09:05:00")
        self.saved_before(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:30:00")
                          + self.sent(t + .2, self.AUTOMATIC[0], cwd="/work/robot") + self.sent(t + .8, "typed")
                          + self.sent(t + .5, "typed too", "W2", "s2") + self.sent("2026-03-03 09:00:00", "unknown")
                          + self.sent("2026-03-04 09:00:00", self.AUTOMATIC[1]))
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-03-02 09:05:00", "userPrompt", "i1", {"text": self.AUTOMATIC[0]}),
            self.item("2026-03-02 09:05:00", "userPrompt", "i2", {"text": "typed"}),
            self.item("2026-03-02 09:05:00", "userPrompt", "i3", {"text": "typed too"}, session="s2"),
            self.item("2026-03-04 08:59:59", "userPrompt", "i4", {"text": self.AUTOMATIC[1]})])
        s = self.build()["stats"]
        self.assertEqual(s["prompts"]["by_day"], {"2026-03-02": 2, "2026-03-03": 1})
        self.assertEqual(s["projects"]["list"], [{"name": "alpha", "count": 3}])

    def test_logs_saved_without_the_flag_take_it_from_cmuxs_own_copy(self):
        # cmux still has the two prompts of 2 March, one of them automatic. The one from 1 March is only in our log.
        old = self.sent("2026-03-01 09:00:00", self.AUTOMATIC[0])
        new = self.sent("2026-03-02 09:00:00", self.AUTOMATIC[0]) + self.sent("2026-03-02 09:01:00", "typed")
        self.saved_before(old + new)
        self.write_events(new)
        self.assertEqual(self.build()["stats"]["prompts"]["by_day"], {"2026-03-01": 1, "2026-03-02": 1})

    def test_prompts_from_a_hole_in_the_event_log_come_from_the_workstream(self):
        # The log has the prompts at both edges of the hole, one with a session and one without. The workstream has
        # those (one a second early), two from inside the hole, an automatic one, and one the log should have had.
        a, b = at("2026-03-02 09:00:00") + .4, at("2026-03-06 09:00:00") + .1
        self.write_events([self.hook(a, "UserPromptSubmit"), self.event(b, "workspace.prompt.submitted", ws="W1")])
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": "damaged", "to": utc(b)}, {"from": utc(a)}, {"from": utc(a), "to": utc(b)}])
        self.write(self.cmux / "workstream.jsonl", [
            self.item(when, "userPrompt", "i%d" % i, {"text": text}) for i, (when, text) in enumerate((
                ("2026-03-02 09:00:01", "first edge"), ("2026-03-03 09:00:00", "in"), ("2026-03-05 09:00:00", "in"),
                ("2026-03-05 10:00:00", self.AUTOMATIC[0]), ("2026-03-06 08:59:59", "last edge"),
                ("2026-03-07 09:00:00", "after")))])
        by_day = {"2026-03-02": 1, "2026-03-03": 1, "2026-03-05": 1, "2026-03-06": 1}
        self.assertEqual(self.build()["stats"]["prompts"]["by_day"], by_day)
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 2)

    def test_a_hole_that_began_last_year_still_uses_the_workstream(self):
        self.write_events([self.hook("2025-12-20 09:00:00", "UserPromptSubmit"), self.hook("2026-01-20 09:00:00", "UserPromptSubmit")])
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": utc(at("2025-12-20 09:00:00")), "to": utc(at("2026-01-20 09:00:00"))}])
        self.write(self.cmux / "workstream.jsonl", [self.item("2026-01-10 09:00:00", "userPrompt", "i", {"text": "in"})])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 2)

    def test_a_hole_left_by_a_collector_that_was_turned_off_is_found(self):
        # Our log ends on 2 March and cmux's starts on the 7th. One prompt a day from the 1st to the 7th.
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", [self.hook("2026-03-02 09:00:00", "UserPromptSubmit", "s2")])
        self.write_events([self.hook("2026-03-07 09:00:00", "UserPromptSubmit", "s7")])
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-03-0%d 09:00:00" % d, "userPrompt", "i%d" % d, {"text": "x"}, session="s%d" % d)
            for d in range(1, 8)])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 7)

    def test_a_prompt_with_no_hook_takes_no_word_from_another_session(self):
        # Saved without the flag, and nothing says which session it belongs to, so it counts.
        self.saved_before([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1")])
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-03-02 09:00:00", "userPrompt", "i", {"text": self.AUTOMATIC[0]}, session="s2")])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 1)

    def test_automatic_history_from_before_the_event_log_is_left_out(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1")])
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-02-01 09:00:00", "userPrompt", "i%d" % i, {"text": text})
            for i, text in enumerate(self.AUTOMATIC + ("<pasted_content>", "typed"))])
        self.assertEqual(self.build()["stats"]["prompts"]["count"], 3)

    def test_requests_pair_with_their_answers(self):
        # Waits: 10 s (events), 30 s (reply event), 50 s (workstream). Median 30 s.
        # One more timed out: a request, but not an answer.
        ask = lambda when, rid, **kw: self.hook(when, "PermissionRequest", request=rid, tool_name="Bash", **kw)
        self.write_events([
            ask("2026-03-02 09:00:00", "a"),
            ask("2026-03-02 09:00:10", "a", phase="completed",
                result={"status": "resolved", "decision": {"kind": "permission", "mode": "once"}}),
            ask("2026-03-02 09:01:00", "b"),
            self.event("2026-03-02 09:01:30", "feed.item.resolved",
                       method="feed.permission.reply", params={"request_id": "b", "mode": "deny"}),
            ask("2026-03-02 09:02:00", "c"),
            ask("2026-03-02 09:03:55", "c", phase="completed", result={"status": "timed_out"})])
        body = {"requestId": "d"}
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-03-02 09:05:00", "question", "q", body, {"pending": {}}),
            self.item("2026-03-02 09:05:00", "question", "q", body,
                      {"resolved": {"_0": {}, "at": utc(at("2026-03-02 09:05:50"))}})])
        r = self.build()["stats"]["requests"]
        self.assertEqual((r["count"], r["answered"], r["median_seconds"]), (4, 3, 30))
        self.assertEqual(r["kinds"], {"permission": 3, "question": 1})

    def test_all_timed_out_has_no_response_time(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "PermissionRequest", request="a"),
                           self.hook("2026-03-02 09:01:55", "PermissionRequest", request="a", phase="completed",
                                     result={"status": "timed_out"})])
        r = self.build()["stats"]["requests"]
        self.assertEqual((r["count"], r["answered"]), (1, 0))
        self.assertNotIn("median_seconds", r)

    def test_approvals_and_denials_come_only_from_logged_decisions(self):
        # Approved: a (always, completed hook) and e (autoAccept, workstream). Denied: b (reply event), c (plan
        # sent back with a reason, hook) and d (the same in the workstream). Neither: f timed out, g is a question.
        done = lambda rid, hook, **decision: self.hook("2026-03-02 09:00:05", hook, request=rid, phase="completed",
                                                       result={"status": "resolved", "decision": decision})
        self.write_events(
            [self.hook("2026-03-02 09:00:00", hook, request=rid) for rid, hook in
             (("a", "PermissionRequest"), ("b", "PermissionRequest"), ("c", "ExitPlanMode"),
              ("f", "PermissionRequest"), ("g", "AskUserQuestion"))]
            + [done("a", "PermissionRequest", kind="permission", mode="always"),
               done("c", "ExitPlanMode", kind="exit_plan", mode="manual", feedback="secret reason"),
               done("g", "AskUserQuestion", kind="question", selections=["secret choice"]),
               self.hook("2026-03-02 09:01:55", "PermissionRequest", request="f", phase="completed",
                         result={"status": "timed_out"}),
               self.event("2026-03-02 09:00:05", "feed.item.resolved", method="feed.permission.reply",
                          params={"request_id": "b", "mode": "deny"})])
        when = utc(at("2026-03-02 09:06:00"))
        self.write(self.cmux / "workstream.jsonl", [
            self.item("2026-03-02 09:05:00", "exitPlan", "i1", {"requestId": "d"}, {"resolved": {
                "_0": {"exitPlan": {"_0": "manual", "feedback": "secret reason"}}, "at": when}}),
            self.item("2026-03-02 09:05:00", "exitPlan", "i2", {"requestId": "e"}, {"resolved": {
                "_0": {"exitPlan": {"_0": "autoAccept"}}, "at": when}})])
        out = self.build()
        r = out["stats"]["requests"]
        self.assertEqual((r["count"], r["answered"], r["approved"], r["denied"]), (7, 6, 2, 3))
        self.assertNotIn("secret", json.dumps(out))

    def test_no_logged_decision_means_no_approval_counts(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "PermissionRequest", request="a")])
        self.assertNotIn("approved", self.build()["stats"]["requests"])

    def test_a_denial_reason_is_dropped_before_anything_is_saved(self):
        for field in ({"result": {"status": "resolved", "decision": {"mode": "manual", "feedback": "secret"}}},
                      {"params": {"mode": "manual", "feedback": "secret"}}):
            kept = json.dumps(clean_event(self.event("2026-03-02 09:00:00", "feed.item.resolved", **field)))
            self.assertNotIn("secret", kept)
            self.assertIn('"mode": "deny"', kept)

    def test_a_mode_that_is_not_one_word_is_dropped(self):
        def modes(mode, **more):
            decision = {"mode": mode, **more}
            kept = clean_event(self.event("2026-03-02 09:00:00", "feed.item.resolved", params={"request_id": "q", **decision},
                                          result={"status": "resolved", "decision": decision}))["payload"]
            return [kept["params"].get("mode"), kept["result"].get("decision", {}).get("mode")]
        for mode in ("bypassPermissions", "allow_once", "accept-edits", "x" * 32):
            self.assertEqual(modes(mode), [mode] * 2)
        for mode in ("my secret answer", "secret!", "secret\n", "\u00e9t\u00e9", "", "x" * 33):
            self.assertEqual(modes(mode), [None] * 2)
        self.assertEqual(modes("my secret answer", feedback="no"), ["deny"] * 2)  # still known to be a no
        self.write(self.cmux / "workstream.jsonl", [self.item("2026-03-02 09:05:00", "exitPlan", "i", {"requestId": "d"}, {
            "resolved": {"_0": {"exitPlan": {"_0": "my secret answer"}}, "at": utc(at("2026-03-02 09:06:00"))}})])
        self.assertIsNone(sources.read_workstream(sources.Warnings())[0]["mode"])

    # Neglected workspaces

    def visit(self, when, ws, name="workspace.selected", **payload):
        return self.event(when, name, ws=ws, **payload)

    def test_neglect_runs_between_two_logged_visits(self):
        # W1: 2 March 09:00 to 5 March 10:00 is 73 h; the agent working there on the 4th is no visit.
        # W2: one day. W3 was seen on 1 March and never again, so nothing is known about it.
        self.write_events([
            self.visit("2026-03-01 09:00:00", "W3"), self.visit("2026-03-02 09:00:00", "W1", cwd="/work/alpha"),
            self.visit("2026-03-02 09:00:00", "W2"), self.visit("2026-03-03 09:00:00", "W2"),
            self.hook("2026-03-04 09:00:00", "Stop", ws="W1"),
            self.visit("2026-03-05 10:00:00", "W1", "workspace.prompt.submitted"),
            self.visit("2026-03-30 09:00:00", "W4")])
        n = self.build()["stats"]["neglected"]
        self.assertEqual((n["seconds"], n["closed"], n["name"]), (73 * 3600, False, "alpha"))
        self.assertEqual((n["start"], n["end"]), (utc(at("2026-03-02 09:00:00")), utc(at("2026-03-05 10:00:00"))))

    def test_neglect_can_end_with_the_workspace_closing_and_goes_no_further(self):
        # Closed after 48 h. The same id opened again 10 days later doesn't stretch that.
        self.write_events([self.visit("2026-03-02 09:00:00", "W1"),
                           self.visit("2026-03-04 09:00:00", "W1", "workspace.closed"),
                           self.visit("2026-03-14 09:00:00", "W1")])
        n = self.build()["stats"]["neglected"]
        self.assertEqual((n["seconds"], n["closed"]), (48 * 3600, True))
        self.assertNotIn("name", n)

    def test_a_workspace_never_seen_again_is_not_called_neglected(self):
        self.write_events([self.visit("2026-03-02 09:00:00", "W1"), self.visit("2026-03-20 09:00:00", "W2")])
        self.assertNotIn("neglected", self.build()["stats"])

    def test_neglect_is_not_claimed_across_a_hole_in_the_log(self):
        self.write_events([self.visit("2026-03-02 09:00:00", "W1"), self.visit("2026-03-09 09:00:00", "W1")])
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": utc(at("2026-03-03 09:00:00")), "to": utc(at("2026-03-04 09:00:00"))}])
        self.assertNotIn("neglected", self.build()["stats"])

    def test_a_collector_that_was_turned_off_leaves_a_hole_like_any_other(self):
        # Our log ends on 2 March and cmux's starts on the 12th. W1 was seen at both ends. W2 went unseen for a day
        # after that. The hole shows once, whether or not a collector noted it too.
        own = [self.visit("2026-03-02 09:00:00", "W1"), self.hook("2026-03-02 09:01:00", "Stop")]
        cmux = [self.visit("2026-03-12 09:00:00", "W1"), self.visit("2026-03-12 09:00:00", "W2"),
                self.visit("2026-03-13 09:00:00", "W2")]
        gap = {"from": own[1]["occurred_at"], "to": cmux[0]["occurred_at"]}
        # An event from a clock that ran ahead isn't the end of our log.
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", own + [self.hook("2028-01-01 09:00:00", "Stop")])
        self.write_events(cmux)
        for noted in ([], [gap]):
            self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", noted)
            out = self.build()
            self.assertEqual((out["gaps"], out["stats"]["neglected"]["seconds"]), ([gap], 86400))

    def test_a_collector_that_kept_up_left_no_hole(self):
        # cmux's log has rotated: it starts with an event that ours has too.
        a, b, c = (self.visit("2026-03-0%d 09:00:00" % d, "W1") for d in (2, 5, 6))
        self.write_events([b, c])
        for own in ([a, b], [a, b, c]):
            self.write(self.home / ".cmux-wrapped" / "events.jsonl", own)
            out = self.build()
            self.assertEqual((out["gaps"], out["stats"]["neglected"]["seconds"]), ([], 72 * 3600))

    def test_a_hole_shows_in_every_month_it_reaches_into(self):
        self.write_events([self.visit("2026-0%d-15 09:00:00" % m, "W1") for m in range(1, 6)])
        hole = {"from": utc(at("2026-02-20 09:00:00")), "to": utc(at("2026-04-01 00:00:00"))}
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [hole])
        self.assertEqual([self.build(month=m)["gaps"] for m in range(1, 5)], [[], [hole], [hole], []])

    def test_neglect_at_the_edges_of_a_hole(self):
        # The hole begins with the visit on the 3rd and ends with the one on the 6th, so only those three days are unknown.
        self.write_events([self.visit("2026-03-%s 09:00:00" % d, "W1") for d in ("01", "03", "06", "07")])
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": utc(at("2026-03-03 09:00:00")), "to": utc(at("2026-03-06 09:00:00"))}])
        n = self.build()["stats"]["neglected"]
        self.assertEqual((n["seconds"], n["end"]), (48 * 3600, utc(at("2026-03-03 09:00:00"))))

    def test_neglected_name_prefers_the_snapshot_and_can_be_hidden(self):
        self.write_events([self.visit("2026-03-02 09:00:00", "W1", cwd="/work/alphasecret"),
                           self.visit("2026-03-05 09:00:00", "W1", cwd="/work/alphasecret")])
        self.assertEqual(self.build()["stats"]["neglected"]["name"], "alphasecret")
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at("2026-03-02 09:00:00")), "state": "present", "active": "W1",
             "open": [{"id": "W1", "name": "namesecret", "folder": "/work/alphasecret"}]}])
        self.assertEqual(self.build()["stats"]["neglected"]["name"], "namesecret")
        shared = self.build(hide_names=True)
        self.assertEqual(shared["stats"]["neglected"]["name"], "Workspace A")
        self.assertNotIn("secret", json.dumps(shared))

    # Agents, tokens, projects

    def transcript(self, name, rows):
        self.write(self.home / ".claude" / "projects" / "-work-alpha" / name, [
            {"type": "assistant", "timestamp": utc(at(when)), "uuid": "u%d" % i,
             "message": {"id": mid, "model": "claude-test-1", "content": [{"type": "text", "text": "private"}],
                         "usage": {"input_tokens": n, "output_tokens": out, "cache_read_input_tokens": 100,
                                   "cache_creation_input_tokens": 5}}}
            for i, (when, mid, n, out) in enumerate(rows)])

    def test_tokens_count_each_message_once_and_only_cmux_sessions(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "SessionStart", session="s1")])
        self.transcript("s1.jsonl", [("2026-03-02 09:01:00", "m1", 3, 20), ("2026-03-02 09:01:00", "m1", 3, 20),
                                     ("2025-12-31 09:01:00", "m0", 9, 999)])
        self.transcript("s1/subagents/agent-x.jsonl", [("2026-03-02 09:02:00", "m2", 4, 30)])
        self.transcript("stranger.jsonl", [("2026-03-02 09:02:00", "m3", 1000, 1000)])
        t = self.build()["stats"]["agents"]["tokens"]
        # Output 20 + 30, input 3 + 4, two messages of cache.
        self.assertEqual((t["output"], t["input"], t["cache_read"], t["cache_write"]), (50, 7, 200, 10))
        self.assertEqual(t["models"], [{"model": "claude-test-1", "output": 50}])

    def test_saved_sessions_outlive_the_transcript(self):
        self.write(self.home / ".cmux-wrapped" / "sessions.jsonl", [
            {"t": utc(at("2026-03-02 10:00:00")), "session": "s9", "agent": "claude", "workspace": "W1",
             "folder": "/work/alpha", "first": at("2026-03-02 09:00:00"), "last": at("2026-03-02 09:30:00"),
             "messages": [["m1", "2026-03-02", "claude-test-1", 1, 70, 0, 0]]},
            {"t": utc(at("2026-03-03 10:00:00")), "session": "s9", "agent": "claude", "workspace": "W1",
             "folder": "/work/alpha", "first": at("2026-03-02 09:00:00"), "last": at("2026-03-02 09:30:00"),
             "messages": [["m2", "2026-03-02", "claude-test-1", 1, 20, 0, 0]]}])
        a = self.build()["stats"]["agents"]
        self.assertEqual((a["sessions"], a["tokens"]["output"]), (1, 90))

    def test_a_resumed_session_does_not_count_its_old_messages_again(self):
        # zz was saved with m1 (100). It was resumed as aa, whose transcript copies m1 and adds m2 (100).
        self.write(self.home / ".cmux-wrapped" / "sessions.jsonl", [
            {"t": utc(at("2026-03-02 10:00:00")), "session": "zz", "agent": "claude",
             "first": at("2026-03-02 09:00:00"), "last": at("2026-03-02 09:30:00"),
             "messages": [["m1", "2026-03-02", "claude-test-1", 0, 100, 0, 0]]}])
        self.write_events([self.hook("2026-03-02 11:00:00", "SessionStart", session="aa")])
        self.transcript("aa.jsonl", [("2026-03-02 09:01:00", "m1", 0, 100), ("2026-03-02 11:01:00", "m2", 0, 100)])
        self.assertEqual(self.build()["stats"]["agents"]["tokens"]["output"], 200)

    def test_two_agents_with_the_same_session_id_are_two_sessions(self):
        self.write_events([self.hook("2026-03-02 09:0%d:00" % i, "UserPromptSubmit", agent=agent, session="1")
                           for i, agent in enumerate(("claude", "codex"))])
        self.transcript("1.jsonl", [("2026-03-02 09:01:00", "m1", 3, 20)])
        a = self.build()["stats"]["agents"]
        self.assertEqual(a["sessions"], 2)
        self.assertEqual({x["agent"]: x["sessions"] for x in a["list"]}, {"claude": 1, "codex": 1})
        self.assertEqual(a["tokens"]["output"], 20)

    def test_a_session_whose_agent_is_missing_in_one_log_is_one_session(self):
        # The event has no agent, the hook file knows it. The other session's agent is never learned.
        self.write_events([self.event("2026-03-02 09:0%d:00" % i, "agent.hook.Stop", session_id=session)
                           for i, session in enumerate(("s1", "s2"))])
        t = at("2026-03-02 09:05:00")
        self.write(self.cmux / "codex-hook-sessions.json", [
            {"sessions": {"s1": {"sessionId": "s1", "startedAt": t, "updatedAt": t}}}])
        a = self.build()["stats"]["agents"]
        self.assertEqual({x["agent"]: x["sessions"] for x in a["list"]}, {"codex": 1, "unknown": 1})

    def test_no_claude_code(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", agent="codex", request="a")])
        a = self.build()["stats"]["agents"]
        self.assertEqual([x["agent"] for x in a["list"]], ["codex"])
        self.assertNotIn("tokens", a)

    def test_projects_group_by_repository(self):
        repo = self.home / "code" / "beta"
        (repo / ".git").mkdir(parents=True)
        (repo / "src").mkdir()
        self.write_events([
            self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd=str(repo)),
            self.hook("2026-03-02 09:01:00", "UserPromptSubmit", request="b", cwd=str(repo / "src")),
            self.hook("2026-03-02 09:02:00", "UserPromptSubmit", request="c", cwd="/work/alpha"),
            self.hook("2026-03-02 09:03:00", "UserPromptSubmit", request="d", cwd=str(self.home))])
        p = self.build()["stats"]["projects"]
        self.assertEqual([(x["name"], x["count"]) for x in p["list"]],
                         [("beta", 2), ("alpha", 1), ("Home folder", 1)])

    def test_worktrees_belong_to_their_repository(self):
        repo, tree = self.home / "code" / "beta", self.home / "code" / "beta-wt1"
        (repo / ".git" / "worktrees" / "wt1").mkdir(parents=True)
        tree.mkdir()
        (tree / ".git").write_text("gitdir: %s/.git/worktrees/wt1\n" % repo)
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd=str(repo)),
                           self.hook("2026-03-02 09:01:00", "UserPromptSubmit", request="b", cwd=str(tree))])
        self.assertEqual(self.build()["stats"]["projects"]["list"], [{"name": "beta", "count": 2}])

    def test_unreachable_project_folders(self):
        locked = self.home / "locked"
        (locked / "proj").mkdir(parents=True)
        locked.chmod(0)
        self.addCleanup(locked.chmod, 0o700)
        self.write_events([
            self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd=str(locked / "proj")),
            self.hook("2026-03-02 09:01:00", "UserPromptSubmit", request="b", cwd="/x/" + "y" * 900)])
        self.assertEqual(self.build()["stats"]["projects"]["list"][0]["name"], "proj")

    def test_hide_names_removes_names(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd="/work/topsecret")])
        text = json.dumps(self.build(hide_names=True))
        self.assertNotIn("topsecret", text)
        self.assertIn("Project A", text)

    # Range

    def test_shows_the_real_range(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1"),
                           self.event("2026-03-05 09:00:00", "workspace.prompt.submitted", ws="W1")])
        self.assertEqual(self.build()["range"], {"from": "2026-03-02", "to": "2026-03-05", "days": 4})

    def test_times_in_the_future_are_ignored(self):
        # It is 5 March, 12:00. Real: 2 March, and a clock 30 minutes ahead. Everything else is
        # hours or days ahead, in every log.
        now, late = at("2026-03-05 12:00:00"), "2026-03-09 09:00:00"
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:10:00")
                          + [self.hook("2026-03-05 12:30:00", "UserPromptSubmit"), self.hook(late, "UserPromptSubmit"),
                             self.hook("2026-03-05 14:00:00", "UserPromptSubmit"),
                             self.event(late, "workspace.selected", ws="W9")])
        self.write(self.cmux / "workstream.jsonl", [self.item(late, "question", "i", {"requestId": "d"}),
                                                    self.item(late, "userPrompt", "j", {"text": "x"}, session="s8")])
        self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl", [
            {"t": utc(at(late)), "state": "present", "open": [{"id": "W8"}]}])
        self.transcript("s1.jsonl", [("2026-03-02 09:01:00", "m1", 3, 20), (late, "m2", 3, 20)])
        out = aggregate.build(2026, now=now)
        self.assertEqual(out["range"], {"from": "2026-03-02", "to": "2026-03-05", "days": 4})
        s = out["stats"]
        self.assertEqual((s["prompts"]["count"], s["workspaces"]["count"], s["agents"]["tokens"]["output"]), (1, 1, 20))
        self.assertNotIn("requests", s)
        self.write_events([self.event(late, "workspace.selected", ws="W9")])
        self.assertFalse(aggregate.build(2026, now=now)["sources"]["event_log"])

    def test_nothing_in_range(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.prompt.submitted", ws="W1")])
        self.assertIsNone(self.build(2020)["range"])


if __name__ == "__main__":
    unittest.main()
