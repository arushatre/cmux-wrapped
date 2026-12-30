// Checks an upload field by field, and returns a copy holding only what was checked. See docs/ARCHITECTURE.md, section 5.
// Every limit is one an honest Mac can't pass, whatever its time zone. Refusing a real upload is worse than a loose limit.
import "server-only";
import { Refusal } from "./http.ts";

const HOUR = 3600_000, DAY = 24 * HOUR;
// Local time runs from 12 hours behind UTC to 14 ahead.
const BEHIND = 12 * HOUR, AHEAD = 14 * HOUR;

const PERSONALITIES = ["night-shift", "orchestrator", "air-traffic", "talent-agent", "delegator", "deep-diver",
  "channel-surfer", "conversationalist", "minimalist", "regular"];
const AGENTS = ["claude", "codex", "pi", "amp", "cursor", "opencode", "gemini", "grok", "hermes-agent", "copilot",
  "codebuddy", "factory", "qoder", "other"];
const BOARD = ["focus_seconds", "prompts", "peak_workspaces", "agents_at_once"];
/** Which dates each number belongs to. */
const GROUPS = {
  events: ["workspaces", "tabs", "panes", "peak_workspaces", "switches", "focus_seconds", "focus_days",
    "longest_block_seconds", "neglected_seconds", "agent_seconds", "agent_runs", "agents_at_once", "longest_run_seconds",
    "unattended_seconds", "tool_calls", "subagents"],
  prompts: ["prompts", "prompt_days", "streak_days", "requests", "answered", "median_answer_seconds", "approved", "denied",
    "waited_seconds"],
  tokens: ["output_tokens", "cache_read_tokens"],
  range: ["projects", "sessions"],
};
export const NUMBERS = Object.values(GROUPS).flat();

/** The fields around those numbers. The privacy page describes every one, and tests/landing.test.ts checks that it does. */
export const FIELDS = { upload: ["schema_version", "deck", "periods"], deck: ["range", "ranges", "agents", "stats"], optional: ["personality", "heatmap"] };

const PROMPTS_A_DAY = 5000, MOST_AT_ONCE = 1000, COUNT_A_DAY = 100_000, TOOL_CALLS_A_DAY = 1_000_000;
const OUTPUT_A_DAY = 1e10, CACHE_READ_A_DAY = 1e12;
// The Mac works out the weeks just after the year, from logs still being written, so a week can be slightly ahead.
// Agents at once has no such limit: an agent too rarely seen finishing is left out, which can differ between the two.
const WEEK_AHEAD: Record<string, number> = { focus_seconds: 300, prompts: 20, peak_workspaces: 10, agents_at_once: Infinity };
// Each of the 168 heatmap cells is rounded by up to a half.
const HEATMAP_ROUNDING = 84;

type Span = { from: number; to: number };
type Numbers = Record<string, number>;
const NO_DAYS: Span = { from: 0, to: -DAY };

const no = (message: string) => new Refusal(400, message);

function fields(value: unknown, path: string, required: string[], optional: string[] = []): Record<string, any> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw no(`${path || "The upload"} must be an object.`);
  const name = (key: string) => (path ? `${path}.${key}` : key);
  const extra = Object.keys(value).find((key) => !required.includes(key) && !optional.includes(key));
  // Only something that looks like a field name is repeated back.
  if (extra !== undefined) throw no(`${/^[a-z_]{1,40}$/.test(extra) ? name(extra) : `A name in ${path || "the upload"}`} isn't a field this site knows.`);
  const missing = required.find((key) => !Object.hasOwn(value, key));
  if (missing) throw no(`${name(missing)} is missing.`);
  return value;
}

function list(value: unknown, path: string, most: number, least = 0): unknown[] {
  if (!Array.isArray(value) || value.length > most || value.length < least)
    throw no(`${path} must be a list of ${least === most ? "" : "at most "}${most}.`);
  return value;
}

function number(value: unknown, path: string, most: number, decimals = 0): number {
  const scale = 10 ** decimals;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || Math.round(value * scale) / scale !== value)
    throw no(`${path} must be ${decimals ? "a number with at most one decimal" : "a whole number"}, zero or more.`);
  if (value > most) throw no(`${path} is higher than is possible.`);
  return value;
}

const text = (day: number) => new Date(day).toISOString().slice(0, 10);

function day(value: unknown, path: string, now: number): number {
  const at = typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) ? Date.parse(value) : NaN;
  // Some parsers turn 30 February into 2 March.
  if (Number.isNaN(at) || text(at) !== value) throw no(`${path} must be a real date, like 2026-12-28.`);
  if (value < "2024") throw no(`${path} is before 2024.`);
  if (at > now + DAY) throw no(`${path} is in the future.`);
  return at;
}

