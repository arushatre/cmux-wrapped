"""Put stats into the template as one self-contained HTML file."""

from __future__ import annotations

import base64
import json
from importlib import resources


def _asset(name: str) -> bytes:
    return resources.files(__package__).joinpath(name).read_bytes()


def render(stats: dict) -> str:
    # "<" is escaped so that no folder name can close the script element.
    data = json.dumps(stats, ensure_ascii=False).replace("<", "\\u003c")
    html = _asset("template.html").decode("utf-8")
    for name in ("display", "text"):
        html = html.replace("__%s_FONT__" % name.upper(), base64.b64encode(_asset("assets/%s.woff2" % name)).decode())
    return html.replace("__STATS__", data)
