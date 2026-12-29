"""Rebuild docs/demo.html from the sample data. Run after changing the sample, or the deck (which is built first: npm run deck, in web/)."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "src"))

from cmux_wrapped import deck, demo  # noqa: E402

(ROOT / "docs" / "demo.html").write_text(deck.render(demo.stats()), encoding="utf-8")
