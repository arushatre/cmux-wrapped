"""Every location we read or write, resolved at run time."""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path


def cmux_dir() -> Path:
    return Path.home() / ".cmuxterm"


def hook_dir() -> Path:
    override = os.environ.get("CMUX_AGENT_HOOK_STATE_DIR", "").strip()
    return Path(override).expanduser() if override else cmux_dir()


def claude_projects() -> Path:
    override = os.environ.get("CLAUDE_CONFIG_DIR", "").strip()
    return (Path(override).expanduser() if override else Path.home() / ".claude") / "projects"


def data_dir() -> Path:
    return Path.home() / ".cmux-wrapped"


def discovered_socket() -> Path:
    """The socket cmux says it last used, or its default."""
    state = Path.home() / ".local" / "state" / "cmux"
    for marker in (state / "last-socket-path",
                   Path.home() / "Library" / "Application Support" / "cmux" / "last-socket-path"):
        try:
            text = marker.read_text(encoding="utf-8").strip()
        except (OSError, UnicodeDecodeError):
            continue
        if text:
            return Path(text)
    return state / "cmux.sock"


def socket_path() -> Path:
    override = os.environ.get("CMUX_SOCKET_PATH", "").strip()
    return Path(override).expanduser() if override else discovered_socket()


def ensure_data_dir() -> Path:
    path = data_dir()
    path.mkdir(mode=0o700, parents=True, exist_ok=True)
    path.chmod(0o700)
    return path


def write_atomic(path: Path, text: str) -> None:
    """Replace path in one step, readable only by its owner (mkstemp makes 0600 files)."""
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".")
    try:
        # A log can hold a lone surrogate ("\ud800"), which UTF-8 can't write. It becomes "?".
        with os.fdopen(fd, "w", encoding="utf-8", errors="replace") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def parse_json(text):
    """json.loads, with nesting too deep to read as one more way of being damaged: a ValueError."""
    try:
        return json.loads(text)
    except RecursionError:
        raise ValueError("nested too deeply") from None


def read_json(path: Path) -> dict:
    """A JSON object from path, or {} if it is missing or damaged."""
    try:
        value = parse_json(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}
