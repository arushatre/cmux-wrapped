import { closedPage, pageRoute, reply } from "../../../components/reply.tsx";
import { Notice } from "../../../components/ui.tsx";
import { boardsOpen } from "../../../lib/boards.ts";
import { html, page } from "../../../lib/page.ts";
import { readBoard } from "../../../lib/share.ts";
import { choose, METRICS, SELF_REPORTED, table } from "../../../lib/standings.ts";

const nothing = html`<div class="pane mar">
<h2>Nobody is on this board yet.</h2>
<p>Run <code>cmux-wrapped share</code> on your Mac, open the claim link it prints, and tick “Show me on the public boards”.</p>
</div>`;

// The page itself is made for each visit, so returning a 503 is safe here. Only the rows are stored, and reading them throws.
export const dynamic = "force-dynamic";
export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const view = choose("/leaderboard", new URL(request.url).pathname.split("/").slice(2));
  if (!view) return reply({ title: "There’s no such board", status: 404,
    children: <Notice heading="There’s no such board."><p><a href="/leaderboard">This week’s focus time</a></p></Notice> });
  const { period: { key, name, dates }, metric, nav } = view, rows = await readBoard(key, metric), title = METRICS[metric].name;
  return page({ title: `${title}, ${name.toLowerCase()}: cmux Wrapped leaderboard`, index: true, headers: { "Cache-Control": "private, no-cache" },
    description: `${title} in cmux, ${name.toLowerCase()} (${dates}). Self-reported by people who chose to be listed. Unofficial.`,
    body: html`<section class="row board">
<div class="about">
<div class="pane vir">
<h1 id="board">${title}</h1>
<p>${name}, ${dates}</p>
<p class="small">${SELF_REPORTED}</p>
</div>
${nav}
</div>
${rows.length ? table(rows, metric, "board") : nothing}
</section>` });
});
