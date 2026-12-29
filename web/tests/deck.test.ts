// The deck the website draws is the Python package's own. Run with: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { COMMAND, DECK, PERSONALITIES } from "../lib/deck.ts";
import { checkUpload } from "../lib/upload.ts";

const web = path.resolve(import.meta.dirname, ".."), source = path.resolve(web, "../src/cmux_wrapped");

test("the website's template, fonts and sample deck are the project's own", () => {
  const files = { "demo.html": "../../docs/demo.html", "display.woff2": "assets/display.woff2", "template.html": "template.html", "text.woff2": "assets/text.woff2" };
  assert.deepEqual(readdirSync(`${web}/deck`).sort(), Object.keys(files));
  for (const [copy, original] of Object.entries(files)) assert(readFileSync(`${web}/deck/${copy}`).equals(readFileSync(`${source}/${original}`)), copy);
});

// If a font changes, make its TrueType copy again, then update its hash here:
// uvx --from "fonttools[woff]" fonttools ttLib.woff2 decompress -o fonts/text.ttf ../src/cmux_wrapped/assets/text.woff2
test("the preview image's fonts were made from the deck's", () => {
  for (const [name, woff2, ttf] of [
    ["display", "c04cf58a2366f80c", "680df292b98d9322"],
    ["text", "37e8680a12e38c0f", "5aef3f93b5601341"],
  ]) {
    const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
    assert.deepEqual([hash(`${source}/assets/${name}.woff2`), hash(`${web}/fonts/${name}.ttf`)], [woff2, ttf], name);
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
