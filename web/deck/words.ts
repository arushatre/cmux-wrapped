// Numbers, dates and names as the cards write them.
import type { Dates } from "./data.ts";

export const num = (n: number) => n.toLocaleString("en-US");
export const plural = (n: number, one: string, many = one + "s") => n === 1 ? one : many;
export const short = (n: number) => {
  for (const [size, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]] as const)
    if (n >= size) return (n / size >= 100 ? Math.round(n / size) : (n / size).toFixed(1).replace(/\.0$/, "")) + unit;
  return String(n);
};
export const span = (sec: number) => {
  const m = Math.round(sec / 60), h = Math.floor(m / 60);
  return m < 1 ? Math.round(sec) + "s" : h ? h + "h" + (m % 60 ? " " + m % 60 + "m" : "") : m + "m";
};
export const wait = (sec: number) => sec < 60 ? (sec < 10 ? +sec.toFixed(1) : Math.round(sec)) + "s" : span(sec);

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const ymd = (s: string) => s.split("-").map(Number);
export const dayNo = (s: string) => { const [y, m, d] = ymd(s); return Date.UTC(y, m - 1, d) / 864e5; };
export const fromNo = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);
export const weekday = (s: string) => (new Date(dayNo(s) * 864e5).getUTCDay() + 6) % 7;
export const date = (s: string, year = true) => { const [y, m, d] = ymd(s); return d + " " + MONTHS[m - 1] + (year ? " " + y : ""); };
export const range = (r: Dates) => r.from === r.to ? date(r.from)
  : r.from.slice(0, 7) === r.to.slice(0, 7) ? ymd(r.from)[2] + "–" + date(r.to)
  : date(r.from, r.from.slice(0, 4) !== r.to.slice(0, 4)) + " – " + date(r.to);
export const clock = (h: number) => (h % 12 || 12) + (h % 24 < 12 ? " am" : " pm");
export const time = (iso: string) => { const d = new Date(iso); return (d.getHours() % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") + (d.getHours() < 12 ? " am" : " pm"); };
export const isoDay = (iso: string) => { const d = new Date(iso); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
export const topDay = (byDay: Record<string, number>, fmt: (n: number) => string) => { const [d, v] = Object.entries(byDay).reduce((a, b) => b[1] > a[1] ? b : a); return date(d) + ", with " + fmt(v); };

export const modelName = (m: string) => { const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(m); return x ? x[1][0].toUpperCase() + x[1].slice(1) + " " + x[2] + (x[3] ? "." + x[3] : "") : m; };
const AGENTS: Record<string, string> = { claude: "Claude Code", codex: "Codex", pi: "Pi", amp: "Amp", cursor: "Cursor", opencode: "OpenCode", gemini: "Gemini", grok: "Grok", "hermes-agent": "Hermes Agent", copilot: "Copilot", codebuddy: "CodeBuddy", factory: "Factory", qoder: "Qoder", other: "Other agents", unknown: "Unnamed agent" };
export const known = (a: string) => Object.hasOwn(AGENTS, a);
export const agentName = (a: string) => own(AGENTS, a) ?? a;
/** Any other agent's name can be the user's own words. */
export const custom = (list: string[]) => list.some((a) => !known(a));

/** `map[key]`, but only if it is really in there: `key` can be a word from the logs, such as "constructor". */
export const own = <T>(map: Record<string, T>, key: string): T | undefined => Object.hasOwn(map, key) ? map[key] : undefined;
/** Whether the first number is ahead of the second, or alone. A tie has no favourite. */
export const ahead = ([first, second = 0]: number[]) => first > second;
export const pick = <T>(n: number, steps: [limit: number, value: T][]) => steps.find(([limit]) => n < limit)![1];
