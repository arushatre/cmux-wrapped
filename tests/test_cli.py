import contextlib
import io
import json
import os
import plistlib
import re
import ssl
import subprocess
import sys
import threading
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

from cmux_wrapped import agents, aggregate, cli, demo, online, zsh
from tests.fake_site import FakeSite, id_for
from tests.helpers import Home, at


class Cli(Home):
    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cli.main([*args, "--no-open"] if not args or args[0].startswith("-") else list(args))
        return code, out.getvalue()


class CliTest(Cli):
    def stats(self, name):
        html = (self.home / ".cmux-wrapped" / name).read_text()
        return json.loads(re.search(r'<script id="stats"[^>]*>(.*?)</script>', html, re.S).group(1))

    def test_no_cmux(self):
        self.cmux.rmdir()
        code, out = self.run_cli()
        self.assertEqual(code, 1)
        self.assertIn("--demo", out)
        self.assertNotIn("Traceback", out)

    def test_empty_logs_are_no_logs(self):
        for name in ("events.jsonl", "workstream.jsonl"):
            (self.cmux / name).touch()
        code, out = self.run_cli()
        self.assertEqual(code, 1)
        self.assertIn("nothing to recap yet", out)

    def test_demo_is_labelled_and_separate(self):
        self.assertEqual(self.run_cli("--demo")[0], 0)
        self.assertTrue(self.stats("demo.html")["sample"])
        self.assertFalse((self.home / ".cmux-wrapped" / "stats.json").exists())

    def test_demo_matches_the_real_schema(self):
        from cmux_wrapped import aggregate
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:10:00", count=3) + [
            self.event("2026-03-02 09:01:00", "workspace.selected", ws="W2", previous_workspace_id="W1"),
            self.hook("2026-03-02 09:01:00", "UserPromptSubmit", request="a", prompt_length=4),
            self.hook("2026-03-02 09:01:30", "PreToolUse", tool_name="Bash"),
            self.hook("2026-03-02 09:08:00", "Stop"),
            self.hook("2026-03-02 09:02:00", "PermissionRequest", request="b"),
            self.hook("2026-03-02 09:02:09", "PermissionRequest", request="b", phase="completed",
                      result={"status": "resolved", "decision": {"kind": "permission", "mode": "once"}}),
            self.event("2026-03-02 09:09:00", "workspace.selected", ws="W2", previous_workspace_id="W1", cwd="/work/alpha")]
            # Enough for a heatmap, a busiest day and a personality.
            + self.typed("2026-03-09 09:30:00", 18) + self.typed("2026-03-10 09:00:00"))
        self.write(self.home / ".claude" / "projects" / "x" / "s1.jsonl", [
            {"type": "assistant", "timestamp": "2026-03-02T15:00:00Z", "message": {"id": "m", "model": "x", "usage": {"output_tokens": 5}}}])
        real, sample = aggregate.build(2026), demo.stats()
        self.assertEqual(set(real), set(sample))
        self.assertEqual({k: set(v) for k, v in real["stats"].items()}, {k: set(v) for k, v in sample["stats"].items()})

    def test_one_day_deck_and_private_files(self):
        self.write_events(self.keyed("2026-03-02 09:00:00", "2026-03-02 09:10:00"))
        code, out = self.run_cli("--year", "2026")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.stats("deck.html")["range"]["days"], 1)
        self.assertEqual((self.home / ".cmux-wrapped" / "deck.html").stat().st_mode & 0o777, 0o600)

    def test_folder_name_cannot_break_out_of_the_page(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd="/w/<!--<script>")])
        self.run_cli("--year", "2026")
        self.assertEqual(self.stats("deck.html")["stats"]["projects"]["list"][0]["name"], "<!--<script>")
        self.assertNotIn("<!--<script>", (self.home / ".cmux-wrapped" / "deck.html").read_text())

    def test_a_lone_surrogate_in_a_folder_name_still_makes_a_deck(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", request="a", cwd="/w/x\ud800y")])
        code, out = self.run_cli("--year", "2026")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.stats("deck.html")["stats"]["projects"]["list"][0]["name"], "x?y")

    def test_empty_year_says_when_logs_start(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.selected", ws="W1")])
        code, out = self.run_cli("--year", "2025")
        self.assertEqual(code, 1)
        self.assertIn("2026-03-02", out)

    def test_january_defaults_to_last_year(self):
        from cmux_wrapped import aggregate
        self.write_events([self.event("2026-11-02 09:00:00", "workspace.selected", ws="W1")])
        self.assertEqual(aggregate.default_year(at("2027-01-20 00:00:00")), 2026)
        self.assertEqual(aggregate.default_year(at("2027-02-01 00:00:00")), 2027)

    def test_a_january_deck_of_last_year_says_how_to_see_this_year(self):
        old = self.hook("2026-11-20 09:00:00", "UserPromptSubmit", request="a")
        new = self.event("2027-01-10 09:00:00", "workspace.selected", ws="W1")

        def run(day, *args):
            with mock.patch.object(cli.time, "time", return_value=at(day)):
                return self.run_cli(*args)

        hint = "It's January, so this is last year's deck. For this year so far: "
        self.write_events([old, new])
        for day in ("2027-01-14 12:00:00", "2027-01-31 23:59:59"):
            for args in ((), ("--hide-names",)):
                code, out = run(day, *args)
                self.assertEqual((code, self.stats("deck-no-names.html" if args else "deck.html")["requested"]["year"]), (0, 2026), out)
                self.assertIn("Covers 2026-11-20 to 2026-11-20.\n%scmux-wrapped --year 2027\nYour deck: " % hint, out)
        with mock.patch.object(agents, "temporary_copy", return_value=True):
            self.assertIn(hint + "uvx git+https://github.com/arushatre/cmux-wrapped --year 2027\n", run("2027-01-14 12:00:00")[1])
        for day, args in (("2027-01-14 12:00:00", ("--year", "2026")), ("2027-01-14 12:00:00", ("--year", "2027")),
                          ("2027-01-14 12:00:00", ("--month", "11")), ("2027-01-14 12:00:00", ("--month", "2026-11")),
                          ("2027-01-14 12:00:00", ("--demo",)), ("2027-02-01 00:00:00", ()), ("2026-12-31 23:59:59", ())):
            code, out = run(day, *args)
            self.assertEqual(code, 0, out)
            self.assertNotIn("January", out, (day, args))
        self.write_events([new])  # no log reaches last year, so this year is the default already
        code, out = run("2027-01-14 12:00:00")
        self.assertEqual((code, self.stats("deck.html")["requested"]["year"]), (0, 2027), out)
        self.assertNotIn("January", out)
        self.write_events([old])  # minutes after midnight, this year has nothing yet
        self.assertIn(hint + "cmux-wrapped --year 2027", run("2027-01-01 00:03:00")[1])
        code, out = run("2027-01-01 00:03:00", "--year", "2027")
        self.assertEqual(code, 1)
        self.assertIn("No cmux activity found in 2027. Your logs start on 2026-11-20.", out)

    def test_a_month_without_a_year_is_the_latest_one(self):
        self.write_events([self.event("%d-%02d-01 09:00:00" % ym, "workspace.selected", ws="W1")
                           for ym in ((2025, 12), (2026, 1), (2026, 6), (2026, 12))])
        for now, args, expected in (("2027-01-20", ["--month", "12"], (2026, 12)), ("2026-06-01", ["--month", "6"], (2026, 6)),
                                    ("2026-06-01", ["--month", "12"], (2025, 12)), ("2026-06-01", ["--month", "1"], (2026, 1)),
                                    ("2027-01-20", ["--month", "12", "--year", "2025"], (2025, 12)),
                                    ("2026-06-01", ["--month", "2025-12"], (2025, 12))):
            with mock.patch.object(cli.time, "time", return_value=at(now + " 12:00:00")):
                code, out = self.run_cli(*args)
            self.assertEqual(code, 0, out)
            self.assertEqual(self.stats("deck.html")["requested"], dict(zip(("year", "month"), expected)))

    def test_output_goes_where_it_was_asked(self):
        folder = self.home / "my decks"
        folder.mkdir()
        (folder / "old.html").write_text("old")
        for given in (folder / "deck one.html", folder / "old.html", "~/my decks/home.html"):
            code, out = self.run_cli("--demo", "--output", str(given))
            self.assertEqual(code, 0, out)
        self.assertEqual({p.name for p in folder.iterdir()}, {"deck one.html", "old.html", "home.html"})
        self.assertTrue(all("cmux" in p.read_text() for p in folder.iterdir()))

    @unittest.skipIf(os.geteuid() == 0, "root may write anywhere")
    def test_an_output_that_cannot_be_written_says_why(self):
        folder, locked = self.home / "my decks", self.home / "locked"
        folder.mkdir()
        locked.mkdir(mode=0o500)
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit")])
        for given, words in ((folder, "needs a file name"), ("~", "needs a file name"), ("", "needs a file name"),
                             (self.home / "nope" / "deck.html", "doesn't exist"), ("~nobody-here/deck.html", "doesn't exist"),
                             (locked / "deck.html", "Permission denied")):
            for demo_or_real in (["--demo"], ["--year", "2026"]):
                code, out = self.run_cli(*demo_or_real, "--output", str(given))
                self.assertEqual(code, 1, given)
                self.assertIn(words, out)
                self.assertIn("--output", out)
                self.assertNotIn("GitHub issue", out)
        self.assertEqual(list(folder.iterdir()) + list(locked.iterdir()), [])

    def test_unexpected_errors_have_no_stack_trace(self):
        self.write_events([self.event("2026-03-02 09:00:00", "workspace.selected", ws="W1")])
        with mock.patch("cmux_wrapped.aggregate.build", side_effect=KeyError("private")):
            code, out = self.run_cli()
        self.assertEqual(code, 1)
        self.assertNotIn("Traceback", out)
        self.assertNotIn("private", out)

    def test_doctor_has_no_personal_data(self):
        self.write_events([self.hook("2026-03-02 09:00:00", "UserPromptSubmit", cwd="/work/topsecret", agent="my-own-bot")])
        _, out = self.run_cli("doctor")
        for private in (str(self.home), "topsecret", "my-own-bot", "W1", os.environ.get("USER") or "?!"):
            self.assertNotIn(private, out)
        self.assertIn("1 other", out)

    def test_install_refuses_a_temporary_copy(self):
        with mock.patch("sys.prefix", "/Users/x/.cache/uv/archive-v0/abc"), mock.patch("sys.platform", "darwin"):
            code, out = self.run_cli("install", "--yes")
        self.assertEqual(code, 1)
        self.assertIn("uv tool install git+https://", out)

    def test_install_asks_first(self):
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "temporary_copy", return_value=False), \
                mock.patch.object(agents, "start") as start, mock.patch("sys.stdin.isatty", return_value=True), \
                mock.patch("builtins.input", return_value="n"):
            _, out = self.run_cli("install")
        start.assert_not_called()
        self.assertIn("Nothing was changed", out)

    def test_install_notices_jobs_that_die(self):
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "temporary_copy", return_value=False), \
                mock.patch.object(agents, "start", return_value=True), mock.patch.object(agents, "pid", return_value=None), \
                mock.patch("time.sleep"):
            code, out = self.run_cli("install", "--yes")
        self.assertEqual(code, 1)
        self.assertIn("didn't stay running", out)

    def test_doctor_survives_files_that_vanish(self):
        folder = self.home / ".cmux-wrapped"
        self.write(folder / "events.jsonl", [])
        (folder / "gone").symlink_to(folder / "nowhere")
        self.assertIn("Data folder", self.run_cli("doctor")[1])

    def test_plist_uses_absolute_paths_and_keeps_overrides(self):
        os.environ["CLAUDE_CONFIG_DIR"] = "/custom/claude"
        os.environ["CMUX_SOCKET_PATH"] = str(self.home / ".local/state/cmux/cmux.sock")  # the default: not pinned
        p = agents.plist("stream")
        self.assertTrue(Path(p["ProgramArguments"][0]).is_absolute())
        self.assertEqual(p["Umask"], 0o077)
        self.assertEqual(p["EnvironmentVariables"], {"HOME": str(self.home), "CLAUDE_CONFIG_DIR": "/custom/claude"})
        os.environ["CMUX_SOCKET_PATH"] = "/custom/s"
        self.assertEqual(agents.plist("poller")["EnvironmentVariables"]["CMUX_SOCKET_PATH"], "/custom/s")

    def test_started_jobs_are_kept_alive_and_their_files_are_private(self):
        folder = self.home / ".cmux-wrapped"
        folder.mkdir()
        folder.chmod(0o755)  # it was there already, open to everyone
        self.addCleanup(os.umask, os.umask(0o022))
        done = subprocess.CompletedProcess([], 0, "", "")
        with mock.patch.object(agents, "loaded", return_value=False), \
                mock.patch.object(agents, "_launchctl", return_value=done) as launchctl:
            for job in agents.JOBS:
                self.assertTrue(agents.start(job))
                loaded = plistlib.loads(Path(launchctl.call_args[0][2]).read_bytes())
                self.assertEqual((loaded["KeepAlive"], loaded["RunAtLoad"]), (True, True))
                self.assertEqual(agents.log_path(job).stat().st_mode & 0o777, 0o600)
        self.assertEqual(folder.stat().st_mode & 0o777, 0o700)

    def test_purge_deletes_only_our_folder(self):
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", [])
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "remove", return_value=True):
            self.run_cli("uninstall")
            self.assertTrue((self.home / ".cmux-wrapped").exists())
            self.run_cli("uninstall", "--purge", "--yes")
        self.assertFalse((self.home / ".cmux-wrapped").exists())
        self.assertTrue(self.cmux.exists())


