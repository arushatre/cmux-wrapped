"""Put stats into the built deck, which is one self-contained HTML file. Its source is web/deck."""

from __future__ import annotations

import json
from importlib import resources


def render(stats: dict) -> str:
    # "<" is escaped so that no folder name can close the script element.
    data = json.dumps(stats, ensure_ascii=False).replace("<", "\\u003c")
    page = resources.files(__package__).joinpath("deck.html").read_text(encoding="utf-8")
    return page.replace("__STATS__", data)
