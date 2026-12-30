"""Install, remove and inspect the two LaunchAgents."""

from __future__ import annotations

import os
import plistlib
import re
import subprocess
import sys
import time
from pathlib import Path
from typing import Optional

from . import paths

JOBS = {"stream": "_stream", "poller": "_poll"}
SOURCE = "git+https://github.com/arushatre/cmux-wrapped"


def label(job: str) -> str:
    # The prefix can be changed so that tests never touch a real install.
    return "%s.%s" % (os.environ.get("CMUX_WRAPPED_LABEL_PREFIX", "cmux-wrapped"), job)


def plist_path(job: str) -> Path:
    return Path.home() / "Library" / "LaunchAgents" / (label(job) + ".plist")


def log_path(job: str) -> Path:
    return paths.data_dir() / (job + ".log")


def temporary_copy() -> bool:
    """True inside a uvx or `pipx run` environment, which can be cleaned up at any time."""
    parts = set(Path(sys.prefix).parts)
    return bool(parts & {"archive-v0", "environments-v2", "builds-v0", ".cache", "Caches"})


def command(arguments: str = "") -> str:
    """How to run this again. A temporary copy leaves no `cmux-wrapped` command behind."""
    return ("uvx " + SOURCE if temporary_copy() else "cmux-wrapped") + " " + arguments


def plist(job: str) -> dict:
    env = {"HOME": str(Path.home())}
    for key in ("CLAUDE_CONFIG_DIR", "CMUX_AGENT_HOOK_STATE_DIR"):
        if os.environ.get(key):
            env[key] = os.environ[key]
    # Every cmux terminal sets this. Pin it only if it isn't where we'd look anyway.
    if os.environ.get("CMUX_SOCKET_PATH") and paths.socket_path() != paths.discovered_socket():
        env["CMUX_SOCKET_PATH"] = os.environ["CMUX_SOCKET_PATH"]
    return {
        "Label": label(job),
        "ProgramArguments": [os.path.abspath(sys.executable), "-m", "cmux_wrapped", JOBS[job]],
        "EnvironmentVariables": env,
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": 10,
        "ProcessType": "Background",
        "Umask": 0o077,
        "StandardOutPath": str(log_path(job)),
        "StandardErrorPath": str(log_path(job)),
    }


def _launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True)


def _domain() -> str:
    return "gui/%d" % os.getuid()


def stop(job: str) -> None:
    _launchctl("bootout", "%s/%s" % (_domain(), label(job)))
    for _ in range(50):  # bootout returns before the job is gone
        if not loaded(job):
            return
        time.sleep(0.1)


def start(job: str) -> bool:
    """Write the plist and load it. Each job is handled alone, so one can't stop the other."""
    path = plist_path(job)
    path.parent.mkdir(parents=True, exist_ok=True)
    paths.ensure_data_dir()
    stop(job)
    # launchd would create the log readable by everyone, so make it first.
    os.close(os.open(log_path(job), os.O_WRONLY | os.O_CREAT, 0o600))
    paths.write_atomic(path, plistlib.dumps(plist(job)).decode("utf-8"))
    return _launchctl("bootstrap", _domain(), str(path)).returncode == 0


def remove(job: str) -> bool:
    stop(job)
    try:
        plist_path(job).unlink()
        return True
    except FileNotFoundError:
        return False


def loaded(job: str) -> bool:
    return _launchctl("print", "%s/%s" % (_domain(), label(job))).returncode == 0


def pid(job: str) -> Optional[int]:
    match = re.search(r"^\s*pid = (\d+)", _launchctl("print", "%s/%s" % (_domain(), label(job))).stdout, re.M)
    return int(match.group(1)) if match else None


def last_words(job: str) -> str:
    try:
        lines = log_path(job).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return ""
    return lines[-1] if lines else ""
