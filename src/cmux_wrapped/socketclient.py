"""A minimal client for cmux's control socket: one JSON request per connection."""

from __future__ import annotations

import json
import socket

from . import paths


class Refused(Exception):
    """cmux answered, and the answer was no. Retrying soon won't help."""


def connect(method: str, params: dict, timeout: float):
    """Send one request and return (socket, reader)."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(str(paths.socket_path()))
        try:
            s.sendall(json.dumps({"id": "cmux-wrapped", "method": method, "params": params}).encode() + b"\n")
        except BrokenPipeError:
            pass  # a refusal can close our side first; its message is still readable
        return s, s.makefile("rb")
    except BaseException:
        s.close()
        raise


def parse(line: bytes) -> dict:
    """One reply line. Raises Refused for a denial, OSError for a dropped connection."""
    if not line.endswith(b"\n"):
        raise ConnectionError("cmux closed the connection")
    try:
        value = paths.parse_json(line)
    except ValueError:
        # A denial is plain text: "ERROR: Access denied - only processes started inside cmux can connect"
        raise Refused(line.decode("utf-8", "replace").strip()) from None
    if not isinstance(value, dict) or value.get("ok") is False:
        raise Refused("cmux rejected the request")
    return value


def request(method: str, params: dict) -> dict:
    s, reader = connect(method, params, timeout=5)
    with s, reader:
        result = parse(reader.readline()).get("result")
        return result if isinstance(result, dict) else {}
