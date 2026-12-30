// The deck the website draws is the Python package's own. Run with: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { called, COMMAND, DECK, PERSONALITIES } from "../lib/deck.ts";
import { BG, BLACK, contrast, GLOW, GRADIENT, GRADIENT_TEXT, shade, SURFACE } from "../deck/charts.ts";
import { makeCards } from "../deck/cards.ts";
import { fit } from "../deck/fit.ts";
import { readData } from "../deck/data.ts";
import { checkUpload } from "../lib/upload.ts";

const web = path.resolve(import.meta.dirname, "..");

test("the website's deck and sample deck are the project's own", () => {
  for (const [copy, own] of [["deck.html", "src/cmux_wrapped/deck.html"], ["demo.html", "docs/demo.html"]])
    assert(readFileSync(`${web}/made/${copy}`).equals(readFileSync(`${web}/../${own}`)), copy);
});

// If a font changes, make its TrueType copy again, then update its hash here. For geist.ttf, with wght=500 for geist-mono:
// uvx --from "fonttools[woff]" fonttools varLib.instancer deck/fonts/geist.woff2 wght=600 -o /tmp/geist.woff2
// uvx --from "fonttools[woff]" fonttools ttLib.woff2 decompress -o fonts/geist.ttf /tmp/geist.woff2
test("the preview image's fonts were made from the deck's", () => {
  for (const [name, woff2, ttf] of [
    ["geist", "8b744c9b383f4117", "0a5e0d1879a24378"],
    ["geist-mono", "bbe5d75dba391b88", "b5fc7aa5c562c567"],
  ]) {
    const hash = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
    assert.deepEqual([hash(`${web}/deck/fonts/${name}.woff2`), hash(`${web}/fonts/${name}.ttf`)], [woff2, ttf], name);
  }
});

test("everything the website takes from the deck is found", () => {
  assert.match(COMMAND, /^uvx \S*cmux-wrapped$/);
  assert.equal(PERSONALITIES.size, 10);
  const days = { from: "2026-12-28", to: "2026-12-28" };
  for (const personality of PERSONALITIES.keys())
    checkUpload({ schema_version: 1, deck: { range: days, ranges: {}, personality, agents: [], stats: {} }, periods: [] }, Date.parse("2026-12-28T12:00Z"));
  assert.deepEqual(called("air-traffic"), { title: "The Air Traffic Controller: a cmux Wrapped", lead: "The cmux personality:", name: "The Air Traffic Controller" });
  for (const none of [undefined, "", "toString", "nope"]) assert.doesNotMatch(Object.values(called(none)).join(" "), /personality|undefined|The /);
  for (const [part, times] of [["__STATS__", 1], ["<title>cmux Wrapped</title>", 1], ["http-equiv", 0]] as const)
    assert.equal(DECK.replace(/<script>[^]*?<\/script>/, "").split(part).length - 1, times, part);
  assert(DECK.includes(COMMAND));
});

test("a chart in a frame that has hardly any room yet has no sizes below zero, which browsers complain about", () => {
  const stats = JSON.parse(/<script id="stats" type="application\/json">(.*?)<\/script>/.exec(readFileSync(`${web}/../docs/demo.html`, "utf8"))![1]);
  for (const card of makeCards(readData(stats)).cards) for (const [w, h] of [[1, 1], [40, 8], [600, 5]])
    for (const it of card.chart(w, h)) if (it.text === undefined) assert(it.w >= 0 && it.h >= 0 && !(it.r! < 0), `${card.tab} at ${w} by ${h}`);
});

test("a number and its unit stay on one line, and hours may still go above minutes", () => {
  // A stand-in for the browser's canvas, in which every letter is as wide as the monospace's.
  const pen = { font: "", measureText: (text: string) => ({ width: text.length * .6 * parseFloat(/([\d.]+)px/.exec(pen.font)![1]) }) };
  const before = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => pen }) } as unknown as Document;
  try {
    for (const width of [200, 300, 520, 952]) {
      for (const text of ["4 days", "365 days", "1,234 tokens", "36 min"]) assert.deepEqual(fit(text, width, 430, 300).lines, [text], `${text} at ${width}`);
      assert.deepEqual(fit("142h 24m", 300, 430, 300).lines, ["142h", "24m"]);
    }
  } finally {
    globalThis.document = before;
  }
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
