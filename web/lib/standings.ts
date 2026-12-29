// The leaderboards: which there are. components/board.tsx draws them, and their rows are read in share.ts. See docs/ARCHITECTURE.md, section 5.
import "server-only";
import { weekKey, yearKey } from "./upload.ts";
import { count, span, time } from "./words.ts";

const DAY = 24 * 3600_000;

export const METRICS = {
  focus: { name: "Focus time", short: "Focus", format: time },
  prompts: { name: "Prompts", short: "Prompts", format: count },
  workspaces: { name: "Most workspaces open", short: "Workspaces", format: count },
  agents: { name: "Most agents at once", short: "Agents", format: count },
};
export type Metric = keyof typeof METRICS;

export type Period = { key: string; name: string; dates: string };
/** The periods that have a board, by the UTC date and in the order they are offered. In January last year is still filling up, so it comes before this one. */
export function openPeriods(now = Date.now()): Record<string, Period> {
  const today = new Date(now), monday = now - ((today.getUTCDay() + 6) % 7) * DAY, year = today.getUTCFullYear();
  const week = (name: string, start: number) => ({ key: weekKey(start), name, dates: span(start, start + 6 * DAY) });
  return {
    week: week("This week", monday),
    "last-week": week("Last week", monday - 7 * DAY),
    ...(today.getUTCMonth() === 0 && { "last-year": { key: yearKey(Date.UTC(year - 1, 0)), name: "Last year", dates: String(year - 1) } }),
    year: { key: yearKey(now), name: "This year", dates: String(year) },
  };
}

/** The period and metric that the rest of an address asks for, and links to all the others. Null if there is no such board. `at` alone is this week's focus time. */
export function choose(at: string, path: string[]) {
  const [period, metric] = path.length ? path : ["week", "focus"], periods = openPeriods();
  if (path.length > 2 || !Object.hasOwn(periods, period) || !Object.hasOwn(METRICS, metric ?? "")) return null;
  const address = (period: string, metric: string) => period === "week" && metric === "focus" ? at : `${at}/${period}/${metric}`;
  return { period: periods[period], metric: metric as Metric,
    metrics: Object.entries(METRICS).map(([other, { short }]) => ({ name: short, to: address(period, other), current: other === metric })),
    periods: Object.entries(periods).map(([other, { name }]) => ({ name, to: address(other, metric), current: other === period })) };
}

/** Friend boards also list people without a number, who have no rank. */
export type Row = { rank: number | null; github_id: number; username: string; value: number | null; from_day: string; to_day: string; updated_at: string };
