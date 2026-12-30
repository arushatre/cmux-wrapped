"""What it takes before the deck claims a habit or a personality: just enough of it, and just too little."""

import unittest

from cmux_wrapped import aggregate
from tests.helpers import Home, at, utc

NOW = "2026-12-28 12:00:00"
MON, TUE, WED, NEXT = "2026-03-02 ", "2026-03-03 ", "2026-03-04 ", "2026-03-09 "  # NEXT is a Monday too


class MinimumsTest(Home):
    def stats(self, *records, **kw):
        self.write_events(sorted((r for part in records for r in part), key=lambda r: r["occurred_at"]))
        return aggregate.build(2026, now=at(NOW), **kw)["stats"]

    def front(self, start, seconds, count=3):
        """cmux in front for this long, with somebody at it."""
        return self.keyed(at(start), at(start) + seconds, count=count)

    def key(self, *records, **kw):
        return self.stats(*records, **kw).get("personality", {}).get("key")

    def test_a_personality_takes_3_days_and_20_prompts(self):
        three = self.typed(MON + "09:00:00"), self.typed(TUE + "10:00:00")
        self.assertEqual(self.key(*three, self.typed(WED + "11:00:00", 18)), "regular")
        self.assertIsNone(self.key(*three, self.typed(WED + "11:00:00", 17)))
        self.assertIsNone(self.key(self.typed(MON + "09:00:00", 10), self.typed(TUE + "09:00:00", 10)))
        self.assertIsNone(self.key(self.typed(MON + "09:00:00", 300)), "one busy day")
        self.assertIsNone(self.key(self.typed(MON + "23:00:00", 20)), "one night is no night shift")

    def test_or_an_hour_of_focus_on_3_days(self):
        two = self.front(MON + "09:00:00", 840) + self.front(MON + "10:00:00", 840), self.front(TUE + "09:00:00", 840)
        self.assertEqual(self.key(*two, self.front(WED + "09:00:00", 840), self.front(WED + "10:00:00", 240)), "regular")
        self.assertIsNone(self.key(*two, self.front(WED + "09:00:00", 840), self.front(WED + "10:00:00", 239)))
        self.assertIsNone(self.key(*two, self.front(TUE + "10:00:00", 840), self.front(TUE + "11:00:00", 840)))
        # A third day counts from a minute of focus, or one prompt.
        full = *two, self.front(TUE + "10:00:00", 840), self.front(TUE + "11:00:00", 840)
        self.assertEqual(self.key(*full, self.front(WED + "09:00:00", 60)), "regular")
        self.assertIsNone(self.key(*full, self.front(WED + "09:00:00", 59)))
        self.assertEqual(self.key(*full, self.typed(WED + "09:00:00")), "regular")

    def test_a_month_and_hidden_names_follow_the_same_rule(self):
        enough = self.typed(MON + "09:00:00", 18), self.typed(TUE + "09:00:00"), self.typed("2026-04-01 09:00:00")
        self.assertEqual(self.key(*enough), "regular")
        self.assertEqual(self.key(*enough, hide_names=True), "regular")
        self.assertIsNone(self.key(*enough, month=3))

    def test_a_minimalist_was_counted_on_3_days(self):
        def few(count, *days):
            return [r for day in days for r in self.front(day + "12:00:00", 30, count)]

        typed = self.typed(MON + "09:00:00", 10), self.typed(TUE + "09:00:00", 9), self.typed(WED + "09:00:00", 1)
        self.assertEqual(self.key(*typed, few(2, MON, TUE, WED)), "minimalist")
        self.assertEqual(self.key(*typed, few(2, MON, TUE)), "regular")
        self.assertEqual(self.key(*typed, few(2, MON, TUE), few(3, WED)), "regular")
        # Our own collector counts too, but only when cmux told it which workspaces were open.
        for seen, key in (["W1", "W2"], "minimalist"), (None, "regular"):
            self.write(self.home / ".cmux-wrapped" / "workspaces.jsonl",
                       [{"t": utc(at(WED + "12:00:00")), "state": "present", "open": seen, "active": None}])
            self.assertEqual(self.key(*typed, few(2, MON, TUE)), key)

    def test_a_talent_agent_has_3_agents_with_2_sessions_each(self):
        def sessions(**agents):
            return [self.hook(TUE + "12:00:00", "SessionStart", "%s%d" % (a, i), a.strip("_")) for a, n in agents.items() for i in range(n)]

        typed = self.typed(MON + "09:00:00", 10), self.typed(TUE + "09:00:00", 9), self.typed(WED + "09:00:00", 1)
        self.assertEqual(self.key(*typed, sessions(claude=2, codex=2, pi=2)), "talent-agent")
        self.assertEqual(self.key(*typed, sessions(claude=2, codex=2, pi=1)), "regular")
        self.assertEqual(self.key(*typed, sessions(claude=9, codex=9)), "regular")
        self.assertEqual(self.key(*typed, sessions(claude=2, codex=2, _=2)), "regular", "no name, so no third agent")

    def test_a_standing_date_takes_20_prompts_and_2_dates(self):
        cells = self.stats(self.typed(MON + "09:00:00", 19), self.typed(NEXT + "09:59:59"))["heatmap"]["cells"]
        self.assertEqual((cells[0][9], sum(map(sum, cells))), (20, 20))
        self.assertNotIn("heatmap", self.stats(self.typed(MON + "09:00:00", 18), self.typed(NEXT + "09:00:00")))
        self.assertNotIn("heatmap", self.stats(self.typed(MON + "09:00:00", 300)))
        # Another hour is a habit, but the brightest one, which is what the card names, was one morning.
        habit = self.typed(MON + "14:00:00", 9) + self.typed(NEXT + "14:00:00", 9)
        self.assertNotIn("heatmap", self.stats(habit, self.typed(TUE + "09:00:00", 19)))
        self.assertIn("heatmap", self.stats(habit, self.typed(TUE + "09:00:00", 17)))
        # Of equals the card names the first in the week, so that is the one that counts.
        self.assertIn("heatmap", self.stats(habit, self.typed(TUE + "09:00:00", 18)))
        self.assertNotIn("heatmap", self.stats(habit, self.typed(MON + "09:00:00", 18)))

    def test_a_standing_date_from_focus_takes_an_hour_and_2_dates(self):
        most = self.front(MON + "09:00:00", 840) + self.front(MON + "09:20:00", 840) + self.front(MON + "09:40:00", 840)
        rest = self.front(TUE + "12:00:00", 840)
        s = self.stats(most, rest, self.front(NEXT + "09:00:00", 240))
        self.assertEqual((s["heatmap"]["unit"], s["heatmap"]["cells"][0][9]), ("focus_seconds", 2760))
        self.assertNotIn("heatmap", self.stats(most, rest, self.front(NEXT + "09:00:00", 239)))
        self.assertIn("heatmap", self.stats(most, rest, self.front(TUE + "14:00:00", 200), self.front(NEXT + "09:00:00", 60)))
        # The site would take prompts sent in its place for focus, so nothing replaces it.
        s = self.stats(most, rest, self.front(TUE + "14:00:00", 200), self.front(NEXT + "09:00:00", 59),
                       self.typed("2026-04-06 20:00:00", 20), self.typed("2026-04-13 20:00:00", 20))
        self.assertNotIn("heatmap", s)

    def test_a_busiest_day_is_one_of_3_and_ahead_of_all_others(self):
        def day(*records):
            return self.stats(*records).get("busiest_day", {}).get("day")

        one, two, three = self.typed(MON + "09:00:00"), self.typed(TUE + "09:00:00", 2), self.typed(WED + "09:00:00")
        self.assertEqual(day(one, two, three), TUE.strip())
        self.assertIsNone(day(one, two))
        self.assertIsNone(day(two))
        self.assertIsNone(day(one, two, three, self.typed(WED + "10:00:00")), "a tie")
        self.assertEqual(day(one, two, three, self.typed(WED + "10:00:00"), self.front(WED + "12:00:00", 60)), WED.strip())
        focus = self.front(MON + "09:00:00", 120), self.front(TUE + "09:00:00", 60)
        self.assertEqual(day(*focus, self.front(WED + "09:00:00", 60)), MON.strip())
        self.assertIsNone(day(*focus, self.front(WED + "09:00:00", 59)))
        self.assertIsNone(day(*focus, self.front(WED + "09:00:00", 120)))

    def test_one_prompt_is_counted_and_claims_nothing(self):
        s = self.stats(self.typed(MON + "17:00:00"))
        self.assertEqual(s["prompts"]["count"], 1)
        self.assertFalse({"personality", "heatmap", "busiest_day"} & set(s))


if __name__ == "__main__":
    unittest.main()
