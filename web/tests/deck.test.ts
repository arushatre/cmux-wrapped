// The deck the website draws is the Python package's own. Run with: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { COMMAND, DECK, PERSONALITIES } from "../lib/deck.ts";
import { BG, BLACK, contrast, GLOW, GRADIENT, GRADIENT_TEXT, shade, SURFACE } from "../deck/charts.ts";
import { makeCards } from "../deck/cards.ts";
import { readData } from "../deck/data.ts";
import { checkUpload } from "../lib/upload.ts";

const web = path.resolve(import.meta.dirname, "..");

test("the website's sample deck is the project's own", () => {
  assert(readFileSync(`${web}/old/demo.html`).equals(readFileSync(`${web}/../docs/demo.html`)));
});

// If a font changes, make its TrueType copy again, then update its hash here:
// uvx --from "fonttools[woff]" fonttools ttLib.woff2 decompress -o fonts/text.ttf old/text.woff2
test("the preview image's fonts were made from the deck's", () => {
  for (const [name, woff2, ttf] of [
    ["display", "c04cf58a2366f80c", "680df292b98d9322"],
    ["text", "37e8680a12e38c0f", "5aef3f93b5601341"],
  ]) {
    const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
    assert.deepEqual([hash(`${web}/old/${name}.woff2`), hash(`${web}/fonts/${name}.ttf`)], [woff2, ttf], name);
  }
});

test("everything read out of the template is found", () => {
  assert.match(COMMAND, /^uvx \S*cmux-wrapped$/);
  assert.equal(PERSONALITIES.size, 10);
  const days = { from: "2026-12-28", to: "2026-12-28" };
  for (const personality of PERSONALITIES.keys())
    checkUpload({ schema_version: 1, deck: { range: days, ranges: {}, personality, agents: [], stats: {} }, periods: [] }, Date.parse("2026-12-28T12:00Z"));
  assert.equal(PERSONALITIES.get("air-traffic"), "The Air Traffic Controller");
  for (const [part, times] of [["__STATS__", 1], ["<title>cmux Wrapped</title>", 1], ["_FONT__", 0], ["http-equiv", 0]] as const)
    assert.equal(DECK.split(part).length - 1, times, part);
});

test("every label on every chart can be read on what is behind it", () => {
  const stats = JSON.parse(/<script id="stats" type="application\/json">(.*?)<\/script>/.exec(readFileSync(`${web}/../docs/demo.html`, "utf8"))![1]);
  let labels = 0;
  for (const card of makeCards(readData(stats)).cards) for (const [w, h] of [[640, 700], [330, 260], [880, 900]]) {
    const items = card.chart(w, h);
    for (const [i, it] of items.entries()) if (it.text !== undefined) {
      const x = it.x + (it.anchor === "end" ? -1 : it.anchor ? 0 : 1), y = it.y - it.size * .35;
      const under = items.slice(0, i).findLast((m) => m.text === undefined && x >= m.x && x <= m.x + m.w && y >= m.y && y <= m.y + m.h)?.fill ?? (card.gradient ? BG : SURFACE);
      for (const ink of it.fill === GLOW ? GRADIENT_TEXT : [it.fill]) for (const ground of under === GLOW ? GRADIENT : [under])
        assert(contrast(ink, ground) >= 4.5, `${card.tab}: "${it.text}" is ${contrast(ink, ground).toFixed(2)}:1`);
      labels++;
    }
  }
  assert(labels > 200, "too few labels to prove anything");
  for (let t = 0; t <= 1; t += .02) assert(contrast(BLACK, shade(t)) >= 4.5, `black on the gradient at ${t}`);
});
