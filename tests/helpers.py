"""Fixture builders. All data here is invented."""

import json
import os
import shutil
import tempfile
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

ZONE = "America/New_York"


def at(text):
    """Epoch seconds for a local time like '2026-03-02 09:00:00'."""
    return datetime.fromisoformat(text).timestamp()


def utc(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds")[:-6] + "Z"


class Home(unittest.TestCase):
    """A throwaway home folder with a space in its path and a fixed timezone."""

    def setUp(self):
        self.home = Path(tempfile.mkdtemp(prefix="cmux wrapped "))
        self.addCleanup(shutil.rmtree, self.home, True)
        saved = dict(os.environ)

        def restore():
            os.environ.clear()
            os.environ.update(saved)
            time.tzset()

        self.addCleanup(restore)
        for key in ("CMUX_SOCKET_PATH", "CMUX_AGENT_HOOK_STATE_DIR", "CLAUDE_CONFIG_DIR", "HISTFILE", "ZDOTDIR"):
            os.environ.pop(key, None)
        os.environ.update(HOME=str(self.home), TZ=ZONE)
        time.tzset()
        self.cmux = self.home / ".cmuxterm"
        self.cmux.mkdir()
        self.seq = 0

    def event(self, when, name, boot="B1", ws=None, win=None, **payload):
        self.seq += 1
        return {"type": "event", "boot_id": boot, "id": "%s-%d" % (boot, self.seq), "seq": self.seq,
                "name": name, "category": name.split(".")[0], "source": "test",
                "occurred_at": utc(at(when) if isinstance(when, str) else when),
                "workspace_id": ws, "window_id": win, "surface_id": None, "pane_id": None, "payload": payload}

    def hook(self, when, hook, session="s1", agent="claude", ws="W1", cwd="/work/alpha", request=None,
             phase="received", **extra):
        return self.event(when, "agent.hook." + hook, ws=ws, hook_event_name=hook, _source=agent,
                          session_id="%s-%s" % (agent, session), cwd=cwd, phase=phase,
                          _opencode_request_id=request or "r%d" % self.seq, **extra)

    def typed(self, when, count=1):
        """Prompts a second apart, in no workspace, so that they are a visit to none."""
        return [self.event(at(when) + i, "workspace.prompt.submitted", message_length=4) for i in range(count)]

    def keyed(self, start, end, win="N1", ws="W1", count=1, boot="B1"):
        return [self.event(start, "window.keyed", boot, ws, win, workspace_count=count),
                self.event(end, "window.unkeyed", boot, ws, win, workspace_count=count)]

    def write(self, path, records, tail=""):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("".join(json.dumps(r) + "\n" for r in records) + tail)

    def write_events(self, records, tail=""):
        self.write(self.cmux / "events.jsonl", records, tail)
