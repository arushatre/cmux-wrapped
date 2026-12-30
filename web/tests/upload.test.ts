// What the site accepts as an upload, with fixed clocks. Run with: npm test
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { MAX_BODY, Refusal } from "../lib/http.ts";
import { checkUpload, NUMBERS } from "../lib/upload.ts";

const repo = path.resolve(import.meta.dirname, "../.."), read = (file: string) => readFileSync(path.join(repo, file), "utf8");
const EXAMPLE = JSON.parse(read("tests/share-example.json")), NOW = Date.parse("2026-12-28T20:00:00Z");
type Edit = (upload: any) => void;

function changed(edit: Edit, base = EXAMPLE) {
  const upload = structuredClone(base);
  edit(upload);
  return upload;
}
const accept = (upload: any, now = NOW) => assert.deepEqual(checkUpload(upload, now), upload);
const refuse = (upload: any, says: RegExp, now = NOW, note = "") => assert.throws(() => checkUpload(upload, now),
  (error) => { assert(error instanceof Refusal && error.status === 400, `${note} ${error}`); assert.match(error.message, says, note); return true; }, note);

/** Every value in the example, as the object that holds it and its key there. */
function places(value: any, at: (string | number)[] = []): (string | number)[][] {
  return typeof value !== "object" ? [at] : [...(at.length ? [at] : []), ...Object.keys(value).flatMap((key) => places(value[key], [...at, key]))];
}
const PLACES = places(EXAMPLE);
const holder = (upload: any, at: (string | number)[]) => at.slice(0, -1).reduce((value, key) => value[key], upload);
const valueAt = (at: (string | number)[]) => holder(EXAMPLE, at)[at.at(-1)!];

/** A year deck covering only these days, with focus as its only number. */
const focus = (from: string, to: string, focus_seconds: number) => ({ schema_version: 1, periods: [], deck: {
  range: { from, to }, ranges: { events: { from, to } }, personality: "regular", agents: [], stats: { focus_seconds } } });
/** The same with one period of its own dates. */
const dated = (day: string, key: string, from = day, to = day) =>
  ({ ...focus(day, day, 0), periods: [{ key, from, to, focus_seconds: 0 }] });

test("the shared example is accepted unchanged, and fits in a request as the Mac sends it", () => {
  accept(EXAMPLE);
  assert(JSON.stringify(EXAMPLE, null, 2).length < MAX_BODY);
});

