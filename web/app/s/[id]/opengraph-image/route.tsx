import { readFileSync } from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { PERSONALITIES } from "../../../../lib/deck.ts";
import { readShare } from "../../../../lib/share.ts";

export const dynamic = "force-static";
export const revalidate = 3600;
export const generateStaticParams = () => [];

// next/og can't read woff2, so these are the deck's fonts as TrueType. tests/deck.test.ts says how to make them again.
const fonts = [
  { name: "Display", data: readFileSync(path.join(process.cwd(), "fonts/display.ttf")) },
  { name: "Text", data: readFileSync(path.join(process.cwd(), "fonts/text.ttf")) },
];
const INK = "#1A1026", CHALK = "#F1EDFA", COLORS = ["#F8B62D", "#F4A3C7", CHALK, "#F2553D"];

const count = (n: number) => n.toLocaleString("en-US", n < 1e4 ? {} : { notation: "compact", maximumFractionDigits: 1 });
/** Written as on the deck, except that minutes go from 100 hours. */
const time = (seconds: number) => {
  const m = Math.round(seconds / 60), h = Math.floor(m / 60);
  return !m ? `${Math.round(seconds)}s` : !h ? `${m}m` : `${count(h)}h${h < 100 && m % 60 ? ` ${m % 60}m` : ""}`;
};
// The fonts have no thin space, and next/og would look for one online.
const dates = ({ from, to }: { from: string; to: string }) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .formatRange(new Date(from), new Date(to)).replaceAll("\u2009", " ");

/** The first four numbers there are. One that is zero or unknown is left out, as on the deck. */
function headlines(n: Record<string, number>): [string, string][] {
  const some = (value: number, one: string, many: string): [string, string] | 0 => value > 0 && [count(value), value === 1 ? one : many] || 0;
  return [
    n.focus_seconds > 0 && [time(n.focus_seconds), "in focus"], some(n.prompts, "prompt", "prompts"),
    n.agent_seconds > 0 && [time(n.agent_seconds), "of agent work"], some(n.agents_at_once > 1 ? n.agents_at_once : 0, "", "agents at once"),
    some(n.workspaces, "workspace", "workspaces"), some(n.sessions, "agent session", "agent sessions"), some(n.switches, "switch", "switches"),
  ].filter((fact) => !!fact).slice(0, 4) as [string, string][];
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const upload = await readShare((await params).id);
  if (!upload) return new Response(null, { status: 404 });
  const { personality, range, stats } = upload.deck, name = PERSONALITIES.get(personality) ?? "cmux Wrapped", facts = headlines(stats);
  // Both sizes come from the display font's widest usual text: about 0.9 of its height for each character.
  const nameSize = Math.min(96, 1104 / (0.9 * Math.max(...name.split(" ").map((word) => word.length))));
  const factSize = Math.min(96, 1000 / (0.95 * facts.reduce((sum, [value]) => sum + Math.max(value.length, 3), 0)));
  const image = new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: INK, color: CHALK, fontFamily: "Text", fontSize: 32 }}>
      <div style={{ height: 390, display: "flex", flexDirection: "column", padding: "44px 48px 32px" }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>cmux Wrapped, unofficial</span><span>{dates(range)}</span></div>
        <div style={{ marginTop: "auto", fontSize: 40 }}>The cmux personality:</div>
        <div style={{ fontFamily: "Display", fontSize: nameSize, lineHeight: 1, marginTop: 8 }}>{name}</div>
      </div>
      <div style={{ height: 240, display: "flex", padding: 3 }}>
        {(facts.length ? facts : COLORS.map(() => ["", ""])).map(([value, label], i) => (
          <div key={i} style={{ flexGrow: 1, display: "flex", flexDirection: "column", justifyContent: "center", margin: 3, padding: "0 20px", background: COLORS[i], color: INK, whiteSpace: "nowrap" }}>
            <div style={{ fontFamily: "Display", fontSize: factSize, lineHeight: 1 }}>{value}</div>
            <div style={{ fontSize: 28, marginTop: 8 }}>{label}</div>
          </div>))}
      </div>
    </div>, { width: 1200, height: 630, fonts });
  // Drawn in full before answering. A failure halfway through a stream would be stored as a broken image.
  return new Response(await image.arrayBuffer(), { headers: { "Content-Type": "image/png" } });
}
