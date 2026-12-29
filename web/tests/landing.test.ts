// The built app's fixed pages: landing, sample deck and privacy, and which of them may be framed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { GET as landing } from "../app/route.ts";
import { COMMAND } from "../lib/deck.ts";
import { FIELDS, NUMBERS } from "../lib/upload.ts";
import { type Site, start, web } from "./support/site.ts";

let site: Site;
before(async () => { site = await start(); });
const get = async (place: string) => {
  const reply = await fetch(site.url + place), header = (name: string) => reply.headers.get(name);
  return { status: reply.status, text: await reply.text(), header };
};
const STRICT = "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data: https://avatars.githubusercontent.com; "
  + "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

test("the landing and privacy pages are public, with the strict policy and nothing inline", async () => {
  for (const place of ["/", "/privacy"]) {
    const { status, text, header } = await get(place), nonce = /'nonce-([^']+)'/.exec(header("content-security-policy")!)?.[1];
    assert.deepEqual([status, header("content-type"), header("content-security-policy"), header("x-robots-tag")], [200, "text/html; charset=utf-8", place === "/" ? STRICT : STRICT.replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`), null], place);
    assert.doesNotMatch(text.replaceAll(` nonce="${nonce}"`, " nonced"), /noindex|<noscript|<style|<script(?! type="module" src="\/[a-z]+\.js"><\/script>|[^>]* nonced)|\sstyle=|\son[a-z]+=/i, place);
    for (const tag of [/<title>[^<]*cmux Wrapped[^<]*<\/title>/, /<meta name="description" content="[^"]{40,}"\/?>/, /not affiliated with cmux/]) assert.match(text, tag, place);
    // Every address on this site leads somewhere.
    for (const [, link] of text.matchAll(/(?:src|href)="(\/[^"#]*)/g)) assert.equal((await get(link)).status, 200, `${place}: ${link}`);
  }
});

test("an address that nothing has is a 404 page like the others, with nothing inline and never stored", async () => {
  for (const place of ["/nope", "/nope/deeper", "/privacy/nope", "/%70rivacy", "/%64emo", "/%73/abcdefghijkl"]) {
    const { status, text, header } = await get(place);
    assert.deepEqual([status, header("content-security-policy"), header("cache-control")], [404, STRICT, "no-store"], place);
    assert.match(text, /There’s no page here\..*href="\/"/s, place);
    assert.doesNotMatch(text, /<style|<script|\sstyle=/i, place);
  }
});

test("every page's footer links to the privacy page and the source", async () => {
  for (const place of ["/", "/privacy", "/leaderboard", "/claim", "/account"])
    assert.match((await get(place)).text, /<footer>.*href="\/privacy".*href="https:\/\/github\.com\/arushatre\/cmux-wrapped".*<\/footer>/, place);
});

test("a link to the landing page has a preview, and its picture is the size it says", async () => {
  const { text } = await get("/"), og = (name: string) => new RegExp(`<meta property="og:${name}" content="([^"]+)">`).exec(text)?.[1];
  assert(og("title") && og("description"));
  assert.equal(og("image"), "https://wrapped.example/sample.png");
  const reply = await fetch(`${site.url}/sample.png`), picture = Buffer.from(await reply.arrayBuffer());
  assert.deepEqual([reply.status, reply.headers.get("content-type"), picture.readUInt32BE(16), picture.readUInt32BE(20)], [200, "image/png", Number(og("image:width")), Number(og("image:height"))]);
});

test("the landing page's commands are the deck's own", async () => {
  const { text } = await get("/");
  assert(text.includes(`<code id="cmd">${COMMAND}</code>`));
  assert.deepEqual([...text.matchAll(/uvx? .*?(?=[<\n])/g)].map(([command]) => command).filter((command) => /cmux/.test(command)), [COMMAND, COMMAND.replace("uvx", "uv tool install")]);
  assert.match(readFileSync(`${web}/public/landing.js`, "utf8"), /writeText\(command\.textContent\)/);
});

test("the landing page offers leaderboards only if they are open when it is built", async () => {
  const text = async () => (await landing()).text(), before = process.env.BOARDS_ENABLED;
  try {
    process.env.BOARDS_ENABLED = "1";
    for (const part of [/href="\/leaderboard"/, /self-reported/, /GitHub name and picture/, /Friend boards/, /a tick/]) assert.match(await text(), part);
    process.env.BOARDS_ENABLED = "0";
    assert.doesNotMatch(await text(), /leaderboard|friend board/i);
  } finally {
    process.env.BOARDS_ENABLED = before;
  }
});

