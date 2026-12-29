"""What the deck page itself does: its security policy, and which names reach a saved image."""

import json
import re
import shutil
import subprocess
import unittest

from cmux_wrapped import aggregate, deck, demo
from tests.helpers import Home, at

# Just enough of a browser for the page's own script: every part of the page answers anything, and text drawn on a
# canvas is noted.
BROWSER = r"""
const drawn = [], ids = {}, box = { checked: false };
function part(kept = {}) {
  return new Proxy(function () {}, {
    get: (_, k) => k in kept ? kept[k] : k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* () {} : part(),
    set: (_, k, v) => { kept[k] = v; return true; }, apply: () => part() });
}
const canvas = { getContext: () => part({ measureText: (t) => ({ width: t.length * 10 }), fillText: (t) => drawn.push(t) }) };
ids.stats = { textContent: require("fs").readFileSync(0, "utf8") };
ids.names = part({ querySelector: () => box });
globalThis.document = part({ getElementById: (id) => ids[id] = ids[id] || part(), createElement: () => part({ ...canvas }) });
Object.assign(globalThis, { addEventListener() {}, getComputedStyle: () => part(), history: part(), innerWidth: 1000, innerHeight: 800, location: { hash: "" } });
"""
SAVE = r"""
const text = (press) => { drawn.length = 0; press(); return drawn.join("|").replace(/\u200b/g, ""); };
const out = cards.map((card, i) => {
  show(i, false);
  const saved = [false, true].map((on) => { box.checked = on; return text(save); });
  return { lead: card.lead, images: saved, summary: text($("post").onclick), box: !$("names").hidden };
});
process.stdout.write(JSON.stringify(out));
"""


class DeckTest(Home):
    def test_the_deck_may_load_nothing(self):
        html = deck.render(demo.stats())
        policies = re.findall(r'<meta http-equiv="Content-Security-Policy" content="([^"]*)">', html)
        self.assertEqual(policies, ["default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; "
                                    "font-src data:; img-src data: blob:"])
        # A policy covers only what comes after it.
        self.assertLess(html.index(policies[0]), min(html.index("<style"), html.index("<script")))

    def custom_agents(self):
        """20 minutes of one custom agent, 1 of another and 1 of Claude, in two projects, with W1 left alone for 3 days."""
        records = [self.event("2026-03-0%d 08:00:00" % day, "workspace.selected", ws="W1", cwd="/work/spacesecret")
                   for day in (2, 5)]
        for clock, agent in ((9, "botsecret"), (10, "acmesecret"), (11, "claude")):
            end = "20" if agent == "botsecret" else "01"
            records += [self.hook("2026-03-02 %02d:00:00" % clock, "UserPromptSubmit", agent, agent, cwd="/work/projectsecret"),
                        self.hook("2026-03-02 %02d:10:00" % clock, "PreToolUse", agent, agent, tool_name="Bash")
                        if end == "20" else self.hook("2026-03-02 %02d:00:30" % clock, "PreToolUse", agent, agent, tool_name="Bash"),
                        self.hook("2026-03-02 %02d:%s:00" % (clock, end), "Stop", agent, agent)]
        self.write_events(records)

    def test_hidden_names_include_custom_agents(self):
        self.custom_agents()
        shown, hidden = (aggregate.build(2026, hide_names=h, now=at("2026-03-10 00:00:00")) for h in (False, True))
        self.assertIn("botsecret", json.dumps(shown))
        self.assertNotIn("secret", deck.render(hidden))
        s = hidden["stats"]
        self.assertEqual(s["agents"]["list"], [{"agent": "other", "sessions": 2, "prompts": 2},
                                               {"agent": "claude", "sessions": 1, "prompts": 1}])
        self.assertEqual(s["longest_run"]["agent"], "other")
        self.assertEqual(s["personality"], shown["stats"]["personality"])  # three agents, however they are shown
        self.assertEqual(s["personality"]["key"], "talent-agent")

    def cards(self):
        stats = aggregate.build(2026, now=at("2026-03-10 00:00:00"))
        script = re.findall(r"<script>(.*?)</script>", deck.render(stats), re.S)[0]
        done = subprocess.run(["node", "-e", BROWSER + script + SAVE], input=json.dumps(stats), capture_output=True,
                              text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        return json.loads(done.stdout)

    @unittest.skipUnless(shutil.which("node"), "needs Node to run the page's script")
    def test_an_agent_named_like_a_part_of_javascript_is_a_custom_agent(self):
        self.write_events([self.hook("2026-03-02 09:0%d:00" % i, hook, "s", "constructor")
                           for i, hook in ((0, "UserPromptSubmit"), (6, "Stop"))])
        safe, real = ("".join(card["images"][i] for card in self.cards()) for i in (0, 1))
        self.assertNotIn("native code", safe + real)
        self.assertNotIn("constructor", safe)
        self.assertIn("|constructor|1 session", real)
        self.assertIn("|Other agents|1 session", safe)

    @unittest.skipUnless(shutil.which("node"), "needs Node to run the page's script")
    def test_saved_images_have_real_names_only_when_asked(self):
        self.custom_agents()
        cards = self.cards()
        named = {}
        for card in cards:
            safe, real = card["images"]
            self.assertNotIn("secret", safe + card["summary"], card["lead"])
            self.assertEqual(card["box"], "secret" in real, card["lead"])  # the choice is offered where it matters
            named.update({word: safe for word in re.findall("[a-z]+secret", real)})
        self.assertEqual(set(named), {"projectsecret", "spacesecret", "botsecret", "acmesecret"})
        self.assertIn("Project A", named["projectsecret"])
        self.assertIn("Workspace A", named["spacesecret"])
        self.assertIn("Other agents|2 sessions", named["acmesecret"])
        self.assertIn("one of your other agents", "".join(c["images"][0] for c in cards))


if __name__ == "__main__":
    unittest.main()