test("the site knows the same numbers, agents and personalities as the Mac", () => {
  const quoted = (text: string) => [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  const block = (file: string, start: RegExp, end: string) => {
    const text = read(file), found = start.exec(text);
    assert(found, `${file} no longer has ${start}`);
    return text.slice(found.index + found[0].length, text.indexOf(end, found.index));
  };
  assert.deepEqual([...NUMBERS].sort(), Object.keys(EXAMPLE.deck.stats).sort());
  assert.deepEqual([...block("src/cmux_wrapped/online.py", /^NUMBERS = /m, "\nBOARD").matchAll(/\("(\w+)"/g)].map((m) => m[1]).sort(), [...NUMBERS].sort());
  const agents = quoted(block("src/cmux_wrapped/sources.py", /^AGENTS = /m, "}")), keys = [...block("src/cmux_wrapped/aggregate.py", /^PERSONALITIES = /m, "\n]").matchAll(/^    \("([\w-]+)"/gm)].map((m) => m[1]);
  assert(agents.length > 9 && keys.length > 5, "the lists weren't found");
  accept(changed((u) => { u.deck.agents = [...agents, "other"]; }));
  for (const key of keys) accept(changed((u) => { u.deck.personality = key; }));
});

test("a field with another name, or an extra one, is refused at every level", () => {
  const named = PLACES.filter((at) => typeof at.at(-1) === "string" && !Array.isArray(holder(EXAMPLE, at)));
  assert(named.length > 60);
  for (const at of named) {
    const key = at.at(-1)!;
    refuse(changed((u) => { const o = holder(u, at); o[`${key}_x`] = o[key]; delete o[key]; }),
      key === "schema_version" ? /Update cmux-wrapped/ : /isn't a field this site knows/, NOW, at.join("."));
    refuse(changed((u) => { holder(u, at).command = "ls"; }), /command isn't a field this site knows/, NOW, at.join("."));
  }
  refuse(JSON.parse(JSON.stringify(EXAMPLE).replace('"stats":{', '"stats":{"__proto__":{"prompts":1},')), /isn't a field/);
  // A name could itself be something private.
  assert.throws(() => checkUpload(changed((u) => { u.deck.stats["/Users/ann/secret"] = 1; }), NOW), (error: Error) => !error.message.includes("ann"));
});

test("too little activity for a personality is fine, and anything else in its place is refused", () => {
  accept(changed((u) => { delete u.deck.personality; }));
  // Older versions named one for a single prompt, and drew its heatmap. Their uploads still work.
  accept(changed((u) => { u.deck.stats = { prompts: 1 }; u.deck.heatmap = u.deck.heatmap.map((row: number[], d: number) => row.map((_, h) => +(d === 1 && h === 17))); u.periods = []; }));
  accept(changed((u) => { delete u.deck.personality; u.deck.stats = {}; delete u.deck.heatmap; u.periods = []; }));
  for (const wrong of [null, "", "Regular", "toString", "<b>", 0, 7, true, ["regular"], { key: "regular" }])
    refuse(changed((u) => { u.deck.personality = wrong; }), /deck\.personality isn't one/, NOW, JSON.stringify(wrong));
});

test("a missing field is refused, and a missing number is fine if nothing rests on it", () => {
  const required = PLACES.filter((at) => ["schema_version", "deck", "periods", "range", "ranges", "agents", "stats", "key", "from", "to"].includes(String(at.at(-1))));
  assert.equal(required.length, 24);
  for (const at of required) refuse(changed((u) => { delete holder(u, at)[at.at(-1)!]; }), at[0] === "schema_version" ? /Update/ : /is missing/, NOW, at.join("."));
  for (const group of ["events", "prompts", "tokens"]) refuse(changed((u) => { delete u.deck.ranges[group]; }), new RegExp(`ranges.${group} is missing, and`));
  for (const name of ["workspaces", "median_answer_seconds", "output_tokens", "sessions"]) accept(changed((u) => { delete u.deck.stats[name]; }));
  accept(changed((u) => { delete u.deck.heatmap; }));
  accept(changed((u) => { delete u.periods[0].agents_at_once; }));
  accept(changed((u) => { u.periods = []; }));
  refuse(changed((u) => { for (const name of ["focus_seconds", "prompts", "peak_workspaces", "agents_at_once"]) delete u.periods[0][name]; }), /has no numbers/);
});

test("a value of the wrong type, or an absurd number, is refused everywhere", () => {
  const kind = (value: unknown) => (Array.isArray(value) ? "array" : value === null ? "null" : typeof value);
  for (const at of PLACES) {
    const now = valueAt(at), wrong = [null, true, "5", 5, [], {}].filter((value) => kind(value) !== kind(now));
    for (const value of [...wrong, ...(typeof now === "number" ? [-1, 0.55, 1e17, Infinity, NaN] : []), ...(typeof now === "string" ? ["", "ls -la"] : [])])
      refuse(changed((u) => { holder(u, at)[at.at(-1)!] = value; }), /./, NOW, `${at.join(".")} = ${String(value)}`);
  }
  for (const upload of [{}, { schema_version: 2, new_field: 1 }, { ...EXAMPLE, schema_version: "1" }]) refuse(upload, /Update cmux-wrapped/);
});

test("dates must be real, in order, and inside the range", () => {
  for (const date of ["2026-02-30", "2026-13-01", "2026-11-31", "2026-1-01", "28-12-2026", "2026-12-28T00:00:00Z", "2026-12-28\n", " 2026-12-28"])
    refuse(changed((u) => { u.deck.range.to = date; }), /must be a real date/, NOW, date);
  refuse(changed((u) => { u.deck.range.from = "2023-12-31"; }), /before 2024/);
  refuse(changed((u) => { u.deck.range.to = "2026-12-30"; }), /in the future/);
  refuse(changed((u) => { u.deck.range = { from: "2026-12-28", to: "2026-12-27" }; }), /is after/);
  refuse(changed((u) => { u.deck.ranges.events.from = "2026-11-23"; }), /outside deck.range/);
  refuse(changed((u) => { u.periods[2].from = "2026-11-23"; }), /outside deck.range/);
  refuse(changed((u) => { u.periods[1].to = "2026-12-28"; }), /outside its key/);
  refuse(changed((u) => { u.periods[1].from = "2026-12-20"; }), /outside its key/);
  accept(focus("2028-02-29", "2028-02-29", 60), Date.parse("2028-02-29T12:00Z"));
});

test("each limit holds, on both sides of its edge", () => {
  // The example's events cover 10 days, its prompts 35, its tokens 28 and its range 35.
  const waiting = (NOW + 14 * 3600_000 - Date.parse("2026-11-24")) / 1000, limits: Record<string, number> = {
    workspaces: 1e6, tabs: 1e6, panes: 1e6, switches: 1e6, agent_runs: 1e6, subagents: 1e6, tool_calls: 1e7, agents_at_once: 1000, peak_workspaces: 1000,
    focus_seconds: 864000, focus_days: 10, longest_block_seconds: 39000, neglected_seconds: 867600,
    agent_seconds: 867600_000, longest_run_seconds: 64800, unattended_seconds: 64800,
    prompts: 175000, prompt_days: 35, streak_days: 24, requests: 3.5e6, answered: 58, approved: 53, denied: 22,
    median_answer_seconds: waiting, waited_seconds: 58 * waiting, output_tokens: 2.8e11, cache_read_tokens: 2.8e13, projects: 3.5e6, sessions: 3.5e6 };
  assert.deepEqual(Object.keys(limits).sort(), [...NUMBERS].sort());
  for (const [name, most] of Object.entries(limits)) {
    accept(changed((u) => { u.deck.stats[name] = most; }));
    // Approved and denied share one limit, so whichever is read second names the problem.
    refuse(changed((u) => { u.deck.stats[name] = most + 1; }), /deck\.stats\.\w+ is higher than is possible/, NOW, name);
  }
  // With enough agent time, the longest run is held by the time that has passed instead.
  const run = (longest: number) => changed((u) => { u.deck.stats.agent_seconds = 1735200; u.deck.stats.longest_run_seconds = longest; });
  accept(run(867600));
  refuse(run(867601), /longest_run_seconds is higher than is possible/);
  accept(changed((u) => { u.deck.stats.median_answer_seconds = 0.1; }));
  refuse(changed((u) => { u.deck.stats.median_answer_seconds = 7.45; }), /at most one decimal/);
});

test("lists hold only what they may", () => {
  refuse(changed((u) => { u.deck.agents = ["claude", "claude"]; }), /once each/);
  refuse(changed((u) => { u.deck.agents = ["my-own-agent"]; }), /once each/);
  refuse(changed((u) => { u.deck.agents = Array(15).fill("claude"); }), /at most 14/);
  refuse(changed((u) => { u.deck.heatmap.pop(); }), /list of 7/);
  refuse(changed((u) => { u.deck.heatmap[6].push(0); }), /list of 24/);
  // The cells already add up to 39,000 seconds. Rounding can add half a second in each of the 168.
  accept(changed((u) => { u.deck.heatmap[6][23] = 84; }));
  refuse(changed((u) => { u.deck.heatmap[6][23] = 85; }), /higher than is possible/);
});

test("a period appears once, and can't be ahead of the deck", () => {
  for (const [from, to] of [[0, 1], [1, 2], [2, 0]]) refuse(changed((u) => { u.periods[to] = u.periods[from]; }), /same key twice/);
  refuse(changed((u) => { u.periods.push(u.periods[0]); }), /at most 3/);
  for (const [name, slack] of [["focus_seconds", 300], ["prompts", 20], ["peak_workspaces", 10]] as const) {
    const most = EXAMPLE.deck.stats[name];
    accept(changed((u) => { u.periods[1][name] = most + slack; }));
    refuse(changed((u) => { u.periods[1][name] = most + slack + 1; }), /covers the same days/, NOW, name);
    refuse(changed((u) => { u.periods[2][name] = most + 1; }), /covers the same days/, NOW, name);
  }
  // Prompts, workspaces and focus also have a ceiling of their own, for weeks that begin before the deck does.
  const early = { ...focus("2027-01-01", "2027-01-02", 60), periods: [{ key: "week:2026-W53", from: "2026-12-28", to: "2027-01-02" } as Record<string, unknown>] };
  for (const [name, most] of [["focus_seconds", 6 * 86400], ["prompts", 30000], ["peak_workspaces", 1000], ["agents_at_once", 1000]] as const) {
    const now = Date.parse("2027-01-02T20:00Z"), week = (value: number) => changed((u) => { u.periods[0][name] = value; }, early);
    accept(week(most), now);
    refuse(week(most + 1), /higher than is possible/, now, name);
  }
});

test("focus can't exceed the time that has passed, even in the earliest time zone", () => {
  // At midnight UTC it is already 14:00 in Kiribati.
  accept(focus("2026-12-28", "2026-12-28", 14 * 3600), Date.parse("2026-12-28T00:00Z"));
  refuse(focus("2026-12-28", "2026-12-28", 14 * 3600 + 1), /higher than is possible/, Date.parse("2026-12-28T00:00Z"));
  accept(focus("2026-12-20", "2026-12-20", 86400));
  refuse(focus("2026-12-20", "2026-12-20", 86401), /higher than is possible/);
});

test("a day has 25 hours only where the clocks went back", () => {
  for (const day of ["2026-10-25", "2026-11-01"]) { // Europe, North America
    accept(focus(day, day, 90000));
    refuse(focus(day, day, 90001), /higher than is possible/);
  }
  for (const day of ["2026-03-29", "2026-10-31", "2026-11-02"]) refuse(focus(day, day, 86401), /higher than is possible/, NOW, day);
});

test("this week and last week are open as seen from any time zone, and no other", () => {
  // Monday 28 December begins first at UTC+14 and last at UTC-12.
  accept(dated("2026-12-28", "week:2026-W53"), Date.parse("2026-12-27T10:00Z"));
  refuse(dated("2026-12-27", "week:2026-W53", "2026-12-28", "2026-12-28"), /must be this week/, Date.parse("2026-12-27T09:59Z"));
  accept(dated("2026-12-20", "week:2026-W51"), Date.parse("2026-12-28T11:59Z"));
  refuse(dated("2026-12-20", "week:2026-W51"), /must be this week/, Date.parse("2026-12-28T12:00Z"));
  for (const key of ["week:2027-W53", "week:2026-W54", "week:2026-W1", "year:2025", "year:2027", "all", ""]) refuse(dated("2026-12-28", key), /must be this week/, NOW, key);
});

test("New Year: week 53 spans both years, and last year stays open through 31 January", () => {
  const newYear = Date.parse("2027-01-03T20:00Z");
  const week = { key: "week:2026-W53", from: "2026-12-28", to: "2027-01-03", focus_seconds: 7200 };
  for (const [from, to] of [["2026-12-01", "2026-12-31"], ["2027-01-01", "2027-01-03"]]) accept({ ...focus(from, to, 60), periods: [week] }, newYear);
  accept(dated("2027-01-01", "week:2026-W53"), newYear);
  refuse(dated("2027-01-01", "week:2027-W53"), /must be this week/, newYear);
  refuse(focus("2026-12-31", "2027-01-01", 60), /within this year/, newYear);
  refuse(dated("2027-01-01", "year:2026"), /must be this week/, newYear);

  // Last year's deck comes with this year's total as well. It has other days than the deck, so only its own limits hold it.
  const january = { ...focus("2026-12-01", "2026-12-31", 60), periods: [week, { ...week, key: "week:2026-W52", from: "2026-12-21", to: "2026-12-27", focus_seconds: 60 },
    { key: "year:2026", from: "2026-12-01", to: "2026-12-31", focus_seconds: 60 }, { key: "year:2027", from: "2027-01-01", to: "2027-01-03", focus_seconds: 3600 }] };
  accept(january, newYear);
  refuse(changed((u) => { u.periods.push(u.periods[0]); }, january), /at most 4/, newYear);
  refuse(changed((u) => { u.periods[3].from = "2026-12-31"; }, january), /outside its key/, newYear);
  refuse(changed((u) => { u.periods[3].focus_seconds = 3 * 86400 + 1; }, january), /higher than is possible/, newYear);
  refuse(changed((u) => { u.periods[2].focus_seconds = 61; }, january), /covers the same days/, newYear);

  // 2027 begins first at UTC+14. January ends last at UTC-12.
  accept(dated("2027-01-01", "year:2027"), Date.parse("2026-12-31T10:00Z"));
  const both = dated("2026-12-31", "year:2027", "2027-01-01", "2027-01-01");
  accept(both, Date.parse("2026-12-31T10:00Z"));
  refuse(both, /must be this week/, Date.parse("2026-12-31T09:59Z"));
  accept(dated("2026-12-31", "year:2027", "2027-01-01", "2027-01-31"), Date.parse("2027-02-01T11:59Z"));
  refuse(dated("2027-01-01", "year:2027"), /within this year/, Date.parse("2026-12-31T09:59Z"));
  accept(dated("2026-12-31", "year:2026"), Date.parse("2027-02-01T11:59Z"));
  refuse(dated("2026-12-31", "year:2026"), /within this year/, Date.parse("2027-02-01T12:00Z"));
});
