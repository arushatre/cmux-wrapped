// The leaderboards: which there are, and the table. Their rows are read in share.ts. See docs/ARCHITECTURE.md, section 5.
import "server-only";
import { avatar } from "./auth.ts";
import { html } from "./page.ts";
import { weekKey, yearKey } from "./upload.ts";

const DAY = 24 * 3600_000;

/** As public/claim.js writes them. */
const date = (at: number | string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).replace(" ", "\u00a0");
const span = (from: number | string, to: number | string) => date(from) === date(to) ? date(from) : `${date(from)} to ${date(to)}`;
const count = (n: number) => n.toLocaleString("en-GB");
const time = (seconds: number) => {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${count(hours)}\u00a0h`, (minutes || !hours) && `${minutes}\u00a0min`].filter(Boolean).join(" ");
};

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

export type Row = { rank: number; github_id: number; username: string; value: number; from_day: string; to_day: string; updated_at: string };

/** The ranking itself, for any rows that are already in order. `label` is the id of its heading. */
export const table = (rows: Row[], metric: Metric, label: string) => html`<table class="ranks" aria-labelledby="${label}">
<thead><tr><th scope="col">Rank</th><th scope="col">Who</th><th scope="col">${METRICS[metric].name}</th></tr></thead>
<tbody>
${rows.map((row) => html`<tr${row.rank <= 3 && html` class="top${row.rank}"`}><td>${row.rank}</td><th scope="row"><div><img src="${avatar(row)}" alt="" width="48" height="48" loading="lazy"><p><a href="https://github.com/${row.username}">@${row.username}</a><small>${span(row.from_day, row.to_day)}, updated ${date(row.updated_at)}</small></p></div></th><td>${METRICS[metric].format(row.value)}</td></tr>
`)}</tbody>
</table>`;
