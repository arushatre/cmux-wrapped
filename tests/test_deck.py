"""What the deck page itself does: its security policy, and which names reach a saved image."""

import base64
import hashlib
import json
import re
import shutil
import subprocess
import unittest
from html import unescape
from pathlib import Path

from cmux_wrapped import aggregate, deck, demo, online
from tests.helpers import Home, at

ROOT = Path(__file__).resolve().parent.parent

# Draws every image the way the page does, from the deck's own source, on a canvas that only notes the words.
SAVE = r"""
const drawn = [];
globalThis.document = { createElement: () => ({ getContext: () => new Proxy({ font: "", measureText: (t) => ({ width: t.length * 10 }), fillText: (t) => drawn.push(t),
  createLinearGradient: () => ({ addColorStop() {} }) }, { get: (o, k) => k in o ? o[k] : () => {} }) }) };
const [{ readData }, { coverage, forImage, makeCards, offersNames }, { paint }] = await Promise.all(["data", "cards", "image"].map((name) => import(`${process.argv[1]}/${name}.ts`)));
const data = readData(JSON.parse(require("fs").readFileSync(0, "utf8"))), deck = makeCards(data);
const text = (at, named, height) => { drawn.length = 0; paint(forImage(deck, at, named), { height, coverage: coverage(data.stats) }); return drawn.join("|").replace(/\|([ ,.])\|/g, "$1").replace(/\u200b/g, ""); }; // Numbers are drawn in pieces.
process.stdout.write(JSON.stringify(deck.cards.map((card, at) => ({ lead: card.lead, images: [text(at, false), text(at, true)], summary: text(at, false, 1350), box: offersNames(card, data) }))));
"""


CHROME = shutil.which("google-chrome") or "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# Goes through the real page: opens each card, saves its image with the box as it comes and then ticked, and leaves what was drawn as the page.
PRESS = r"""
addEventListener("load", async () => {
  const find = (selector) => document.querySelector(selector), out = [], pause = () => new Promise((done) => setTimeout(done, 700));
  let drawn = [];
  CanvasRenderingContext2D.prototype.fillText = (t) => { drawn.push(t); };
  HTMLAnchorElement.prototype.click = () => {}; // No file is saved.
  let copied, size, started, refuse = false;
  // Chrome's virtual clock doesn't wait for a picture that is made in the background, so make it at once.
  HTMLCanvasElement.prototype.toBlob = function (done, type) { size = [this.width, this.height]; done(new Blob([Uint8Array.from(atob(this.toDataURL(type).split(",")[1]), (c) => c.charCodeAt(0))], { type })); };
  const clipboard = { write: async ([item]) => { started = true; if (refuse) throw new DOMException("no", "NotAllowedError"); copied = await item.getType("image/png"); } };
  const offer = (value) => Object.defineProperty(navigator, "clipboard", { value, configurable: true }); // Nobody's own clipboard is replaced.
  offer(clipboard);
  while (!find(".card")) await pause();
  const button = (...names) => [...document.querySelectorAll("button")].find((b) => names.includes(b.textContent));
  const copy = async () => { drawn = []; copied = null; started = false; button("Copy image", "Copied").click(); const atOnce = started; await pause(); return { atOnce, words: drawn.join("").replace(/\u200b/g, ""), says: button("Copy image", "Copied").textContent, spoken: find("[aria-live]").textContent, note: find(".note")?.textContent ?? "", size: copied && [copied.type, copied.size > 10000, ...size] }; };
  const save = async () => { drawn = []; [...document.querySelectorAll("button")].find((b) => b.textContent === "Save image").click(); await pause(); await pause(); await pause(); return drawn.join("").replace(/\u200b/g, ""); };
  for (const tab of document.querySelectorAll(".deck-tabs button")) {
    tab.click(); await pause();
    const card = { tab: tab.textContent, spoken: tab.getAttribute("aria-label"), lead: find(".card .lead").textContent, box: !!find(".deck-bar input"), unticked: await save(), copy: await copy() };
    if (card.box) { find(".deck-bar input").click(); await pause(); card.ticked = await save(); card.tickedCopy = await copy(); find(".deck-bar input").click(); await pause(); }
    out.push(card);
  }
  const later = () => new Promise((done) => setTimeout(done, 7000)), failed = {}, Item = ClipboardItem, toBlob = HTMLCanvasElement.prototype.toBlob;
  failed.twice = [await copy(), await copy()];
  await later(); refuse = true; failed.refused = await copy(); await later(); failed.gone = find(".note") === null; refuse = false;
  offer(undefined); failed.none = await copy(); await later(); offer(clipboard);
  delete globalThis.ClipboardItem; failed.old = await copy(); await later(); globalThis.ClipboardItem = Item;
  HTMLCanvasElement.prototype.toBlob = (done) => done(null); failed.undrawn = await copy(); await later(); HTMLCanvasElement.prototype.toBlob = toBlob;
  failed.after = await copy();
  out.push(failed);
  document.body.textContent = JSON.stringify(out);
});
"""


