// The deck the website draws is the Python package's own. Run with: npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { called, COMMAND, DECK, PERSONALITIES } from "../lib/deck.ts";
import { BG, BLACK, contrast, GLOW, GRADIENT, GRADIENT_TEXT, shade, SURFACE, tiles, waffle } from "../deck/charts.ts";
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

/** The cards of a deck with only these stats, by tab. */
const cardsOf = (stats: object, more: object = {}) => {
  const dates = { from: "2026-03-02", to: "2026-03-04" }, dated = Object.fromEntries(Object.entries(stats).map(([key, stat]) => [key, { ...dates, ...stat }]));
  return Object.fromEntries(makeCards({ stats: dated, range: { ...dates, days: 3 }, gaps: [], sources: { collector: true }, names_hidden: false, ...more }).cards.map((card) => [card.tab, card]));
};
const counts = (...n: number[]) => n.map((count, i) => ({ name: `n${i}`, count }));

test("a favourite needs its minimum, and to be ahead of the rest", () => {
  const project = (...n: number[]) => "Top project" in cardsOf({ projects: { unit: "prompts", total: n.length, list: counts(...n) } });
  const command = (...n: number[]) => "Commands" in cardsOf({ commands: { dated: true, list: counts(...n) } });
  for (const shown of [project, command])
    assert.deepEqual([shown(10), shown(10, 9), shown(9), shown(9, 1), shown(10, 10), shown(11, 10, 10), shown(500, 500, 3)], [true, true, false, false, false, true, false], String(shown));
  const model = (...n: number[]) => "Models" in cardsOf({ agents: { sessions: 1, list: [{ agent: "claude", sessions: 1 }],
    tokens: { output: n.reduce((a, b) => a + b, 0), input: 0, cache_read: 0, cache_write: 0, models: n.map((output, i) => ({ model: `m${i}`, output })) } } });
  assert.deepEqual([model(5001, 4999), model(5001, 4998), model(5000, 5000), model(10000), model(9e6, 1)], [true, false, false, false, true]);
});

test("no line claims more than its numbers show", () => {
  const tools = (...list: { name: string; count: number }[]) => cardsOf({ tools: { count: 20, subagents: 0, list } }).Tools.quip;
  assert.match(tools({ name: "Bash", count: 6 }, { name: "Read", count: 5 }), /^Most of all, Bash/);
  assert.equal(tools({ name: "WebSearch", count: 6 }), "Most of all, WebSearch.");
  for (const tie of ["Bash", "WebSearch"]) assert.equal(tools({ name: tie, count: 5 }, { name: "Read", count: 5 }), "Somebody has to do the typing.");
  const agents = (...n: number[]) => cardsOf({ agents: { sessions: n.reduce((a, b) => a + b, 0), list: n.map((sessions, i) => ({ agent: ["claude", "codex"][i], sessions })) } }).Agents.quip;
  assert.match(agents(10), /same agent/);
  assert.match(agents(6, 4), /favourite/);
  for (const few of [agents(9), agents(5, 4), agents(1)]) assert.doesNotMatch(few, /agent|favourite/);
  const waits = (answered: number) => cardsOf({ requests: { count: 3, answered, kinds: { permission: 3 }, median_seconds: 5 } }).Requests.fine;
  assert.match(waits(2)!, /a median wait of 5s/);
  assert.match(waits(1)!, /with a wait of 5s/);
});

test("without a personality, the last card says it is too early and keeps the numbers", () => {
  const { You: card } = cardsOf({ prompts: { count: 19 } });
  assert.deepEqual([card.big, card.finale, card.alt], ["Ask again later.", true, "19 prompts"]);
  assert.match(card.lead + card.fine, /Too early .* 3 days, and 20 prompts or an hour/);
  assert.doesNotMatch(JSON.stringify(card), /undefined|rule/);
  assert.match(cardsOf({ prompts: { count: 19 } }, { shared: true }).You.fine!, new RegExp("Get yours: "));
  assert.deepEqual(Object.keys(cardsOf({})), ["Hello"], "nothing counted, nothing to sum up");
});

test("the sample deck has enough for every card", () => {
  const stats = JSON.parse(/<script id="stats" type="application\/json">(.*?)<\/script>/.exec(readFileSync(`${web}/../docs/demo.html`, "utf8"))![1]);
  const tabs = makeCards(readData(stats)).cards.map((card) => card.tab);
  for (const tab of ["Standing date", "Busiest day", "Models", "Tools", "Top project", "Agents", "You"]) assert(tabs.includes(tab), tab);
});

test("one block sits in the middle, and a field of them stays inside its pane", () => {
  for (const [w, h] of [[330, 290], [330, 330], [640, 700], [900, 200]]) {
    const [one] = waffle(1, w, h, () => GLOW);
    assert(Math.abs(one.x + one.w / 2 - w / 2) < .01 && Math.abs(one.y + one.h / 2 - h / 2) < .01, `${w}x${h}`);
    for (const n of [2, 3, 10, 1500]) for (const b of waffle(n, w, h, () => GLOW))
      assert(b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h, `${n} in ${w}x${h}`);
  }
});

test("the numbers in the last card line up, also in the wide last pane", () => {
  for (const n of [1, 2, 3, 5, 7, 8]) {
    const marks = tiles(Array.from({ length: n }, () => ["40", "prompts"] as [string, string]), 614, 778);
    const left = marks.flatMap((m, i) => m.text === undefined ? [marks[i + 1].x - m.x] : []);
    assert.equal(left.length, n);
    for (const pad of left) assert(Math.abs(pad - left[0]) < .01, `${n} panes: ${left}`);
  }
});
