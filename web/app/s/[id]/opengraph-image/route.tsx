import { readFileSync } from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import { PERSONALITIES } from "../../../../lib/deck.ts";
import { readShare } from "../../../../lib/share.ts";

export const dynamic = "force-static";
export const revalidate = 3600;
export const generateStaticParams = () => [];

// next/og can't read woff2 or a font with several weights, so these are the deck's fonts as TrueType with one each. tests/deck.test.ts says how to make them again.
const fonts = [
  { name: "Geist", data: readFileSync(path.join(process.cwd(), "fonts/geist.ttf")) },
  { name: "Geist Mono", data: readFileSync(path.join(process.cwd(), "fonts/geist-mono.ttf")) },
];
// The look of deck/tokens.css. A number has the gradient's colour at its place, light enough for the dark panes.
const BG = "#0A0A0A", SURFACE = "#141416", BORDER = "#262626", MUTED = "#A3A3A3", SHADES = ["#12C7F5", "#2D8CFF", "#5E88FF", "#8F83FF"];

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
  // Both sizes come from how wide the fonts are: at most 0.62 of the height for a letter of a name, and 0.6 for every character of a number.
  // Above 16 letters a name may need two lines, and there is room for two of 104.
  const nameSize = Math.min(name.length > 16 ? 104 : 128, 1072 / (0.62 * Math.max(...name.split(" ").map((word) => word.length))));
  const factSize = Math.min(80, 880 / (0.6 * facts.reduce((sum, [value]) => sum + Math.max(value.length, 3), 0)));
  const image = new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", gap: 12, padding: 20, background: BG, color: MUTED, fontFamily: "Geist Mono", fontSize: 26 }}>
      <div style={{ flexGrow: 1, display: "flex", flexDirection: "column", padding: "32px 40px 36px", borderRadius: 16, color: "#000", backgroundImage: "linear-gradient(115deg, #12C7F5, #2D8CFF, #6C5CFF)" }}>
        <div style={{ display: "flex", justifyContent: "space-between" }}><span>cmux Wrapped, unofficial</span><span>{dates(range)}</span></div>
        <div style={{ marginTop: "auto", fontFamily: "Geist", fontSize: 38 }}>The cmux personality:</div>
        <div style={{ fontFamily: "Geist", fontSize: nameSize, lineHeight: 1, letterSpacing: "-0.04em", marginTop: 10 }}>{name}</div>
      </div>
      <div style={{ height: 176, display: "flex", gap: 12 }}>
        {(facts.length ? facts : SHADES.map(() => ["", ""])).map(([value, label], i) => (
          <div key={i} style={{ flexGrow: 1, display: "flex", flexDirection: "column", justifyContent: "center", padding: "0 24px", borderRadius: 16, border: `2px solid ${BORDER}`, background: SURFACE, whiteSpace: "nowrap" }}>
            <div style={{ fontSize: factSize, lineHeight: 1, letterSpacing: "-0.04em", color: SHADES[i] }}>{value}</div>
            <div style={{ fontFamily: "Geist", fontSize: 26, marginTop: 12 }}>{label}</div>
          </div>))}
      </div>
    </div>, { width: 1200, height: 630, fonts });
  // Drawn in full before answering. A failure halfway through a stream would be stored as a broken image.
  return new Response(await image.arrayBuffer(), { headers: { "Content-Type": "image/png" } });
}
