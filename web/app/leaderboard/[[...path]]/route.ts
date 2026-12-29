import { boardsOpen, closedPage } from "../../../lib/boards.ts";
import { html, page, pageRoute } from "../../../lib/page.ts";
import { readBoard } from "../../../lib/share.ts";
import { METRICS, openPeriods, table, type Metric } from "../../../lib/standings.ts";

const address = (period: string, metric: string) => period === "week" && metric === "focus" ? "/leaderboard" : `/leaderboard/${period}/${metric}`;

const picks = (id: string, heading: string, links: { name: string; to: string; current: boolean }[]) => html`<h2 id="${id}">${heading}</h2>
<ul aria-labelledby="${id}">
${links.map(({ name, to, current }) => html`<li><a href="${to}"${current && html` aria-current="page"`}>${name}</a></li>
`)}</ul>`;

const nothing = html`<div class="pane mar">
<h2>Nobody is on this board yet.</h2>
<p>Run <code>cmux-wrapped share</code> on your Mac, open the claim link it prints, and tick “Show me on the public boards”.</p>
</div>`;

// The page itself is made for each visit, so returning a 503 is safe here. Only the rows are stored, and reading them throws.
export const dynamic = "force-dynamic";
export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const path = new URL(request.url).pathname.split("/").slice(2), [period, metric] = path.length ? path : ["week", "focus"], periods = openPeriods();
  if (path.length > 2 || !Object.hasOwn(periods, period) || !Object.hasOwn(METRICS, metric ?? "")) return page({ title: "There’s no such board", status: 404, body: html`<section class="row one"><div class="pane mar">
<h1>There’s no such board.</h1>
<p><a href="/leaderboard">This week’s focus time</a></p>
</div></section>` });
  const { key, name, dates } = periods[period], rows = await readBoard(key, metric as Metric), title = METRICS[metric as Metric].name;
  return page({ title: `${title}, ${name.toLowerCase()}: cmux Wrapped leaderboard`, index: true, headers: { "Cache-Control": "private, no-cache" },
    description: `${title} in cmux, ${name.toLowerCase()} (${dates}). Self-reported by people who chose to be listed. Unofficial.`,
    body: html`<section class="row board">
<div class="about">
<div class="pane vir">
<h1 id="board">${title}</h1>
<p>${name}, ${dates}</p>
<p class="small">Self-reported: each Mac counts its own numbers, and nobody checks them.</p>
</div>
<nav class="pane ult" aria-label="Boards">
${picks("by", "Rank by", Object.entries(METRICS).map(([other, { short }]) => ({ name: short, to: address(period, other), current: other === metric })))}
${picks("when", "When", Object.entries(periods).map(([other, { name }]) => ({ name, to: address(other, metric), current: other === period })))}
</nav>
</div>
${rows.length ? table(rows, metric as Metric, "board") : nothing}
</section>` });
});