class ShareTest(Cli):
    def setUp(self):
        super().setUp()
        self.site = self.fake()
        os.environ["CMUX_WRAPPED_SITE"] = self.site.url
        os.environ["CMUX_WRAPPED_LABEL_PREFIX"] = "cmux-wrapped-test-%d" % os.getpid()
        self.file = self.home / ".cmux-wrapped" / "share.json"
        self.write_events(self.keyed(time.time() - 600, time.time() - 60, count=3))

    def fake(self, *args):
        site = FakeSite(*args)
        self.addCleanup(site.close)
        return site

    def answer(self, reply, *args):
        """Run a command in a terminal, with one reply for every question. Returns the questions too."""
        with mock.patch("sys.stdin.isatty", return_value=True), mock.patch("builtins.input", return_value=reply) as asked:
            code, out = self.run_cli(*args)
        return code, out, [call[0][0] for call in asked.call_args_list]

    def share(self):
        code, out = self.run_cli("share", "--yes")
        self.assertEqual(code, 0, out)
        return out

    def token(self):
        return json.loads(self.file.read_text())["token"]

    def fails(self, *args):
        """A failure is one clear message: exit code 1, no stack trace, no token, nothing a terminal would act on."""
        code, out = self.run_cli(*args)
        self.assertEqual(code, 1, out)
        for bad in ("Traceback", "Something went wrong", "Your link:", "Deleted", "\x1b"):
            self.assertNotIn(bad, out)
        for token in re.findall('"token": "([^"]+)"', self.file.read_text() if self.file.exists() else ""):
            self.assertNotIn(token, out)
        return out

    # Asking

    def test_only_a_yes_sends_anything(self):
        for reply in ("", "n", "no", "yess"):
            code, out, asked = self.answer(reply, "share")
            self.assertEqual((code, len(asked)), (0, 1))
            self.assertIn("[y/N]", asked[0])
            self.assertIn("Nothing was sent.", out)
        with mock.patch("sys.stdin.isatty", return_value=False):
            self.assertIn("--yes", self.fails("share"))
        self.assertEqual(self.site.requests, [])
        self.assertFalse(self.file.exists())
        self.assertIn("Your link: ", self.answer("y", "share")[1])
        self.assertEqual(len(self.site.requests), 1)

    def test_a_deck_option_before_a_command_is_refused(self):
        options = {"year": ["--year", "2025"], "month": ["--month", "2025-12"], "hide_names": ["--hide-names"], "demo": ["--demo"],
                   "with_zsh": ["--with-zsh"], "output": ["--output", str(self.home / "x.html")], "no_open": ["--no-open"]}
        self.assertEqual({*options, "command"}, set(vars(cli.parser().parse_args([]))))  # a new option belongs here too

        def refused(*args):
            out = io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out), self.assertRaises(SystemExit) as stop:
                cli.main(list(args))
            self.assertEqual(stop.exception.code, 2)
            self.assertNotIn("Reading your cmux logs", out.getvalue())
            return out.getvalue()
        for option in options.values():
            self.assertIn("error: only for a deck, not for `share`: %s. Run" % option[0], refused(*option, "share", "--yes"))
        self.assertIn("`share`: --hide-names, --demo. Run this instead: cmux-wrapped share\n", refused("--demo", "--hide-names", "share", "--yes"))
        self.assertIn("`doctor`: --output. Run this instead: cmux-wrapped doctor\n", refused(*options["output"], "doctor"))
        self.assertEqual(self.site.requests, [])
        self.assertFalse((self.home / ".cmux-wrapped").exists())
        self.assertFalse((self.home / "x.html").exists())
        for args in (("--demo",), ("--year", str(time.localtime().tm_year)), ("share", "--heatmap", "--yes")):
            code, out = self.run_cli(*args)
            self.assertEqual(code, 0, out)
        self.assertEqual(len(self.site.requests), 1)

    def test_what_is_printed_is_what_is_sent(self):
        out = self.share()
        method, path, headers, body = self.site.requests[0]
        self.assertIn("\n\n%s\n\n" % body.decode(), out)
        self.assertEqual(json.loads(body)["deck"]["stats"]["peak_workspaces"], 3)
        self.assertEqual((method, path), ("PUT", "/api/shares/" + id_for(self.token())))
        self.assertEqual(headers["Authorization"], "Bearer " + self.token())
        for words in ("Anyone with the link can see it", "cmux-wrapped unshare", "own copy of the preview image"):
            self.assertIn(words, out)
        self.assertIn("Your link: %s/s/%s\n" % (self.site.url, id_for(self.token())), out)
        for words in (self.site.url + "/claim#" + "c" * 43, "Optional", "leaderboard", "works once", "an hour", "Don't pass it on"):
            self.assertIn(words, out)

    def test_automatic_messages_are_not_uploaded_as_prompts(self):
        self.write_events([self.event(time.time() - 300, "workspace.prompt.submitted", ws="W1", message_preview=text)
                           for text in ("<agent-message>", "<task-notification>", "typed")])
        sent = online.payload(time.time())
        self.assertEqual([part["prompts"] for part in (sent["deck"]["stats"], sent["periods"][-1])], [1, 1])

    def test_a_lone_surrogate_in_a_log_still_previews(self):
        self.write_events([*self.keyed(time.time() - 600, time.time() - 60), self.hook(
            time.time() - 300, "UserPromptSubmit", "s\ud800", "bot\ud800", cwd="/w/x\ud800y")])
        code, out, _ = self.answer("n", "share")
        self.assertEqual(code, 0, out)
        out.encode("utf-8")  # a real terminal has to be able to print it
        self.assertIn("Nothing was sent.", out)

    def test_heatmap_only_when_asked_and_with_a_warning(self):
        out = self.share()
        self.assertNotIn("heatmap", out)
        out = self.run_cli("share", "--heatmap", "--yes")[1]
        self.assertIn("The heatmap is left out", out)  # nine minutes are no habit
        self.assertNotIn("reveals your daily schedule", out)
        # Noon on the same weekday, twice, in the year that the deck covers: in January, that is last year.
        today = datetime.now()
        noon = (datetime(today.year - 1, 12, 8) if today.month == 1 else today - timedelta(days=1)).replace(hour=12, minute=0)
        self.write_events(self.typed(str(noon - timedelta(days=7)), 10) + self.typed(str(noon), 10))
        out = self.run_cli("share", "--heatmap", "--yes")[1]
        self.assertIn("reveals your daily schedule", out)
        self.assertNotIn("left out", out)
        self.assertEqual(["heatmap" in json.loads(r[3])["deck"] for r in self.site.requests], [False, False, True])

    def test_nothing_to_share(self):
        (self.cmux / "events.jsonl").unlink()
        self.assertIn("nothing to share yet", self.fails("share", "--yes"))
        self.assertEqual(self.site.requests, [])

    # The key

    def test_the_token_is_saved_before_the_request(self):
        seen = []
        self.site.arrived = lambda: seen.append((self.token(), self.file.stat().st_mode & 0o777))
        self.site.lose_reply = True
        out = self.fails("share", "--yes")
        self.assertIn("again is safe", out)
        self.assertEqual(seen, [(self.token(), 0o600)])
        self.assertRegex(self.token(), r"\A[A-Za-z0-9_-]{43}\Z")
        self.assertIn("may be online", self.run_cli("status")[1])
        # The site did store it. A second try reaches the same link.
        self.site.lose_reply = False
        self.share()
        self.assertEqual(len(self.site.shares), 1)
        self.assertEqual(seen[0], seen[1])

    def test_sharing_again_updates_the_same_link(self):
        first, token = self.share(), self.token()
        self.write_events(self.keyed(time.time() - 600, time.time() - 60, count=7))
        code, out, asked = self.answer("y", "share")
        self.assertEqual((code, self.token()), (0, token))
        self.assertIn("Update", asked[0])
        link = re.search("Your link: .*", first).group()
        self.assertIn(link, out)
        self.assertEqual([json.loads(b)["deck"]["stats"]["peak_workspaces"] for b in self.site.shares.values()], [7])

    def test_two_first_shares_at_once_use_one_token(self):
        # The other one finishes while this one is still asking.
        def slow_yes(_question):
            online.publish("{}")
            return "y"

        with mock.patch("sys.stdin.isatty", return_value=True), mock.patch("builtins.input", slow_yes):
            self.assertEqual(self.run_cli("share")[0], 0)
        self.assertEqual(len(self.site.shares), 1)

    def test_link_ids_follow_the_same_rule_as_the_website(self):
        self.assertEqual(online._id("A" * 43), "A_6CPJlJrKU_")  # web/tests/lib.test.ts pins the same value

    def test_private_files(self):
        self.share()
        self.assertEqual((self.file.stat().st_mode & 0o777, self.file.parent.stat().st_mode & 0o777), (0o600, 0o700))

    def test_a_deck_says_what_to_do_next(self):
        year = aggregate.default_year(time.time())
        month = datetime.fromtimestamp(time.time() - 300).strftime("%Y-%m")
        for args in ((), ("--hide-names",), ("--month", month)):
            code, out = self.run_cli(*args)
            self.assertEqual(code, 0, out)
            self.assertIn("Covers ", out)
            self.assertIn("press Save image", out)
            self.assertEqual(out.split("Your deck: ")[1].count("\n"), 4, "the path, two next steps and how to keep more events")
            self.assertIn("For a link to your %d numbers, shown to you before anything is sent: cmux-wrapped share\n" % year, out)
        with mock.patch.object(agents, "temporary_copy", return_value=True):
            self.assertIn("sent: uvx git+https://github.com/arushatre/cmux-wrapped share\n", self.run_cli()[1])
        self.file.write_text("{")  # damaged: that is for `share` to explain, and the deck still works
        code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertIn("To update your link with your %d numbers, shown to you before anything is sent: cmux-wrapped share" % year, out)
        self.assertEqual(self.site.requests, [])

    def test_a_temporary_copy_never_names_a_command_it_did_not_leave_behind(self):
        def run():
            said = [self.run_cli()[1], self.run_cli("share", "--yes")[1], self.answer("n", "share")[1]]
            said += [self.run_cli("status")[1], self.run_cli("uninstall")[1], self.run_cli("uninstall", "--purge", "--yes")[1]]
            self.site.answer = (503, {}, b'{"error": "Try later."}')
            said += [self.run_cli("share", "--yes")[1], self.run_cli("unshare")[1]]
            self.site.answer = None
            kept = self.file.read_text()
            self.file.write_text("{")
            said.append(self.run_cli("share", "--yes")[1])
            self.file.write_text(kept)
            with mock.patch("cmux_wrapped.aggregate.build", side_effect=KeyError):
                said.append(self.run_cli()[1])
            with mock.patch("cmux_wrapped.online.payload", return_value={}):
                said.append(self.run_cli("share")[1])
            with mock.patch("cmux_wrapped.cli._log_files", return_value=[]):
                said.append(self.run_cli()[1])
            with mock.patch("sys.platform", "linux"):
                said.append(self.run_cli("install")[1])
            return said

        plain = r"(?<![\w/~.])cmux-wrapped(?: (?:share|unshare|install|uninstall|doctor|--\w+)|$)"
        with mock.patch("sys.platform", "darwin"):
            for text in run():
                self.assertRegex(text, re.compile(plain, re.M))
                self.assertNotIn("uvx", text)
            with mock.patch.object(agents, "temporary_copy", return_value=True):
                for text in run():
                    self.assertNotRegex(text, re.compile(plain, re.M))
                    self.assertIn("uvx git+https://github.com/arushatre/cmux-wrapped", text)

    def test_no_next_step_that_leads_nowhere(self):
        for args in (("--demo",), ("--year", "2001"), ("--output", str(self.home))):
            _, out = self.run_cli(*args)
            self.assertNotIn("Save image", out)
            self.assertNotIn("cmux-wrapped share", out)
        self.write_events([self.hook("2020-03-02 09:00:00", "UserPromptSubmit")])
        code, out = self.run_cli("--year", "2020")  # `share` would not cover it
        self.assertEqual(code, 0, out)
        self.assertIn("Save image", out)
        self.assertNotIn("cmux-wrapped share", out)

    def test_a_damaged_file_is_left_alone(self):
        self.file.parent.mkdir()
        for text in ("", "{", "[]", "{}", '{"token": 5}', '{"token": "short"}', '{"token": "%s\\r\\nX: y"}' % ("a" * 43)):
            self.file.write_text(text)
            for command in (("share", "--yes"), ("unshare",)):
                self.assertIn("damaged", self.fails(*command))
            self.assertIn("damaged", self.run_cli("status")[1])
            self.assertEqual(self.file.read_text(), text)
        self.assertEqual(self.site.requests, [])

    def test_the_token_is_never_printed(self):
        out = self.share()
        token, share = self.token(), id_for(self.token())
        out += self.share()
        status = self.run_cli("status")[1]
        self.assertIn("%s/s/%s\n" % (self.site.url, share), status)
        self.assertNotIn("may be online", status)
        doctor = self.run_cli("doctor")[1]
        for private in (share, self.site.url, "share.json"):
            self.assertNotIn(private, doctor)
        out += status + doctor + self.run_cli()[1] + self.run_cli("--demo")[1] + self.run_cli("uninstall")[1]
        out += self.run_cli("uninstall", "--purge", "--yes")[1] + self.answer("n", "uninstall", "--purge")[1]
        out += self.run_cli("unshare")[1]
        self.assertNotIn(token, out)
        for page in self.file.parent.glob("*"):
            self.assertNotIn(token, page.read_text())
        self.assertIn("Shared link:  none", self.run_cli("status")[1])

    # Failures

    def test_what_the_site_can_answer(self):
        def error(status, text):
            return status, {}, json.dumps({"error": text}).encode()

        self.share()
        token = self.token()
        url = "%s/s/%s" % (self.site.url, id_for(token))
        for answer, words in (
                (error(400, "Update cmux-wrapped."), "The site said no: Update cmux-wrapped."),
                (error(403, "Wrong key."), "Wrong key."), (error(409, "Taken."), "Taken."),
                (error(429, "Try again in an hour."), "Try again in an hour."),
                (error(400, "a\x1b]0;b\x07\r\u202e\u2028c\ud800"), "said no: a]0;bc\n"),
                (error(400, "x" * 5000), "no: " + "x" * 300 + "\n"),
                (error(400, {"a": 1}), "error 400"), ((404, {}, b""), "error 404"),
                ((500, {}, b"<html>oops"), "error 500"), ((503, {}, b"[]"), "error 503")):
            self.site.answer = answer
            # A 404 is no proof that a link is gone: a site without the API answers that too, and the key is the only one.
            for command in (("share", "--yes"), ("unshare",)):
                with self.subTest(answer=answer, command=command):
                    self.assertIn(words, self.fails(*command))
                    self.assertEqual(self.token(), token)
        for reply in (b"", b"<html>", b"[]", b"\xff", b"[" * 60000, b"{}", b'{"url": 5}',
                      json.dumps({"url": "https://evil.example/s/" + id_for(token)}).encode(),
                      json.dumps({"url": url + "\x1b[2J"}).encode(), json.dumps({"url": url + "x"}).encode(),
                      json.dumps({"url": url, "pad": "x" * online.MAX_REPLY}).encode()):
            self.site.answer = (200, {}, reply)
            with self.subTest(reply=reply[:60]):
                out = self.fails("share", "--yes")
                self.assertIn("made no sense", out)
                self.assertNotIn("evil", out)
                self.assertEqual(self.token(), token)

    def test_only_a_claim_link_on_the_same_site_is_printed(self):
        self.share()
        reply = {"url": "%s/s/%s" % (self.site.url, id_for(self.token()))}
        for claim in (None, "https://evil.example/claim#abc", self.site.url + "/claim#a\x1b[2J", self.site.url + ".evil/claim#a",
                      self.site.url + "/other#abc", 7):
            self.site.answer = (200, {}, json.dumps(dict(reply, claim_url=claim)).encode())
            self.assertTrue(self.share().endswith("Your link: %s\n" % reply["url"]), claim)
        self.site.answer = (200, {}, json.dumps(reply).encode())  # already claimed
        self.assertNotIn("leaderboard", self.share())

    def test_a_redirect_never_carries_the_token(self):
        other = self.fake()
        self.share()
        for status in (301, 302, 303, 307, 308):
            self.site.answer = (status, {"Location": other.url + "/api/shares/x"}, b"")
            for command in (("share", "--yes"), ("unshare",)):
                self.assertIn("another address", self.fails(*command))
        self.assertEqual(other.requests, [])

    def test_timeout_and_offline(self):
        self.site.hang = threading.Event()
        with mock.patch.object(online, "TIMEOUT", 0.2):
            started = time.time()
            self.assertIn("Couldn't reach", self.fails("share", "--yes"))
            self.assertIn("may still be online", self.fails("unshare"))
            self.assertLess(time.time() - started, 5)
        self.site.hang.set()
        self.site.close()
        self.assertIn("Check your connection", self.fails("share", "--yes"))
        self.assertIn("may still be online", self.fails("unshare"))

    def test_a_certificate_must_be_trusted(self):
        pem = self.home / "cert.pem"
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost",
                        "-addext", "subjectAltName=DNS:localhost", "-keyout", str(pem) + ".key", "-out", str(pem)],
                       check=True, capture_output=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(str(pem), str(pem) + ".key")
        site = self.fake(context)
        os.environ["CMUX_WRAPPED_SITE"] = site.url
        self.assertIn("real site, so nothing was sent", self.fails("share", "--yes"))
        self.assertEqual(site.requests, [])
        trusting = ssl.create_default_context(cafile=str(pem))
        with mock.patch("ssl.create_default_context", return_value=trusting):
            self.share()
        self.assertEqual(len(site.shares), 1)

    def test_only_https_or_this_mac(self):
        with mock.patch("socket.create_connection", side_effect=AssertionError("connected")) as connect:
            for address in ("", "http://example.com", "http://127.0.0.1.example.com", "http://localhost@example.com",
                            "http://localhost:1@example.com", "ftp://localhost", "https://example.com/path",
                            "https://user@example.com", "https://example.com\n", "HTTP://example.com", "example.com"):
                os.environ["CMUX_WRAPPED_SITE"] = address
                self.assertIn("https", self.fails("share", "--yes"), address)
                self.assertFalse(self.file.exists())
        connect.assert_not_called()
        del os.environ["CMUX_WRAPPED_SITE"]
        self.assertEqual(online.site(), "https://cmux-wrapped.vercel.app")

    # Taking it down

    def test_unshare(self):
        self.assertIn("Nothing from this Mac is online", self.run_cli("unshare")[1])
        self.assertEqual(self.site.requests, [])
        self.share()
        self.site.answer = (503, {}, b'{"error": "Try later."}')
        self.assertIn("may still be online", self.fails("unshare"))
        self.site.answer = None
        for _ in range(2):  # the second time, the site has already forgotten it
            kept = self.file.read_text()
            code, out = self.run_cli("unshare")
            self.assertEqual((code, self.site.shares, self.file.exists()), (0, {}, False))
            self.assertIn("Deleted", out)
            self.assertEqual(self.site.requests[-1][:2], ("DELETE", "/api/shares/" + id_for(json.loads(kept)["token"])))
            self.file.write_text(kept)

    def test_purge_with_a_link_online(self):
        self.share()
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "remove", return_value=True) as remove:
            out = self.fails("uninstall", "--purge", "--yes")
            self.assertIn("cmux-wrapped unshare", out)
            self.assertIn("again without --yes", out)
            code, out, asked = self.answer("n", "uninstall", "--purge")
            self.assertIn("cmux-wrapped unshare", out)
            self.assertEqual((code, len(asked)), (0, 1))
            remove.assert_not_called()
            self.assertTrue(self.file.exists())
            _, out, asked = self.answer("y", "uninstall", "--purge")  # still possible, for someone offline
            self.assertEqual(len(asked), 2)
            self.assertIn("Deleted ~/.cmux-wrapped.", out)
        self.assertFalse(self.file.parent.exists())

    def test_nothing_else_uses_the_internet(self):
        # A fresh Python, which stops at the first import or connection that only `share` and `unshare` may make.
        watch = """if 1:
            import sys
            def watch(event, args):
                if event == "import" and args[0] in ("urllib.request", "http.client", "ssl"):
                    raise AssertionError("imported " + args[0])
                if event == "socket.getaddrinfo" or event == "socket.connect" and not isinstance(args[1], (str, bytes)):
                    raise AssertionError(event)
            sys.addaudithook(watch)
            import importlib, pkgutil, time, cmux_wrapped
            for module in pkgutil.iter_modules(cmux_wrapped.__path__):
                if module.name != "__main__":
                    importlib.import_module("cmux_wrapped." + module.name)
            from cmux_wrapped import cli
            def stop(_): raise SystemExit(0)
            if sys.argv[1] in ("_poll", "_stream"): time.sleep = stop
            sys.exit(cli.main(sys.argv[1:]))"""
        self.share()
        before = len(self.site.requests)
        env = dict(os.environ, CMUX_WRAPPED_DEBUG="1", CMUX_SOCKET_PATH=str(self.home / "none"),
                   PYTHONPATH=os.pathsep.join(p for p in sys.path if p))

        def run(*args):
            return subprocess.run([sys.executable, "-c", watch, *args], env=env, capture_output=True, text=True,
                                  stdin=subprocess.DEVNULL, timeout=60)

        for args in (["--no-open"], ["--demo", "--no-open"], ["status"], ["doctor"], ["install"], ["_poll"], ["_stream"],
                     ["uninstall"], ["uninstall", "--purge", "--yes"], ["share"]):
            done = run(*args)
            self.assertNotIn("AssertionError", done.stderr, args)
            self.assertNotIn("Traceback", done.stderr, args)
        self.assertEqual(len(self.site.requests), before)
        self.assertIn("AssertionError: imported", run("unshare").stderr)  # the watch does work


