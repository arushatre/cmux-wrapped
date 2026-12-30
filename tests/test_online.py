"""The upload. Every expected number was worked out by hand; the comments show how."""

import json
from pathlib import Path
from unittest import mock

from cmux_wrapped import aggregate, online, sources
from tests.helpers import Home, at, utc

EXAMPLE = json.loads((Path(__file__).parent / "share-example.json").read_text())
NOW = "2026-12-28 12:00:00"  # the Monday that starts ISO week 53
SECRET = "zqsecret"


def shape(value):
    """The keys at every level, and the type of every leaf. List items that look alike count once."""
    if isinstance(value, dict):
        return {k: shape(v) for k, v in value.items()}
    if isinstance(value, list):
        return sorted({json.dumps(shape(v), sort_keys=True) for v in value})
    return type(value).__name__


class OnlineTest(Home):
    maxDiff = None

    def payload(self, now=NOW, **kw):
        return online.payload(at(now), **kw)

    def prompt(self, when):
        return self.event(when, "workspace.prompt.submitted", ws="W1", message_length=4)

    def rich(self):
        """Two working days a week apart, with a secret in every place the logs can hold free text."""
        def text(place):
            return "%s %s" % (SECRET, place)

        def hook(when, hook, session="s1", agent="claude", **kw):
            return self.hook(when, hook, SECRET + session, agent, cwd="/work/" + text("alpha"),
                             prompt=text("prompt"), prompt_preview=text("preview"), tool_input={"command": text("command")}, **kw)

        def answer(when, request, decision):
            return hook(when, "PermissionRequest", request=request, phase="completed",
                        result={"status": "resolved", "decision": dict(decision, kind="permission")})

        old, new = "2026-12-22 ", "2026-12-28 "
        records = [
            # Tuesday of week 52. cmux is in front from 09:00 to 09:12.
            self.event(old + "09:00:00", "window.keyed", ws="W1", win="N1", workspace_count=3, title=text("title")),
            self.event(old + "09:00:30", "workspace.selected", ws="W1"),
            hook(old + "09:01:00", "UserPromptSubmit"),
            *self.typed(old + "08:30:00", 14),  # 20 prompts in all, just enough for a heatmap and a personality
            hook(old + "09:02:00", "PreToolUse", tool_name="Bash"),
            hook(old + "09:02:10", "PreToolUse", tool_name="Read"),
            hook(old + "09:02:20", "PreToolUse", tool_name="Read"),
            hook(old + "09:03:00", "UserPromptSubmit", "s2", "codex"),
            hook(old + "09:04:00", "PermissionRequest", request="q1"),
            answer(old + "09:04:09.400", "q1", {"mode": "once"}),
            hook(old + "09:05:30", "PermissionRequest", request="q3"),
            answer(old + "09:05:35", "q3", {"mode": "always"}),
            hook(old + "09:05:00", "SubagentStop"),
            hook(old + "09:06:00", "Stop", "s2", "codex"),
            self.event(old + "09:07:00", "surface.created", ws="W1"),
            self.event(old + "09:07:01", "surface.created", ws="W1"),
            self.event(old + "09:07:03", "surface.created", ws="W1"),
            self.event(old + "09:07:03", "pane.created", ws="W1"),
            hook(old + "09:09:00", "Stop"),
            self.event(old + "09:12:00", "window.unkeyed", ws="W1", win="N1", workspace_count=3),
            # Monday of week 53. cmux is in front from 10:00 to 10:05.
            self.event(new + "10:00:00", "window.keyed", ws="W1", win="N1", workspace_count=5),
            self.event(new + "10:01:00", "workspace.selected", ws="W2", previous_workspace_id="W1", tab_count=2,
                       title=text("title"), custom_title=text("custom title"), cwd="/work/" + text("beta")),
            hook(new + "10:02:00", "UserPromptSubmit", request="p3"),
            hook(new + "10:03:00", "PreToolUse", tool_name=text("tool")),
            hook(new + "10:04:00", "PermissionRequest", request="q2"),
            answer(new + "10:04:20", "q2", {"mode": "manual", "feedback": text("feedback")}),
            self.event(new + "10:04:30", "workspace.selected", ws="W1", previous_workspace_id="W2"),
            self.event(new + "10:05:00", "window.unkeyed", ws="W2", win="N1", workspace_count=5),
            hook(new + "10:10:00", "UserPromptSubmit", "s3", SECRET + "-bot"),
            hook(new + "10:11:00", "Stop"),
            hook(new + "10:12:00", "Stop", "s3", SECRET + "-bot"),
            hook(new + "10:13:00", "UserPromptSubmit", "s4", SECRET + "-other"),
            hook(new + "10:13:30", "Stop", "s4", SECRET + "-other"),
            # A request nobody answered.
            hook(new + "10:14:00", "PermissionRequest", "s4", SECRET + "-other", request="q4")]
        self.write_events(records)
        self.write(self.cmux / "workstream.jsonl", [
            {"id": "i1", "createdAt": utc(at("2026-11-24 08:00:00")), "kind": "userPrompt", "sourceID": "claude",
             "workstreamId": "claude-" + SECRET + "s0", "cwd": "/work/" + text("gamma"), "title": text("title"),
             "payload": {"userPrompt": {"text": text("prompt")}}}])
        self.write(self.cmux / "claude-hook-sessions.json", [{"sessions": {SECRET + "s1": {
            "sessionId": SECRET + "s1", "cwd": "/work/" + text("alpha"), "lastBody": text("body"),
            "startedAt": at(old + "09:00:00"), "updatedAt": at(old + "09:10:00")}}}])
        own = self.home / ".cmux-wrapped"
        self.write(own / "workspaces.jsonl", [
            {"t": utc(at(new + "09:59:00")), "state": "present", "active": "W1",
             "open": [{"id": "W1", "name": text("name"), "cwd": "/work/" + text("alpha")}]}])
        self.write(own / "sessions.jsonl", [
            {"session": SECRET + "s1", "agent": "claude", "first": at(old + "09:00:00"), "last": at(old + "09:10:00"),
             "messages": [["m1", "2026-12-22", text("model"), 1, 500, 7000, 3]]}])
        self.write(self.home / ".claude" / "projects" / text("folder") / (SECRET + "s1.jsonl"), [
            {"type": "assistant", "timestamp": utc(at(new + "10:06:00")), "cwd": "/work/" + text("alpha"),
             "message": {"id": "m2", "model": text("model"), "content": text("reply"),
                         "usage": {"output_tokens": 40, "cache_read_input_tokens": 600}}}])
        (self.home / ".zsh_history").write_text(": %d:0;%s\n" % (at(new + "10:00:00"), text("zsh")))

    def test_every_number_from_two_known_days(self):
        self.rich()
        p = self.payload()
        self.assertEqual(p["schema_version"], 1)
        self.assertEqual(p["deck"], {
            "range": {"from": "2026-11-24", "to": "2026-12-28"},
            "ranges": {"events": {"from": "2026-12-22", "to": "2026-12-28"},
                       "prompts": {"from": "2026-11-24", "to": "2026-12-28"},
                       "tokens": {"from": "2026-12-22", "to": "2026-12-28"}},
            "personality": "regular",  # one session for most agents, and none of the other rules
            "agents": ["claude", "codex", "other"],  # the two invented names become one "other"
            "stats": {
                "workspaces": 2, "tabs": 3, "panes": 1, "peak_workspaces": 5, "switches": 2,
                "focus_seconds": 17 * 60, "focus_days": 2, "longest_block_seconds": 12 * 60,  # 12 + 5 minutes
                "prompts": 20, "prompt_days": 3, "streak_days": 1,  # 1 in November, 16 on the 22nd, 3 on the 28th
                "requests": 4, "answered": 3, "median_answer_seconds": 9.4,  # 5 s, 9.4 s and 20 s
                "approved": 2, "denied": 1, "waited_seconds": 34,
                "neglected_seconds": 6 * 86400 + 3840,  # W1, from the 22nd at 09:00:30 to the 28th at 10:04:30
                # Runs: 8 + 3 minutes, then 9 + 2 + 0.5. In front: all of the first two, and 3 of the 9.
                "agent_seconds": 1350, "agent_runs": 5, "agents_at_once": 2, "longest_run_seconds": 9 * 60,
                "unattended_seconds": 6 * 60 + 150,
                "tool_calls": 4, "subagents": 1, "projects": 2, "sessions": 5,
                "output_tokens": 540, "cache_read_tokens": 7600}})
        self.assertEqual(p["periods"], [
            {"key": "week:2026-W53", "from": "2026-12-28", "to": "2026-12-28",
             "focus_seconds": 300, "prompts": 3, "peak_workspaces": 5, "agents_at_once": 2},
            {"key": "week:2026-W52", "from": "2026-12-22", "to": "2026-12-22",
             "focus_seconds": 720, "prompts": 16, "peak_workspaces": 3, "agents_at_once": 2},
            {"key": "year:2026", "from": "2026-11-24", "to": "2026-12-28",
             "focus_seconds": 1020, "prompts": 20, "peak_workspaces": 5, "agents_at_once": 2}])

    def test_same_keys_as_the_shared_example(self):
        self.rich()
        self.assertEqual(shape(self.payload(heatmap=True)), shape(EXAMPLE))
        # The rich fixture fills every field on the list, so a new one can't be added without the example.
        self.assertEqual(set(EXAMPLE["deck"]["stats"]), {row[0] for row in online.NUMBERS})

    def test_no_text_from_the_logs_is_sent(self):
        self.rich()
        planted = json.dumps(aggregate.build(2026, now=at(NOW))["stats"])
        for place in ("alpha", "gamma", "name", "model"):  # the local deck does show these
            self.assertIn("%s %s" % (SECRET, place), planted)
        for heatmap in (False, True):
            self.assertNotIn(SECRET, json.dumps(self.payload(heatmap=heatmap)))

    def test_a_new_stat_stays_on_the_mac(self):
        self.rich()
        before, build = self.payload(), aggregate.build

        def more(*args, **kw):
            out = build(*args, **kw)
            out["stats"]["prompts"]["favourite"] = SECRET
            out["stats"]["diary"] = {"count": 1, "text": SECRET, "from": "2026-12-28", "to": "2026-12-28"}
            return out

        with mock.patch.object(aggregate, "build", more):
            self.assertEqual(self.payload(), before)

    def test_heatmap_only_when_asked(self):
        self.rich()
        self.assertNotIn("heatmap", json.dumps(self.payload()))
        cells = self.payload(heatmap=True)["deck"]["heatmap"]
        self.assertEqual([len(row) for row in cells], [24] * 7)
        self.assertTrue(all(type(cell) is int for row in cells for cell in row))
        # Under an hour of focus, so it counts prompts: Tuesday 09h, Monday 10h, and 08h on two Tuesdays, one in November.
        self.assertEqual((cells[1][9], cells[0][10], cells[1][8], sum(map(sum, cells))), (2, 3, 15, 20))

    def test_thin_data_sends_no_heatmap_and_no_personality(self):
        """The site can't tell how many days are behind a heatmap, so the Mac has to hold it back."""
        self.write_events(self.typed("2026-12-22 09:00:00", 300))
        deck = self.payload(heatmap=True)["deck"]
        self.assertEqual(deck["stats"]["prompts"], 300)
        self.assertFalse({"heatmap", "personality"} & set(deck))

    # Weeks and years

    def test_keys_and_edges_across_the_new_year(self):
        # Two prompts a day, on the first and last second, from Monday 14 December to 1 February.
        days = ["2026-12-%02d" % d for d in range(14, 32)] + ["2027-01-%02d" % d for d in range(1, 32)] + ["2027-02-01"]
        for now, this_week, last_week, *years in (
                # (key, first day, last day, prompts). 27 December is a Sunday; 1 January a Friday.
                ("2026-12-27", ("2026-W52", "2026-12-21", "2026-12-27", 14), ("2026-W51", "2026-12-14", "2026-12-20", 14),
                 ("2026", "2026-12-14", "2026-12-27", 28)),
                ("2026-12-28", ("2026-W53", "2026-12-28", "2026-12-28", 2), ("2026-W52", "2026-12-21", "2026-12-27", 14),
                 ("2026", "2026-12-14", "2026-12-28", 30)),
                ("2026-12-31", ("2026-W53", "2026-12-28", "2026-12-31", 8), ("2026-W52", "2026-12-21", "2026-12-27", 14),
                 ("2026", "2026-12-14", "2026-12-31", 36)),
                # In January, both years.
                ("2027-01-01", ("2026-W53", "2026-12-28", "2027-01-01", 10), ("2026-W52", "2026-12-21", "2026-12-27", 14),
                 ("2026", "2026-12-14", "2026-12-31", 36), ("2027", "2027-01-01", "2027-01-01", 2)),
                ("2027-01-03", ("2026-W53", "2026-12-28", "2027-01-03", 14), ("2026-W52", "2026-12-21", "2026-12-27", 14),
                 ("2026", "2026-12-14", "2026-12-31", 36), ("2027", "2027-01-01", "2027-01-03", 6)),
                ("2027-01-04", ("2027-W01", "2027-01-04", "2027-01-04", 2), ("2026-W53", "2026-12-28", "2027-01-03", 14),
                 ("2026", "2026-12-14", "2026-12-31", 36), ("2027", "2027-01-01", "2027-01-04", 8)),
                ("2027-01-31", ("2027-W04", "2027-01-25", "2027-01-31", 14), ("2027-W03", "2027-01-18", "2027-01-24", 14),
                 ("2026", "2026-12-14", "2026-12-31", 36), ("2027", "2027-01-01", "2027-01-31", 62)),
                ("2027-02-01", ("2027-W05", "2027-02-01", "2027-02-01", 2), ("2027-W04", "2027-01-25", "2027-01-31", 14),
                 ("2027", "2027-01-01", "2027-02-01", 64))):
            self.write_events([self.prompt(day + clock) for day in days if day <= now for clock in (" 00:00:00", " 23:59:59")])
            expected = [{"key": kind + key, "from": a, "to": b, "prompts": n} for kind, (key, a, b, n) in
                        (("week:", this_week), ("week:", last_week), *(("year:", year) for year in years))]
            self.assertEqual(self.payload(now + " 23:59:59")["periods"], expected, now)

    def test_3_january_is_in_an_old_week_and_a_new_month(self):
        self.write_events([self.prompt("2027-01-03 12:00:00")])
        self.assertEqual([p["key"] for p in self.payload("2027-01-03 13:00:00")["periods"]], ["week:2026-W53", "year:2027"])
        self.assertEqual(aggregate.build(2027, 1, now=at("2027-01-03 13:00:00"))["stats"]["prompts"]["count"], 1)

    def test_no_this_year_in_january_without_logs_from_it(self):
        self.write_events([self.prompt("2026-12-31 23:59:59")])
        self.assertEqual([p["key"] for p in self.payload("2027-01-31 13:00:00")["periods"]], ["year:2026"])

    def test_a_december_monday_can_start_next_years_first_week(self):
        # 31 December 2029 is a Monday, and that week's Thursday is in 2030.
        self.write_events([self.prompt("2029-12-31 12:00:00")])
        self.assertEqual([p["key"] for p in self.payload("2029-12-31 13:00:00")["periods"]], ["week:2030-W01", "year:2029"])

    def test_a_week_with_a_clock_change_ends_at_local_midnight(self):
        # Clocks go back on Sunday 1 November 2026, so that week lasts 169 hours.
        self.write_events([self.prompt("2026-11-01 23:30:00"), self.prompt("2026-11-02 00:00:00")])
        self.assertEqual([p["prompts"] for p in self.payload("2026-11-02 12:00:00")["periods"]], [1, 1, 2])

    def test_weeks_know_when_the_log_started(self):
        # The feed only fills in from before the event log began, in November. So its prompt of the 21st counts
        # nowhere, even though the event log's first prompt of these two weeks is later.
        self.write_events([self.prompt("2026-11-02 09:00:00"), self.hook("2026-12-22 09:00:00", "UserPromptSubmit")])
        self.write(self.cmux / "workstream.jsonl", [
            {"id": "i1", "createdAt": utc(at("2026-12-21 09:00:00")), "kind": "userPrompt", "workstreamId": "claude-s1",
             "source": "claude", "payload": {}}])
        self.assertEqual([p["prompts"] for p in self.payload()["periods"]], [1, 2])

    # People with less data

    def test_nothing_to_share(self):
        self.assertEqual(self.payload(), {})

    def test_only_prompts(self):
        self.write(self.cmux / "workstream.jsonl", [
            {"id": "i1", "createdAt": utc(at("2026-12-28 09:00:00")), "kind": "userPrompt", "sourceID": "codex",
             "workstreamId": "codex-s1", "payload": {}}])
        day = {"from": "2026-12-28", "to": "2026-12-28"}
        p = self.payload()
        self.assertEqual(p["deck"], {"range": day, "ranges": {"prompts": day}, "agents": ["codex"],
                                     "stats": {"prompts": 1, "prompt_days": 1, "streak_days": 1, "sessions": 1}})
        self.assertEqual(p["periods"], [{"key": k, **day, "prompts": 1} for k in ("week:2026-W53", "year:2026")])

    def test_only_events(self):
        self.write_events(self.keyed("2026-12-28 09:00:00", "2026-12-28 09:10:00", count=3))
        day = {"from": "2026-12-28", "to": "2026-12-28"}
        p = self.payload()
        self.assertEqual(p["deck"], {
            "range": day, "ranges": {"events": day}, "agents": [],
            "stats": {"workspaces": 1, "tabs": 0, "panes": 0, "peak_workspaces": 3, "focus_seconds": 600, "focus_days": 1,
                      "longest_block_seconds": 600}})
        self.assertEqual(p["periods"], [{"key": k, **day, "focus_seconds": 600, "peak_workspaces": 3}
                                        for k in ("week:2026-W53", "year:2026")])

    def test_no_claude_tokens(self):
        self.rich()
        (self.home / ".cmux-wrapped" / "sessions.jsonl").unlink()
        next((self.home / ".claude").glob("**/*.jsonl")).unlink()
        deck = self.payload()["deck"]
        self.assertEqual(set(deck["ranges"]), {"events", "prompts"})
        self.assertEqual({row[0] for row in online.NUMBERS} - set(deck["stats"]), {"output_tokens", "cache_read_tokens"})

    def test_nothing_in_the_last_two_weeks(self):
        self.write_events([self.prompt("2026-12-20 23:59:59")])
        self.assertEqual([p["key"] for p in self.payload()["periods"]], ["year:2026"])

    def test_the_range_holds_every_other_range(self):
        # The session is dated by its first message, on the 1st, but its tokens run on to the 20th.
        self.write(self.home / ".cmux-wrapped" / "sessions.jsonl", [
            {"session": "s1", "agent": "claude", "first": at("2026-12-01 09:00:00"), "last": at("2026-12-20 09:00:00"),
             "messages": [["m1", "2026-12-20", "x", 1, 5, 0, 0]]}])
        deck = self.payload()["deck"]
        self.assertEqual(deck["ranges"], {"tokens": {"from": "2026-12-20", "to": "2026-12-20"}})
        self.assertEqual(deck["range"], {"from": "2026-12-01", "to": "2026-12-20"})

    def test_the_largest_upload_fits_in_16_kb(self):
        # Every number at 10^15 (a billion times a heavy year), every known agent and 500 invented ones. In January, for a fourth period.
        self.rich()
        with (self.cmux / "events.jsonl").open("a") as log:
            log.write("".join(json.dumps(e) + "\n" for e in self.keyed("2027-01-02 09:00:00", "2027-01-02 09:10:00") + [
                self.hook("2027-01-02 09:01:00", "UserPromptSubmit"), self.hook("2027-01-02 09:02:00", "Stop")]))
        build = aggregate.build

        def huge(value):
            if isinstance(value, dict):
                return {k: huge(v) for k, v in value.items()}
            if isinstance(value, list):
                return [huge(v) for v in value]
            return 10 ** 15 if isinstance(value, (int, float)) else value

        def worst(*args, **kw):
            out = huge(build(*args, **kw))
            out["stats"]["agents"]["list"] = [{"agent": a} for a in [*sources.AGENTS, *map(str, range(500))]]
            return out

        with mock.patch.object(aggregate, "build", worst):
            p = self.payload("2027-01-03 12:00:00", heatmap=True)
        self.assertEqual([len(period) for period in p["periods"]], [7] * 4)
        self.assertEqual(len(p["deck"]["agents"]), len(sources.AGENTS) + 1)
        self.assertLess(len(json.dumps(p, indent=2).encode()), 16 * 1024)