function span(value: Record<string, any>, path: string, now: number): Span {
  const from = day(value.from, `${path}.from`, now), to = day(value.to, `${path}.to`, now);
  if (from > to) throw no(`${path}.from is after ${path}.to.`);
  return { from, to };
}
const dates = ({ from, to }: Span) => ({ from: text(from), to: text(to) });
const inside = (a: Span, b: Span) => a.from >= b.from && a.to <= b.to;
const days = ({ from, to }: Span) => (to - from) / DAY + 1;

/** Seconds since the span's first day began, wherever on Earth it began first. */
const since = ({ from }: Span, now: number) => Math.max(0, Math.floor((now + AHEAD - from) / 1000));
/** Seconds that can have passed on the span's days. */
const passed = (s: Span, now: number, extra = 3600) => Math.min(days(s) * 86400 + extra, since(s, now));

/** Whether these days are longer than usual somewhere, because the clocks went back and not forward. */
function clocksWentBack({ from, to }: Span): boolean {
  return Intl.supportedValuesOf("timeZone").some((timeZone) => {
    const offset = (at: number) => Date.parse(`${new Date(at).toLocaleString("sv", { timeZone })}Z`) - at;
    const atMidnight = (date: number) => offset(date - offset(date));
    return atMidnight(from) > atMidnight(to + DAY);
  });
}
const mostFocus = (focus: number, s: Span, now: number) =>
  passed(s, now, focus > days(s) * 86400 && clocksWentBack(s) ? 3600 : 0);

export const yearKey = (at: number) => `year:${new Date(at).getUTCFullYear()}`;
/** ISO weeks belong to the year that holds their Thursday. */
export function weekKey(at: number): string {
  const thursday = new Date(at + (3 - ((new Date(at).getUTCDay() + 6) % 7)) * DAY), year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / (7 * DAY)) + 1;
  return `week:${year}-W${String(week).padStart(2, "0")}`;
}
/** This week, last week, this year, and last year through 31 January, as seen from any time zone. */
const openKeys = (now: number) => [now - BEHIND, now + AHEAD].flatMap((local) => [
  weekKey(local), weekKey(local - 7 * DAY), yearKey(local),
  ...(new Date(local).getUTCMonth() === 0 ? [yearKey(local - 31 * DAY)] : []),
]);

/** The most each number can be. Limits taken from other numbers are safe, because those are checked as well. */
function limits(stats: Record<string, any>, ranges: Record<string, Span>, now: number): Numbers {
  const { events = NO_DAYS, prompts = NO_DAYS, tokens = NO_DAYS, range } = ranges;
  const count = days(events) * COUNT_A_DAY, requests = stats.requests ?? 0, agentSeconds = stats.agent_seconds ?? 0;
  return {
    workspaces: count, tabs: count, panes: count, switches: count, agent_runs: count, subagents: count,
    tool_calls: days(events) * TOOL_CALLS_A_DAY,
    peak_workspaces: MOST_AT_ONCE, agents_at_once: MOST_AT_ONCE,
    focus_seconds: mostFocus(stats.focus_seconds, events, now), focus_days: days(events),
    longest_block_seconds: stats.focus_seconds ?? 0, neglected_seconds: passed(events, now),
    agent_seconds: MOST_AT_ONCE * passed(events, now),
    longest_run_seconds: Math.min(agentSeconds, passed(events, now)), unattended_seconds: agentSeconds,
    prompts: days(prompts) * PROMPTS_A_DAY, prompt_days: days(prompts), streak_days: stats.prompt_days ?? 0,
    requests: days(prompts) * COUNT_A_DAY, answered: requests, approved: requests, denied: requests - (stats.approved ?? 0),
    // An answer can come after the last day covered, and several sessions can wait at once.
    median_answer_seconds: since(prompts, now), waited_seconds: requests * since(prompts, now),
    output_tokens: days(tokens) * OUTPUT_A_DAY, cache_read_tokens: days(tokens) * CACHE_READ_A_DAY,
    projects: days(range) * COUNT_A_DAY, sessions: days(range) * COUNT_A_DAY,
  };
}