class ZshTest(Home):
    def test_command_names(self):
        for line, name in (("git commit -m 'secret'", "git"), ("FOO=bar BAZ='a b' npm run x", "npm"),
                           ('TOKEN="a b c" /usr/local/bin/deploy now', "deploy"), ("A=$(echo $(x y) secretz) ls", None), ("A=`x secretz` ls", None),
                           ("files=( topsecret.txt b )", None), ("A=1 B=(x secretz)", None),
                           ("ls|grep x", "ls"), ("TOKEN=abc", None), ("", None), ("# note", None),
                           ("k" * 40, None)):
            self.assertEqual(zsh.command_name(line), name, line)

    def test_history(self):
        t = int(at("2026-03-02 09:00:00"))
        (self.home / ".zsh_history").write_text(
            ": %d:0;git status\n: %d:0;echo one \\\ngit two\n: %d:0;git push\n: 5:0;vim old\n: 6:0;vim old\n" % (t, t, t))
        top = zsh.top_commands(at("2026-01-01 00:00:00"), at("2027-01-01 00:00:00"))
        self.assertEqual(top["list"], [{"name": "git", "count": 2}])
        self.assertEqual((top["from"], top["scope"]), ("2026-03-02", "all terminals"))

    def test_a_time_with_thousands_of_digits_is_skipped(self):
        t, damaged = int(at("2026-03-02 09:00:00")), ": %s:0;git secretz\n" % ("9" * 5000)
        for around, counts in ((": %d:0;git push\n" % t, [{"name": "git", "count": 2}]), ("", None)):
            (self.home / ".zsh_history").write_text(around + damaged + around)
            top = zsh.top_commands(at("2026-01-01 00:00:00"), at("2027-01-01 00:00:00"))
            self.assertEqual(top and top["list"], counts)


class DocsTest(Home):
    def test_the_readme_works_away_from_the_repository(self):
        """PyPI shows it too, and a relative link is dead there."""
        text = (Path(__file__).parent.parent / "README.md").read_text(encoding="utf-8")
        links = re.findall(r"\]\(([^)]*)\)", text)
        self.assertGreater(len(links), 10)
        self.assertEqual([link for link in links if not re.match("https://|#", link)], [])
        for path in re.findall(r"cmux-wrapped/(?:blob/)?main/([^)#]+)\)", text):
            self.assertTrue((Path(__file__).parent.parent / path).is_file(), path)

    def test_shared_decks_use_the_same_personality_names_and_rules(self):
        from cmux_wrapped import aggregate
        source = (Path(__file__).parent.parent / "web/deck/data.ts").read_text(encoding="utf-8")
        for key, name, rule, _ in aggregate.PERSONALITIES:
            self.assertIn('"%s": ["%s", "%s"]' % (key, name, rule), source)

    def test_landing_page_deck_is_current(self):
        from cmux_wrapped import deck
        built = (Path(__file__).parent.parent / "docs" / "demo.html").read_text(encoding="utf-8")
        self.assertEqual(built, deck.render(demo.stats()), "run: python3 scripts/build_docs.py")
