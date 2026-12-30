import { Board, Open, Ranks } from "../../../components/board.tsx";
import { Heading } from "../../../components/parts.tsx";
import { closedPage, pageRoute, reply } from "../../../components/reply.tsx";
import { Notice, Pane } from "../../../components/ui.tsx";
import { boardsOpen } from "../../../lib/boards.ts";
import { COMMAND } from "../../../lib/deck.ts";
import { readBoard } from "../../../lib/share.ts";
import { choose, METRICS } from "../../../lib/standings.ts";

// The page itself is made for each visit, so returning a 503 is safe here. Only the rows are stored, and reading them throws.
export const dynamic = "force-dynamic";
export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const view = choose("/leaderboard", new URL(request.url).pathname.split("/").slice(2));
  if (!view) return reply({ title: "There’s no such board", status: 404,
    children: <Notice heading="There’s no such board."><p><a href="/leaderboard">This week’s focus time</a></p></Notice> });
  const { period: { key, name, dates }, metric } = view, rows = await readBoard(key, metric), title = METRICS[metric].name;
  return reply({ title: `${title}, ${name.toLowerCase()}: cmux Wrapped leaderboard`, index: true,
    description: `${title} in cmux, ${name.toLowerCase()} (${dates}). Self-reported by people who chose to be listed. Unofficial.`,
    children: <Board view={view} title={title} what={`${name}, ${dates}`}>
      {rows.length ? <Ranks rows={rows} metric={metric} /> : <><Pane className="ringed flex flex-col gap-3 bg-surface">
        <Heading>Nobody is on this board yet.</Heading>
        <p className="max-w-[60ch]">Run <code className="wrap-anywhere">{`${COMMAND} share`}</code> on your Mac, open the claim link it prints, and tick “Show me on the public boards”.</p>
      </Pane><Open /></>}
    </Board> });
});