function checkDeck(value: unknown, now: number) {
  const deck = fields(value, "deck", FIELDS.deck, FIELDS.optional);
  const range = span(fields(deck.range, "deck.range", ["from", "to"]), "deck.range", now), year = yearKey(range.from);
  if (yearKey(range.to) !== year || !openKeys(now).includes(year))
    throw no("deck.range must be within this year, or within last year until 31 January.");

  const ranges: Record<string, Span> = {};
  for (const [group, dated] of Object.entries(fields(deck.ranges, "deck.ranges", [], ["events", "prompts", "tokens"]))) {
    const path = `deck.ranges.${group}`;
    ranges[group] = span(fields(dated, path, ["from", "to"]), path, now);
    if (!inside(ranges[group], range)) throw no(`${path} goes outside deck.range.`);
  }

  // Left out when there was too little to go on.
  const named = Object.hasOwn(deck, "personality");
  if (named && !PERSONALITIES.includes(deck.personality)) throw no("deck.personality isn't one this site knows.");
  const agents = list(deck.agents, "deck.agents", AGENTS.length) as string[];
  if (!agents.every((agent, i) => AGENTS.includes(agent) && agents.indexOf(agent) === i))
    throw no("deck.agents must hold agent types this site knows, once each.");

  const given = fields(deck.stats, "deck.stats", [], NUMBERS), stats: Numbers = {};
  const most = limits(given, { ...ranges, range }, now);
  for (const [group, names] of Object.entries(GROUPS)) {
    for (const name of names.filter((name) => Object.hasOwn(given, name))) {
      if (group !== "range" && !ranges[group]) throw no(`deck.ranges.${group} is missing, and deck.stats.${name} needs it.`);
      stats[name] = number(given[name], `deck.stats.${name}`, most[name], name === "median_answer_seconds" ? 1 : 0);
    }
  }

  let heatmap: number[][] | undefined;
  if (Object.hasOwn(deck, "heatmap")) {
    // The cells are seconds of focus or prompts, and add up to that number.
    let left = Math.max(stats.focus_seconds ?? 0, stats.prompts ?? 0) + HEATMAP_ROUNDING;
    heatmap = list(deck.heatmap, "deck.heatmap", 7, 7).map((row, i) =>
      list(row, `deck.heatmap[${i}]`, 24, 24).map((value, j) => {
        const cell = number(value, `deck.heatmap[${i}][${j}]`, left);
        left -= cell;
        return cell;
      }));
  }
  // The deck's, and in January this year's if the deck is still last year's.
  const years = new Set(openKeys(now).filter((key) => key.startsWith("year:") && key >= year));
  return { range, year, years, deck: {
    range: dates(range), ranges: Object.fromEntries(Object.entries(ranges).map(([group, dated]) => [group, dates(dated)])),
    ...(named && { personality: deck.personality as string }), agents: [...agents], stats, ...(heatmap && { heatmap }),
  } };
}

function checkPeriod(value: unknown, path: string, now: number, { range, year, years, deck }: ReturnType<typeof checkDeck>) {
  const period = fields(value, path, ["key", "from", "to"], BOARD), { key } = period, isYear = years.has(key);
  if (!isYear && !openKeys(now).some((open) => open === key && open.startsWith("week:")))
    throw no(`${path}.key must be this week, last week, the deck's year or, in January, this year.`);
  const covered = span(period, path, now), keyOf = isYear ? yearKey : weekKey;
  if (keyOf(covered.from) !== key || keyOf(covered.to) !== key) throw no(`${path} has dates outside its key.`);
  const inDeck = inside(covered, range);
  if (key === year && !inDeck) throw no(`${path} goes outside deck.range.`);

  const names = BOARD.filter((name) => Object.hasOwn(period, name));
  if (!names.length) throw no(`${path} has no numbers.`);
  const most: Numbers = { focus_seconds: mostFocus(period.focus_seconds, covered, now), prompts: days(covered) * PROMPTS_A_DAY,
    peak_workspaces: MOST_AT_ONCE, agents_at_once: MOST_AT_ONCE };
  const numbers = Object.fromEntries(names.map((name) => {
    const checked = number(period[name], `${path}.${name}`, most[name]);
    if (inDeck && checked > (deck.stats[name] ?? 0) + (isYear ? 0 : WEEK_AHEAD[name]))
      throw no(`${path}.${name} is higher than deck.stats.${name}, which covers the same days.`);
    return [name, checked];
  }));
  return { key: key as string, ...dates(covered), ...numbers };
}

export function checkUpload(data: Record<string, unknown>, now = Date.now()) {
  // First, because a newer version may well have fields this one doesn't know.
  if (data.schema_version !== 1) throw no("schema_version isn't one this site knows. Update cmux-wrapped and try again.");
  const upload = fields(data, "", FIELDS.upload);
  const checked = checkDeck(upload.deck, now);
  const periods = list(upload.periods, "periods", 2 + checked.years.size).map((period, i) => checkPeriod(period, `periods[${i}]`, now, checked));
  if (new Set(periods.map((period) => period.key)).size < periods.length) throw no("periods has the same key twice.");
  return { schema_version: 1, deck: checked.deck, periods };
}
