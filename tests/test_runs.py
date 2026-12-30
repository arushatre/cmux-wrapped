"""Agent runs and the stats built on them. Every expected number was worked out by hand."""

import random
import time
import unittest
from collections import defaultdict

from cmux_wrapped import aggregate
from tests.helpers import Home, at, utc

DAY = "2026-03-02 "


class RunsTest(Home):
    def stats(self, records, **kw):
        self.write_events(records)
        return aggregate.build(year=2026, now=at("2027-06-01 00:00:00"), **kw)["stats"]

    def h(self, clock, hook, session="s1", **kw):
        return self.hook(DAY + clock, hook, session, **kw)

    def test_each_hook_counts_once_though_cmux_logs_it_twice(self):
        both = [self.h(clock, hook, phase=phase, request=clock, tool_name="Bash" if hook == "PreToolUse" else None)
                for clock, hook in (("09:00:00", "UserPromptSubmit"), ("09:01:00", "PreToolUse"), ("09:05:00", "Stop"))
                for phase in ("received", "completed")]
        s = self.stats(both)
        self.assertEqual((s["agent_time"]["seconds"], s["agent_time"]["runs"]), (300, 1))
        self.assertEqual(s["tools"]["count"], 1)

    def test_a_prompt_sent_mid_run_joins_it_and_background_work_starts_a_new_one(self):
        # 09:00-09:06 is one run (6 min) despite the prompt at 09:03. The tool call at 09:20, with no
        # prompt, starts a second run that ends at 09:22 (2 min). The lone Stop at 09:30 is nothing.
        s = self.stats([self.h("09:00:00", "UserPromptSubmit"), self.h("09:03:00", "UserPromptSubmit"),
                        self.h("09:06:00", "Stop"), self.h("09:20:00", "PreToolUse", tool_name="Read"),
                        self.h("09:22:00", "Stop"), self.h("09:30:00", "Stop")])
        self.assertEqual((s["agent_time"]["seconds"], s["agent_time"]["runs"]), (8 * 60, 2))
        self.assertEqual((s["longest_run"]["seconds"], s["longest_run"]["start"], s["longest_run"]["agent"]),
                         (360, utc(at(DAY + "09:00:00")), "claude"))

    def test_quiet_over_ten_minutes_ends_a_run_at_its_last_sign_of_life(self):
        # Exactly 10 quiet minutes (09:00 to 09:10) still count. The next silence is 10 min 1 s, so
        # that run ends at 09:10 and the Stop at 09:20:01 belongs to nothing. Second run: 1 min.
        s = self.stats([self.h("09:00:00", "UserPromptSubmit"), self.h("09:10:00", "PreToolUse", tool_name="Bash"),
                        self.h("09:20:01", "Stop"), self.h("11:00:00", "UserPromptSubmit"), self.h("11:01:00", "Stop")])
        self.assertEqual((s["agent_time"]["seconds"], s["agent_time"]["runs"]), (11 * 60, 2))

    def test_an_agent_whose_finishes_are_not_logged_is_left_out(self):
        s = self.stats([self.h("09:00:00", "UserPromptSubmit", agent="mute"), self.h("09:05:00", "PreToolUse", agent="mute"),
                        self.h("09:00:00", "UserPromptSubmit"), self.h("09:02:00", "Stop")])
        self.assertEqual(s["agent_time"]["seconds"], 120)

    def test_the_end_of_a_session_ends_a_run_at_its_last_activity(self):
        # s1 works 09:00-09:02 and its terminal is closed at 09:08: 2 min, and the tool call after that is a new run of
        # 1 min. s2 finishes properly, 3 min. Without that, half of these runs would have no logged finish.
        s = self.stats([self.h("09:00:00", "UserPromptSubmit"), self.h("09:02:00", "PreToolUse", tool_name="Bash"),
                        self.h("09:08:00", "SessionEnd"), self.h("09:09:00", "PreToolUse", tool_name="Bash"),
                        self.h("09:10:00", "Stop"), self.h("09:00:00", "UserPromptSubmit", "s2"), self.h("09:03:00", "Stop", "s2")])
        self.assertEqual((s["agent_time"]["seconds"], s["agent_time"]["runs"]), (6 * 60, 3))

    def test_most_at_once_ignores_runs_that_only_touch(self):
        # s1 09:00-09:10, s2 09:05-09:15, s3 09:10-09:20: never more than 2, first at 09:05.
        s = self.stats([self.h("09:00:00", "UserPromptSubmit"), self.h("09:10:00", "Stop"),
                        self.h("09:05:00", "UserPromptSubmit", "s2"), self.h("09:15:00", "Stop", "s2"),
                        self.h("09:10:00", "UserPromptSubmit", "s3"), self.h("09:20:00", "Stop", "s3")])
        self.assertEqual((s["agents_at_once"]["count"], s["agents_at_once"]["at"]), (2, utc(at(DAY + "09:05:00"))))
        self.assertEqual(s["agent_time"]["seconds"], 30 * 60)

    def test_unattended_is_agent_time_without_cmux_in_front(self):
        # The agent runs 09:00-09:10. cmux is in front 09:00-09:04, so 6 of the 10 minutes are unattended.
        s = self.stats(self.keyed(DAY + "09:00:00", DAY + "09:04:00")
                       + [self.h("09:00:00", "UserPromptSubmit"), self.h("09:10:00", "Stop")])
        self.assertEqual((s["unattended"]["seconds"], s["unattended"]["of"]), (360, 600))

    def test_time_outside_the_front_spans(self):
        front = [(10, 20), (30, 40), (50, 60)]
        for run, seconds in {(0, 5): 5, (0, 10): 10, (20, 30): 10, (60, 70): 10, (65, 70): 5,  # outside, or touching an edge
                             (10, 20): 0, (12, 15): 0, (15, 15): 0, (25, 25): 0,  # inside, or no length
                             (5, 15): 5, (15, 25): 5, (19, 31): 10, (10, 40): 10, (0, 70): 40, (9, 61): 22}.items():
            self.assertEqual(aggregate._seconds_outside([run], front), seconds, run)
        self.assertEqual(aggregate._seconds_outside([(0, 15), (5, 25), (5, 25)], front), 10 + 10 + 10)  # each run counts
        self.assertEqual(aggregate._seconds_outside([(0, 15)], []), 15)
        self.assertEqual(aggregate._seconds_outside([], front), 0)
        every = [(a, b) for a in range(71) for b in range(a, 71)]
        self.assertEqual(aggregate._seconds_outside(every, front),
                         sum(not any(x <= second < y for x, y in front) for a, b in every for second in range(a, b)))

    def test_a_long_history_does_not_take_the_square_of_the_time(self):
        front = [(i * 100, i * 100 + 50) for i in range(8000)]
        runs = [(i * 100 + 25, i * 100 + 75) for i in range(8000)]
        began = time.process_time()
        self.assertEqual(aggregate._seconds_outside(runs, front), 8000 * 25)
        self.assertLess(time.process_time() - began, 2)  # about 0.02 s; holding each run against every span takes far longer

    def test_unattended_needs_window_events(self):
        s = self.stats([self.h("09:00:00", "UserPromptSubmit"), self.h("09:10:00", "Stop")])
        self.assertNotIn("unattended", s)

    def test_midnight_splits_a_run_between_days_and_the_year_edge_clips_it(self):
        s = self.stats([self.hook("2026-03-02 23:55:00", "UserPromptSubmit"), self.hook("2026-03-03 00:02:00", "Stop"),
                        self.hook("2026-12-31 23:58:00", "UserPromptSubmit", "s2"), self.hook("2027-01-01 00:05:00", "Stop", "s2")])
        self.assertEqual(s["agent_time"]["by_day"], {"2026-03-02": 300, "2026-03-03": 120, "2026-12-31": 120})

    def test_private_tool_names_are_counted_but_never_shown(self):
        s = self.stats([self.h("09:00:0%d" % i, "PreToolUse", tool_name=name)
                        for i, name in enumerate(["Bash", "Bash", "mcp__acme_client__deploy", "AcmeLaunch"])]
                       + [self.h("09:00:09", "SubagentStop")])
        self.assertEqual(s["tools"]["list"], [{"name": "Bash", "count": 2}, {"name": "Custom tools", "count": 2}])
        self.assertEqual((s["tools"]["count"], s["tools"]["subagents"]), (4, 1))
        self.assertNotIn("cme", str(s["tools"]))

    def ask(self, clock, rid, session="s1", hook="PermissionRequest", **kw):
        return self.h(clock, hook, session, request=rid, **kw)

    def waited(self, records):
        w = self.stats(records).get("waited")
        return w and (w["seconds"], w["requests"], w["unknown"], w["longest_seconds"])

    def test_an_answer_given_in_the_terminal_shows_as_the_next_step(self):
        # Asked 09:00:00, timed out in the feed at 09:01:55, and the agent moved on at 09:05:00: 300 s.
        # The notification, the finished subagent and another session's tool call don't end the wait.
        s = self.stats([self.ask("09:00:00", "a"), self.h("09:00:06", "Notification"), self.h("09:00:30", "SubagentStop"),
                        self.h("09:00:40", "PreToolUse", "s2", tool_name="Bash"),
                        self.ask("09:01:55", "a", phase="completed", result={"status": "timed_out"}),
                        self.h("09:05:00", "PreToolUse", tool_name="Bash"), self.h("09:06:00", "Stop")])
        w = s["waited"]
        self.assertEqual((w["seconds"], w["requests"], w["unknown"], w["longest_seconds"]), (300, 1, 0, 300))
        self.assertEqual(s["requests"]["answered"], 0)
        self.assertNotIn("median_seconds", s["requests"])

    def test_a_logged_answer_beats_the_next_step(self):
        # Answered after 10 s; the next step at 40 s is not used.
        self.assertEqual(self.waited([
            self.ask("09:00:00", "a"), self.ask("09:00:10", "a", phase="completed", result={"status": "resolved"}),
            self.h("09:00:40", "Stop")]), (10, 1, 0, 10))

    def test_a_question_logged_as_its_own_tool_call_does_not_end_the_wait(self):
        # Both records after the ask are the ask: one by tool name, one by request id. The prompt at 09:02 ends it.
        for hook in ("AskUserQuestion", "ExitPlanMode"):
            self.assertEqual(self.waited([
                self.ask("09:00:00", "a", hook=hook, tool_name=hook),
                self.h("09:00:01", "PreToolUse", tool_name=hook),
                self.h("09:00:02", "PreToolUse", tool_name="Bash", request="a"),
                self.h("09:02:00", "UserPromptSubmit")]), (120, 1, 0, 120))

    def test_overlapping_waits_in_one_session_count_once(self):
        # s1 waits 09:00-09:04 and 09:01-09:04: 4 min, not 7. s2 waits 09:02-09:05: 3 min more. Longest: 4 min.
        self.assertEqual(self.waited([
            self.ask("09:00:00", "a"), self.ask("09:01:00", "b"), self.h("09:04:00", "Stop"),
            self.ask("09:02:00", "c", "s2"), self.h("09:05:00", "Stop", "s2")]), (420, 3, 0, 240))

    def test_an_ask_never_answered_is_unknown_not_a_wait(self):
        self.assertEqual(self.waited([self.ask("09:00:00", "a"), self.h("09:01:00", "Stop"),
                                      self.ask("09:02:00", "b"), self.h("09:03:00", "Notification")]), (60, 1, 1, 60))
        self.assertIsNone(self.waited([self.ask("09:00:00", "a")]))
        self.assertIsNone(self.waited([self.h("09:00:00", "Stop")]))

    def waits(self, asks, steps, log_start=0, lost=lambda a, b: False):
        return dict(aggregate._waits(asks, defaultdict(list, steps), log_start, lost))

    def test_the_next_step_is_the_first_one_after_the_ask(self):
        """Against the plain rule, on random sessions whose steps are out of order, share times and share the ask's id."""
        pick = random.Random(1)
        lost = lambda a, b: a < 6 < b
        for _ in range(3000):
            steps = {name: [(pick.randrange(12), pick.choice(["x", "y", None]), pick.choice(["SessionStart", "Stop"]))
                            for _ in range(pick.randrange(8))] for name in "ab"}
            asks = [{"id": pick.choice("xyz"), "t": pick.randrange(12), "session": pick.choice("abc"),
                     "answered": pick.choice([None, None, 5])} for _ in range(5)]
            start, expected = pick.choice([None, 0, 4]), {}
            for a in asks:
                end = a["answered"]
                if end is None and start is not None and a["t"] >= start:
                    after = [s for s in steps.get(a["session"], []) if s[0] > a["t"] and s[1] != a["id"]]
                    step = min(after, key=lambda s: s[0]) if after else None
                    if step and step[2] != "SessionStart" and not lost(a["t"], step[0]):
                        end = step[0]
                if end is not None:
                    expected.setdefault(a["session"], []).append((a["t"], max(a["t"], end)))
            self.assertEqual(self.waits(asks, steps, start, lost), expected, (asks, steps, start))

    def test_a_long_session_does_not_take_the_square_of_the_time(self):
        steps = {"s": [(i, "r%d" % i, "PreToolUse") for i in range(40000)]}
        asks = [{"id": "r%d" % i, "t": i, "session": "s", "answered": None} for i in range(0, 39990, 5)]
        began = time.process_time()
        self.assertEqual(self.waits(asks, steps), {"s": [(a["t"], a["t"] + 1) for a in asks]})
        self.assertLess(time.process_time() - began, 2)  # about 0.02 s; reading the whole session for each takes far longer

    def test_a_wait_cut_off_by_a_restart_is_unknown(self):
        # The agent was started again at 09:50, so when it stopped waiting isn't known.
        self.assertIsNone(self.waited([self.ask("09:00:00", "a"), self.h("09:50:00", "SessionStart"),
                                       self.h("09:52:00", "PreToolUse", tool_name="Bash")]))

    def test_a_wait_is_not_measured_across_a_hole_in_the_log(self):
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": utc(at(DAY + "09:01:00")), "to": utc(at(DAY + "10:00:00"))}])
        self.assertIsNone(self.waited([self.ask("09:00:00", "a"), self.h("10:00:00", "Stop")]))

    def test_a_wait_that_began_inside_a_hole_is_unknown(self):
        # Asked on 1 March, inside a hole that began the month before, with the next step logged after it.
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [
            {"from": utc(at("2026-02-20 09:00:00")), "to": utc(at(DAY + "09:00:00"))}])
        self.write(self.cmux / "workstream.jsonl", [
            {"id": "i", "workstreamId": "claude-s1", "source": "claude", "kind": "question",
             "createdAt": utc(at("2026-03-01 09:00:00")), "payload": {"question": {"requestId": "a"}},
             "status": {"pending": {}}}])
        steps = [self.hook("2026-02-20 09:00:00", "Stop"), self.h("09:00:00", "Stop")]
        self.assertIsNone(self.waited(steps))
        self.write(self.home / ".cmux-wrapped" / "gaps.jsonl", [])
        self.assertIsNotNone(self.waited(steps))

    def test_an_ask_from_before_the_event_log_has_no_known_next_step(self):
        self.write(self.cmux / "workstream.jsonl", [
            {"id": "i", "workstreamId": "claude-s1", "source": "claude", "kind": "question",
             "createdAt": utc(at("2026-02-01 09:00:00")), "payload": {"question": {"requestId": "a"}},
             "status": {"pending": {}}}])
        self.assertIsNone(self.waited([self.h("09:00:00", "Stop")]))

    def test_tabs_and_panes(self):
        s = self.stats([self.event(DAY + "09:00:00", name, ws="W1") for name in
                        ("surface.created", "surface.created", "pane.created", "surface.closed")])
        self.assertEqual((s["workspaces"]["tabs"], s["workspaces"]["panes"]), (2, 1))

    def test_streak(self):
        # 28 Feb, 1 Mar and 2 Mar are three days in a row; 4 and 5 Mar are only two.
        s = self.stats([self.hook("2026-%s 12:00:00" % d, "UserPromptSubmit", request=d)
                        for d in ("02-28", "03-01", "03-02", "03-04", "03-05")])
        self.assertEqual((s["streak"]["days"], s["streak"]["start"], s["streak"]["end"]), (3, "2026-02-28", "2026-03-02"))

    def test_new_personalities(self):
        four = [r for i in range(4) for r in (self.h("09:00:0%d" % i, "UserPromptSubmit", "s%d" % i),
                                              self.h("09:05:00", "Stop", "s%d" % i))]
        # 20 prompts on 3 later days, without which nobody gets a personality.
        known = [r for d in (9, 10, 11) for r in self.typed("2026-03-%02d 12:00:00" % d, 7)]
        self.assertEqual(self.stats(four + known)["personality"]["key"], "orchestrator")
        # 3 h of agent time in tool calls 10 min apart, with cmux in front for the first minute only.
        steps = [self.h("%02d:%02d:00" % (9 + m // 60, m % 60), "PreToolUse", tool_name="Bash") for m in range(0, 180, 10)]
        late = self.keyed(DAY + "09:00:00", DAY + "09:01:00") + steps + [self.h("12:00:00", "Stop")]
        self.assertEqual(self.stats(late + known)["personality"]["key"], "delegator")


if __name__ == "__main__":
    unittest.main()
