// A ranking and what goes around it. Public boards and friend boards both use these.
import { shade } from "../deck/charts.ts";
import { avatar } from "../lib/auth.ts";
import { type choose, type Metric, METRICS, type Row } from "../lib/standings.ts";
import { date, span } from "../lib/words.ts";
import type { ReactNode } from "react";
import { Pane } from "./ui.tsx";

type View = NonNullable<ReturnType<typeof choose>>;

const Picks = ({ id, heading, links }: { id: string; heading: string; links: View["metrics"] }) => <div>
  <h2 id={id}>{heading}</h2>
  <ul aria-labelledby={id}>{links.map(({ name, to, current }) => <li key={to}><a href={to} aria-current={current ? "page" : undefined}>{name}</a></li>)}</ul>
</div>;

/** The board's title and dates, beside links to the other boards as cmux's vertical tabs. */
export const Board = ({ view, title, what, children }: { view: View; title: ReactNode; what: string; children: ReactNode }) => (
  <div className="grid flex-1 content-start gap-2 lg:grid-cols-[196px_minmax(0,1fr)]">
    <nav aria-label="Boards" className="tabs self-start lg:sticky lg:top-2.5">
      <Picks id="by" heading="Rank by" links={view.metrics} />
      <Picks id="when" heading="When" links={view.periods} />
    </nav>
    <div className="flex min-w-0 flex-col gap-2">
      <Pane className="flex flex-col gap-3">
        <h1 id="board" className="lit pb-1 text-[clamp(32px,5vw,72px)] leading-[1.04] font-semibold tracking-[-.035em] wrap-anywhere">{title}</h1>
        <p className="font-mono text-[15px]">{what}</p>
        <p className="text-sm/6 text-quiet">Self-reported: each Mac counts its own numbers, and nobody checks them.</p>
      </Pane>
      {children}
    </div>
  </div>
);

/** The first places on a board with nobody on it. */
export const Open = () => <div aria-hidden="true" className="flex flex-col gap-2">
  {[1, 2, 3].map((rank) => <div key={rank} className="flex min-h-24 items-center rounded-xl border border-dashed border-line px-6 font-mono text-3xl text-quiet sm:px-10">{rank}</div>)}
</div>;

/** The ranking itself, for rows that are already in order. The bars compare each number with the first. The roles are what a table has by itself until CSS lays its rows out as grids. */
export function Ranks({ rows, metric }: { rows: Row[]; metric: Metric }) {
  const most = Math.max(...rows.map(({ value }) => value ?? 0));
  return (
    <table className="ranks" role="table" aria-labelledby="board">
      <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Rank</th><th scope="col" role="columnheader">Who</th><th scope="col" role="columnheader">{METRICS[metric].name}</th></tr></thead>
      <tbody role="rowgroup">{rows.map((row, i) => (
        <tr key={row.github_id} role="row" className={row.rank === null ? "none" : row.rank <= 3 ? `top${row.rank}` : undefined}>
          <td role="cell">{row.rank}</td>
          <th scope="row" role="rowheader">
            <div><img src={avatar(row)} alt="" width="48" height="48" loading="lazy" /><p><a href={`https://github.com/${row.username}`}>{`@${row.username}`}</a>{row.value !== null && <small>{`${span(row.from_day, row.to_day)}, updated ${date(row.updated_at)}`}</small>}</p></div>
            {row.rank !== null && row.rank > 1 && <svg aria-hidden="true" width="100%" height="4"><rect width={`${most ? Math.max(1, Math.round(row.value! / most * 100)) : 1}%`} height="4" rx="2" className="swell" fill={shade(i / rows.length)} /></svg>}
          </th>
          <td role="cell">{row.value === null ? "no data" : METRICS[metric].format(row.value)}</td>
        </tr>))}</tbody>
    </table>
  );
}