def runs_typescript():
    """The deck's source is TypeScript, which Node runs as it is from 22.18."""
    node = shutil.which("node")
    version = subprocess.run([node, "-p", "process.versions.node"], capture_output=True, text=True).stdout if node else "0.0"
    return tuple(map(int, version.split(".")[:2])) >= (22, 18)


class DeckTest(Home):
    def test_the_deck_may_load_nothing(self):
        html = deck.render(demo.stats())
        policies = re.findall(r'<meta http-equiv="Content-Security-Policy" content="([^"]*)">', html)
        # The one script and the one style in the file, by hash, so that nothing else can run, whatever the data holds.
        script, style = (re.findall(r"<%s>(.*?)</%s>" % (tag, tag), html, re.S) for tag in ("script", "style"))
        self.assertEqual((len(script), len(style)), (1, 1))
        sha = ["'sha256-%s'" % base64.b64encode(hashlib.sha256(text.encode()).digest()).decode() for text in script + style]
        self.assertEqual(policies, ["default-src 'none'; script-src %s; style-src %s; font-src data:; img-src data: blob:; "
                                    "base-uri 'none'; form-action 'none'" % tuple(sha)])
        self.assertIsNone(re.search(r"url\((?!data:)|@import", style[0]))
        # A policy covers only what comes after it.
        self.assertLess(html.index(policies[0]), min(html.index("<style"), html.index("<script")))

    def test_the_built_deck_is_as_new_as_its_source(self):
        """The same sum as in web/scripts/build-deck.mjs. It goes by content, because Git doesn't keep file times."""
        web = ROOT / "web"
        files = [p for p in (web / "deck").rglob("*") if p.suffix in (".ts", ".tsx", ".css", ".html", ".woff2")]
        names = sorted(p.relative_to(web).as_posix() for p in files + [web / "scripts/build-deck.mjs", web / "package.json"])
        source = hashlib.sha256("".join("%s\0%s\n" % (n, hashlib.sha256((web / n).read_bytes()).hexdigest()) for n in names).encode())
        self.assertIn('<meta name="deck-source" content="%s">' % source.hexdigest(), deck.render({}), "run: npm run deck, in web/")

    def custom_agents(self):
        """20 minutes of one custom agent, 1 of another and 1 of Claude, with W1 left alone for 3 days.
        Each has a second session the next day, and there are 20 prompts on 3 days: enough for a personality and a top project."""
        records = [self.event("2026-03-0%d 08:00:00" % day, "workspace.selected", ws="W1", cwd="/work/spacesecret")
                   for day in (2, 5)]
        for clock, agent in ((9, "botsecret"), (10, "acmesecret"), (11, "claude")):
            end = "20" if agent == "botsecret" else "01"
            records += [self.hook("2026-03-02 %02d:00:00" % clock, "UserPromptSubmit", agent, agent, cwd="/work/projectsecret"),
                        self.hook("2026-03-02 %02d:10:00" % clock, "PreToolUse", agent, agent, tool_name="Bash")
                        if end == "20" else self.hook("2026-03-02 %02d:00:30" % clock, "PreToolUse", agent, agent, tool_name="Bash"),
                        self.hook("2026-03-02 %02d:%s:00" % (clock, end), "Stop", agent, agent)]
            records.append(self.hook("2026-03-03 %02d:00:00" % clock, "UserPromptSubmit", agent + "2", agent, cwd="/work/projectsecret"))
        records += [self.hook("2026-03-04 12:%02d:00" % i, "UserPromptSubmit", cwd="/work/projectsecret") for i in range(14)]
        self.write_events(records)

    def test_hidden_names_include_custom_agents(self):
        self.custom_agents()
        shown, hidden = (aggregate.build(2026, hide_names=h, now=at("2026-03-10 00:00:00")) for h in (False, True))
        self.assertIn("botsecret", json.dumps(shown))
        self.assertNotIn("secret", deck.render(hidden))
        s = hidden["stats"]
        self.assertEqual(s["agents"]["list"], [{"agent": "other", "sessions": 4, "prompts": 4},
                                               {"agent": "claude", "sessions": 3, "prompts": 16}])
        self.assertEqual(s["longest_run"]["agent"], "other")
        self.assertEqual(s["personality"], shown["stats"]["personality"])  # three agents, however they are shown
        self.assertEqual(s["personality"]["key"], "talent-agent")

    def cards(self, stats=None):
        stats = stats or aggregate.build(2026, now=at("2026-03-10 00:00:00"))
        done = subprocess.run(["node", "--input-type=commonjs", "-e", "(async () => {%s})()" % SAVE, str(ROOT / "web/deck")],
                              input=json.dumps(stats), capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(done.returncode, 0, done.stderr[-2000:])
        return json.loads(done.stdout)

    @unittest.skipUnless(runs_typescript(), "needs Node 22.18 or newer to run the deck's source")
    def test_the_shared_page_has_a_waiting_card_only_if_the_macs_own_deck_does(self):
        # Five requests in five sessions. Each answer comes after 10 minutes, and the rest have no known end.
        for answered in range(4):
            events = [self.hook("2026-03-02 09:0%d:00" % i, "PermissionRequest", "s%d" % i, request="r%d" % i) for i in range(5)]
            events += [self.hook("2026-03-02 09:1%d:00" % i, "PermissionRequest", "s%d" % i, request="r%d" % i, phase="completed",
                                 result={"status": "resolved", "decision": {"kind": "permission", "mode": "once"}}) for i in range(answered)]
            self.write_events(events)
            sent = online.payload(at("2026-03-05 12:00:00"))
            self.assertEqual(sent["deck"]["stats"].get("waited_seconds"), 600 * answered if answered > 1 else None)
            self.assertEqual((sent["deck"]["stats"]["requests"], sent["deck"]["stats"]["answered"]), (5, answered))
            for data in (aggregate.build(2026, now=at("2026-03-05 12:00:00")), sent):
                self.assertEqual("Your agents waited on you for" in [c["lead"] for c in self.cards(data)], answered > 1)

    @unittest.skipUnless(runs_typescript(), "needs Node 22.18 or newer to run the deck's source")
    def test_an_agent_named_like_a_part_of_javascript_is_a_custom_agent(self):
        self.write_events([self.hook("2026-03-02 09:0%d:00" % i, hook, "s", "constructor")
                           for i, hook in ((0, "UserPromptSubmit"), (6, "Stop"))])
        safe, real = ("".join(card["images"][i] for card in self.cards()) for i in (0, 1))
        self.assertNotIn("native code", safe + real)
        self.assertNotIn("constructor", safe)
        self.assertIn("|constructor|1 session", real)
        self.assertIn("|Other agents|1 session", safe)

    @unittest.skipUnless(runs_typescript(), "needs Node 22.18 or newer to run the deck's source")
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
        self.assertIn("Other agents|4 sessions", named["acmesecret"])
        self.assertIn("one of your other agents", "".join(c["images"][0] for c in cards))

    @unittest.skipUnless(Path(CHROME).exists(), "needs Google Chrome")
    def test_the_page_puts_names_in_an_image_only_once_its_box_is_ticked(self):
        self.custom_agents()
        html = deck.render(aggregate.build(2026, now=at("2026-03-10 00:00:00")))
        page = self.home / "deck.html"  # Without its policy, which would refuse the script that presses the buttons.
        page.write_text(re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>', "", html).replace("</body>", "<script>%s</script></body>" % PRESS), encoding="utf-8")
        for start in range(3):  # On GitHub, Chrome once ended without a word, before it opened anything. No page can cause that, so it is started again.
            done = subprocess.run([CHROME, "--headless=new", "--user-data-dir=%s" % (self.home / ("chrome%d" % start)), "--use-mock-keychain", "--no-first-run", "--window-size=1200,900",
                                   "--virtual-time-budget=240000", "--dump-dom", page.as_uri()], capture_output=True, text=True, encoding="utf-8", timeout=120)
            if done.stdout or done.stderr:
                break
        found = re.search(r"<body>(\[.*\])</body>", done.stdout, re.S)
        self.assertTrue(found, "Chrome ended with %s after %d starts: %s" % (done.returncode, start + 1, done.stdout[-500:] + done.stderr[-1000:]))
        *cards, copies = json.loads(unescape(found.group(1)))
        self.assertGreater(len(cards), 5)
        for card in cards:
            self.assertIn(card["tab"], card["spoken"], "somebody who says what the tab shows can't open it")
            self.assertNotIn("secret", card["unticked"], card["lead"])
            self.assertTrue(card["unticked"], card["lead"])
        self.assertIn("projectsecret", "".join(card.get("ticked", "") for card in cards))
        self.assertTrue(all("secret" in card["ticked"] for card in cards if card["box"]))
        # A copy is the saved picture, with names under the same box. Safari refuses one that starts any later than the click.
        good = [(card["copy"], card["unticked"]) for card in cards] + [(card["tickedCopy"], card["ticked"]) for card in cards if card["box"]]
        for copy, saved in good + [(copy, cards[-1]["unticked"]) for copy in copies["twice"] + [copies["after"]]]:
            self.assertEqual(copy, {"atOnce": True, "words": saved, "says": "Copied", "spoken": "Image copied", "note": "", "size": ["image/png", True, 1080, 1920]})
        for why in ("refused", "none", "old", "undrawn"):
            self.assertEqual(copies[why]["says"], "Copy image", why)
            self.assertIn("Use Save image instead", copies[why]["note"], why)
            self.assertEqual(copies[why]["spoken"], copies[why]["note"], why)
            self.assertIsNone(copies[why]["size"], why)
        self.assertTrue(copies["gone"], "the message goes away again")


if __name__ == "__main__":
    unittest.main()
