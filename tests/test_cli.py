import contextlib
import io
import json
import os
import re
from pathlib import Path
from unittest import mock

from cmux_wrapped import agents, cli, demo, zsh
from tests.helpers import Home, at


class CliTest(Home):
    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cli.main([*args, "--no-open"] if not args or args[0].startswith("-") else list(args))
        return code, out.getvalue()

    def stats(self, name):
        html = (self.home / ".cmux-wrapped" / name).read_text()
        return json.loads(re.search(r'<script id="stats"[^>]*>(.*?)</script>', html, re.S).group(1))

    def test_no_cmux(self):
        self.cmux.rmdir()
        code, out = self.run_cli()
        self.assertEqual(code, 1)
        self.assertIn("--demo", out)
        self.assertNotIn("Traceback", out)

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
            self.event("2026-03-02 09:09:00", "workspace.selected", ws="W2", previous_workspace_id="W1", cwd="/work/alpha")])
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

    def test_purge_deletes_only_our_folder(self):
        self.write(self.home / ".cmux-wrapped" / "events.jsonl", [])
        with mock.patch("sys.platform", "darwin"), mock.patch.object(agents, "remove", return_value=True):
            self.run_cli("uninstall")
            self.assertTrue((self.home / ".cmux-wrapped").exists())
            self.run_cli("uninstall", "--purge", "--yes")
        self.assertFalse((self.home / ".cmux-wrapped").exists())
        self.assertTrue(self.cmux.exists())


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


class DocsTest(Home):
    def test_landing_page_deck_is_current(self):
        from cmux_wrapped import deck
        built = (Path(__file__).parent.parent / "docs" / "demo.html").read_text(encoding="utf-8")
        self.assertEqual(built, deck.render(demo.stats()), "run: python3 scripts/build_docs.py")