test("this site may frame the sample deck, and nothing else can be framed", async () => {
  const framing = async (place: string) => {
    const { header } = await get(place);
    return [/frame-ancestors [^;,]*/.exec(header("content-security-policy") ?? "")?.[0], header("x-frame-options")];
  };
  assert.match((await get("/")).text, /<iframe src="\/demo#2" title="[^"]+">/);
  assert.deepEqual(await framing("/demo"), ["frame-ancestors 'self'", "SAMEORIGIN"]);
  for (const place of ["/", "/privacy", "/leaderboard", "/claim", "/account", "/s/abcdefghijkl", "/s/short", "/api/health", "/demo/x", "/demos", "/sample.png", "/nothing"])
    assert.deepEqual(await framing(place), ["frame-ancestors 'none'", "DENY"], place);
});

test("the sample deck is public and labelled, runs only its own code, and asks for nothing", async () => {
  const { status, text, header } = await get("/demo"), policy = header("content-security-policy")!;
  assert.deepEqual([status, header("content-type"), header("x-robots-tag")], [200, "text/html; charset=utf-8", null]);
  assert.match(text, /<title>Sample deck: cmux Wrapped<\/title>\n<meta name="description" content="[^"]+made-up data/);
  // React's own code has words like "http-equiv" in it, so the page is checked without its script, and the script by itself.
  const script = /<script>([^]*?)<\/script>/.exec(text)![1], markup = text.replace(script, () => "");
  assert.doesNotMatch(markup, /noindex|http-equiv/);
  assert.match(text, /"sample": true/);
  const sha = (pattern: RegExp) => [...text.matchAll(pattern)].map(([, inline]) => `'sha256-${createHash("sha256").update(inline).digest("base64")}'`).join(" ");
  // Exact, so nothing that loads from an address can be added, and two policies can't hide in one header.
  assert.equal(policy, `default-src 'none'; script-src ${sha(/<script>([^]*?)<\/script>/g)}; style-src 'unsafe-hashes' ${sha(/<style>([^]*?)<\/style>/g)} ${sha(/ style="([^"]*)"/g)}; `
    + "font-src data:; img-src data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
  assert.doesNotMatch(markup, /(?:src|href)="(?!\/")|url\((?!data:)|@import/);
  assert.doesNotMatch(script, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|\bimport\(/);
});

test("the privacy page names everything an upload can hold", async () => {
  const text = (await get("/privacy")).text.replace(/<\/dt><dd>/g, ": ").replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
  // What the page calls each field. A new one fails here until the page mentions it.
  const says: Record<string, string> = {
    schema_version: "A version number: for the upload’s format", deck: "What sharing sends", periods: "This week, last week, the deck’s year and, in January, this year: for each, the days covered, focus time, prompts, the most workspaces open at once and the most agents at once",
    range: "covered by the whole deck", ranges: "by the events, prompts and tokens in it", personality: "Personality: which one", agents: "Agents: which known agents", stats: "Totals: ",
    heatmap: "The heatmap: only if you add --heatmap",
    workspaces: "Workspaces: how many", tabs: "tabs and", panes: "split panes opened", peak_workspaces: "the most open at once", switches: "switches", neglected_seconds: "longest time one was neglected",
    focus_seconds: "Focus: total time", focus_days: "Focus: total time, days with any", longest_block_seconds: "the longest block",
    prompts: "Prompts: how many", prompt_days: "Prompts: how many, days with any", streak_days: "the longest streak",
    requests: "Requests from agents: how many", answered: "answered,", approved: "approved and", denied: "denied", median_answer_seconds: "the median response time", waited_seconds: "the time agents waited on you",
    agent_seconds: "Agent work: total time", agent_runs: "runs,", agents_at_once: "runs, the most at once", longest_run_seconds: "the longest run", unattended_seconds: "time while you were elsewhere",
    tool_calls: "tool calls", subagents: "finished subagents",
    projects: "Totals: projects", sessions: "sessions", output_tokens: "output tokens", cache_read_tokens: "tokens read from cache",
  };
  assert.deepEqual(Object.keys(says).sort(), [...Object.values(FIELDS).flat(), ...NUMBERS].sort());
  for (const [field, words] of Object.entries(says)) assert(text.includes(words), field);
});

test("the privacy page is dated, and says how to delete things and whom to ask, without an email address", async () => {
  const { text } = await get("/privacy");
  for (const part of [/Last updated \d+ \w+ 20\d\d/, /cmux-wrapped unshare/, /href="\/account"/, /share\.json/, /security\/advisories\/new/, /never the address/, /Vercel/, /Supabase/, /email address/]) assert.match(text, part);
  // The names and times it gives are the ones the site sets.
  const auth = readFileSync(`${web}/lib/auth.ts`, "utf8");
  assert.deepEqual([...new Set(text.match(/__Host-\w+/g))].sort(), /name: ("\w+") \| ("\w+")/.exec(auth)!.slice(1).map((name) => `__Host-${JSON.parse(name)}`).sort());
  assert.doesNotMatch(text, /[\w.]+@[\w-]+\.\w|mailto:/);
});
