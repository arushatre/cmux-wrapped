"""Agent runs and the stats built on them. Every expected number was worked out by hand."""

import unittest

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
        self.assertEqual(self.stats(four)["personality"]["key"], "orchestrator")
        # 3 h of agent time in tool calls 10 min apart, with cmux in front for the first minute only.
        steps = [self.h("%02d:%02d:00" % (9 + m // 60, m % 60), "PreToolUse", tool_name="Bash") for m in range(0, 180, 10)]
        late = self.keyed(DAY + "09:00:00", DAY + "09:01:00") + steps + [self.h("12:00:00", "Stop")]
        self.assertEqual(self.stats(late)["personality"]["key"], "delegator")


if __name__ == "__main__":
    unittest.main()
