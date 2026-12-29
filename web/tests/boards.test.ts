// The built app: the public leaderboards. The database's side, who is listed and in what order, is in supabase/tests/security.test.mjs.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { globSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { db } from "../lib/db.ts";
import { hashToken, shareId } from "../lib/http.ts";
import { openPeriods } from "../lib/standings.ts";
import { address, copy, gate, keeping, newToken, until, web } from "./support/site.ts";

let app: string;
before(() => { app = copy(); });

/** A server on which it is this day. Each test has a year of its own, and so boards of its own. */
async function on(day: string, env = {}) {
  const database = await gate(), site = await keeping(database, { TODAY: `${day}T12:00:00Z`, ...env }, app);
  const get = async (place: string) => {
    const reply = await fetch(site.url + place), text = await reply.text();
    const rows = [...text.matchAll(/<tr[^>]*><td role="cell">(\d+)<\/td>.*?>@([^<]+)<\/a><small>([^<]*)<\/small>.*?<td role="cell">([^<]*)<\/td><\/tr>/g)].map(([, ...cells]) => cells.map((cell) => cell.replaceAll("\u00a0", " ")));
    return { status: reply.status, headers: reply.headers, text, rows, names: rows.map(([, name]) => name) };
  };
  return { ...site, database, get };
}
const add = async () => (await (await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, { method: "POST", headers: { apikey: process.env.SUPABASE_SECRET_KEY! },
  body: JSON.stringify({ email: `${newToken()}@example.com`, password: "invented" }) })).json()).id as string;
/** Someone on the public boards, with these numbers for this one day. */
async function person(period: string, day: string, numbers: Record<string, number | null>, edit = newToken()) {
  const id = await add(), who = { id, github_id: randomBytes(5).readUInt32BE() + 1, username: `test-${randomBytes(5).toString("hex")}`, share: shareId(edit), edit };
  await db("POST", "profiles", { id, github_id: who.github_id, username: who.username, public: true });
  await db("POST", "shares", { id: who.share, edit_hash: hashToken(edit), payload: { periods: [] }, profile_id: id });
  await db("POST", "leaderboard_entries", { profile_id: id, period, share_id: who.share, from_day: day, to_day: day, ...numbers });
  return who;
}

test("the open periods are right on every day around New Year, and at other odd week numbers", () => {
  const keys = (day: string) => ["T00:00:00Z", "T23:59:59.999Z"].map((time) => Object.values(openPeriods(Date.parse(day + time))).map(({ key }) => key).join(" "));
  const expected: Record<string, string> = {
    "2026-12-27": "week:2026-W52 week:2026-W51 year:2026",
    "2026-12-28": "week:2026-W53 week:2026-W52 year:2026",
    "2026-12-29": "week:2026-W53 week:2026-W52 year:2026",
    "2026-12-30": "week:2026-W53 week:2026-W52 year:2026",
    "2026-12-31": "week:2026-W53 week:2026-W52 year:2026",
    "2027-01-01": "week:2026-W53 week:2026-W52 year:2026 year:2027",
    "2027-01-02": "week:2026-W53 week:2026-W52 year:2026 year:2027",
    "2027-01-03": "week:2026-W53 week:2026-W52 year:2026 year:2027",
    "2027-01-04": "week:2027-W01 week:2026-W53 year:2026 year:2027",
    "2027-01-31": "week:2027-W04 week:2027-W03 year:2026 year:2027",
    "2027-02-01": "week:2027-W05 week:2027-W04 year:2027",
    // The week belongs to the next year, to the last one, and a leap year between them.
    "2024-12-30": "week:2025-W01 week:2024-W52 year:2024",
    "2028-01-01": "week:2027-W52 week:2027-W51 year:2027 year:2028",
    "2028-12-31": "week:2028-W52 week:2028-W51 year:2028",
    "2032-12-31": "week:2032-W53 week:2032-W52 year:2032",
  };
  for (const [day, all] of Object.entries(expected)) assert.deepEqual(keys(day), [all, all], day);
  const now = openPeriods(Date.parse("2027-01-04T12:00:00Z"));
  assert.deepEqual(Object.entries(now).map(([name, { dates }]) => [name, dates.replaceAll("\u00a0", " ")]),
    [["week", "4 Jan to 10 Jan"], ["last-week", "28 Dec to 3 Jan"], ["last-year", "2026"], ["year", "2027"]]);
});

test("each board ranks by its own number, and its page gives away nothing else", async () => {
  const { get } = await on("2041-06-12"), day = "2041-06-12"; // a Wednesday
  const ann = await person("year:2041", day, { focus_seconds: 4200, prompts: 1234, peak_workspaces: 3, agents_at_once: null });
  const bob = await person("year:2041", day, { focus_seconds: 59, prompts: 0, peak_workspaces: 3, agents_at_once: 2 });
  const week = await person("week:2041-W24", day, { focus_seconds: 7200 }), before = await person("week:2041-W23", "2041-06-05", { focus_seconds: 60 });
  const days = `12 Jun, updated ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  const tied = [ann, bob].sort((a, b) => (a.username < b.username ? -1 : 1)).map(({ username }) => ["1", username, days, "3"]);
  const pages = {
    "/leaderboard/year/focus": [["1", ann.username, days, "1 h 10 min"], ["2", bob.username, days, "0 min"]],
    "/leaderboard/year/prompts": [["1", ann.username, days, "1,234"]],
    "/leaderboard/year/workspaces": tied,
    "/leaderboard/year/agents": [["1", bob.username, days, "2"]],
    "/leaderboard": [["1", week.username, days, "2 h"]],
    "/leaderboard/week/focus": [["1", week.username, days, "2 h"]],
    "/leaderboard/last-week/focus": [["1", before.username, days.replace("12", "5"), "1 min"]],
    "/leaderboard/week/agents": [],
  };
  for (const [place, rows] of Object.entries(pages)) {
    const reply = await get(place);
    assert.deepEqual([reply.status, reply.rows], [200, rows], place);
    assert.match(reply.text, /Self-reported: each Mac counts its own numbers, and nobody checks them\./, place);
    assert.equal(/Nobody is on this board yet.*cmux-wrapped share/s.test(reply.text), !rows.length, place);
    for (const { id, share } of [ann, bob, week, before]) assert(!reply.text.includes(id) && !reply.text.includes(share), place);
    assert(!reply.text.includes("example.com"), place);
    // Where you are, in both lists, and nowhere else.
    assert.equal(reply.text.split('aria-current="page"').length, 3, place);
    for (const [, link] of reply.text.matchAll(/<li><a href="([^"]+)"/g)) assert.equal((await get(link)).status, 200, `${place} links to ${link}`);
  }
  const { text } = await get("/leaderboard/year/focus");
  assert(text.includes(`<img src="https://avatars.githubusercontent.com/u/${ann.github_id}?s=80&amp;v=4" alt="" width="48" height="48" loading="lazy"/>`));
  assert(text.includes(`<a href="https://github.com/${ann.username}">@${ann.username}</a>`));
});

test("a username or board name can't add anything to a page", async () => {
  // The real database refuses such names, so this stands in for one that doesn't.
  const nasty = `"><script>alert(1)</script>'`, row = { id: nasty, rank: 1, github_id: 1, username: nasty, value: 1, from_day: "2026-12-28", to_day: "2026-12-29", updated_at: "2026-12-29T00:00:00Z" };
  const person = { id: "00000000-0000-4000-8000-000000000000", username: nasty, github_id: 1, public: false }, replies: Record<string, unknown> = { "/auth/v1/user": person, "/rest/v1/profiles": [person],
    "/rest/v1/rpc/top_entries": [row], "/rest/v1/rpc/friend_board": { name: `@${nasty}’s board`, mine: true, rows: [row] }, "/rest/v1/rpc/my_boards": [{ id: "abcdefghijkl", name: nasty, mine: true, members: 1 }], "/rest/v1/shares": [] };
  const loose = http.createServer((request, reply) => { reply.end(JSON.stringify(replies[request.url!.split("?")[0]])); });
  await new Promise<void>((done) => loose.listen(0, "127.0.0.1", done));
  try {
    const { url } = await keeping({ url: `http://127.0.0.1:${(loose.address() as AddressInfo).port}` }, {}, app);
    for (const [place, times] of [["/leaderboard/last-week/agents", 1], ["/boards/abcdefghijkl", 6], ["/account", 2], ["/claim", 2], ["/join", 1]] as const) {
      const reply = await fetch(url + place, { headers: { cookie: "__Host-session=invented" } }), text = await reply.text();
      assert.equal(reply.status, 200, place);
      assert(text.split("&lt;script&gt;alert(1)&lt;/script&gt;&#x27;").length > times, `${place}: ${text.split("&lt;script&gt;").length}`);
      assert(!text.includes("<script>") && !text.includes(nasty), place);
    }
  } finally {
    loose.close();
    loose.closeAllConnections();
  }
});

test("an unknown board is a 404 that never reaches the database, and last year is unknown outside January", async () => {
  const [december, january, february] = await Promise.all([on("2042-12-31"), on("2043-01-31"), on("2043-02-01")]);
  const unknown = ["/leaderboard/week", "/leaderboard/week/", "/leaderboard/month/focus", "/leaderboard/week/github_id", "/leaderboard/week/focus/x", "/leaderboard/toString/focus",
    "/leaderboard/week/constructor", "/leaderboard/WEEK/focus", "/leaderboard/week:2042-W53/focus", "/leaderboard/week/focus%27", "/leaderboard/%2e%2e/focus", "/leaderboard//focus"];
  for (const site of [december, february]) {
    for (const place of [...unknown, "/leaderboard/last-year/focus"]) assert.equal((await site.get(place)).status, 404, place);
    assert.deepEqual(site.database.asked, []);
    const { text } = await site.get("/leaderboard");
    assert(text.includes('<a href="/leaderboard/year/focus">This year</a>') && !text.includes("Last year"));
  }
  const missing = await december.get("/leaderboard/month/focus");
  assert.match(missing.text, /There’s no such board/);
  assert.match(missing.text, /<meta name="robots" content="noindex"\/?>/);

  const who = await person("year:2042", "2042-12-31", { prompts: 5 });
  const { text } = await january.get("/leaderboard"), last = await january.get("/leaderboard/last-year/prompts");
  // The first yearly link is last year's.
  assert(text.indexOf('<a href="/leaderboard/last-year/focus">Last year</a>') > 0 && text.indexOf(">Last year<") < text.indexOf(">This year<"));
  assert.deepEqual([last.status, last.names], [200, [who.username]]);
  assert.deepEqual((await january.get("/leaderboard/year/prompts")).rows, []);
});

test("sharing, unsharing, and joining the boards show at once", async () => {
  const day = "2044-06-15", site = await on(day), place = "/leaderboard/year/prompts", days = { from: day, to: day };
  const who = await person("year:2044", day, { prompts: 5 }), seen = async () => (await site.get(place)).rows.map(([, name, , value]) => [name, value]);
  // Next.js stores the rows just after it answers. Rows read before a change and stored after it would stay for five minutes, so this waits for them.
  const values = async () => {
    const rows = await seen();
    await until("the rows are stored", async () => { const asked = site.database.asked.length; await seen(); return site.database.asked.length === asked; });
    return rows;
  };
  const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) => fetch(site.url + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "x-forwarded-for": address(), ...headers } });
  const upload = (prompts: number) => ({ schema_version: 1, deck: { range: days, ranges: { prompts: days }, personality: "regular", agents: [], stats: { prompts } }, periods: [{ key: "year:2044", ...days, prompts }] });
  assert.deepEqual(await values(), [[who.username, "5"]]);
  const asked = site.database.asked.length;
  assert.deepEqual(await seen(), [[who.username, "5"]]);
  assert.equal(site.database.asked.length, asked, "a stored board asked the database");

  const own = { authorization: `Bearer ${who.edit}` };
  assert.equal((await send("PUT", `/api/shares/${who.share}`, own, upload(9))).status, 200);
  assert.deepEqual(await values(), [[who.username, "9"]]);

  // Claiming clears the boards alone, with no link to clear.
  const email = `${newToken()}@example.com`, edit = newToken(), auth = (path: string) => fetch(`${process.env.SUPABASE_URL}/auth/v1/${path}`, { method: "POST",
    headers: { apikey: process.env.SUPABASE_SECRET_KEY! }, body: JSON.stringify({ email, password: "invented" }) }).then((reply) => reply.json());
  const { id } = await auth("admin/users"), { access_token } = await auth("token?grant_type=password"), name = `test-${randomBytes(5).toString("hex")}`;
  await db("POST", "profiles", { id, github_id: randomBytes(5).readUInt32BE() + 1, username: name });
  const { claim_url } = await (await send("PUT", `/api/shares/${shareId(edit)}`, { authorization: `Bearer ${edit}` }, upload(7))).json();
  assert.deepEqual(await values(), [[who.username, "9"]]);
  const claimed = await send("POST", "/api/claim", { cookie: `__Host-session=${access_token}`, origin: site.url }, { token: claim_url.split("#")[1], public: true });
  assert.equal(claimed.status, 200);
  assert.deepEqual(await values(), [[who.username, "9"], [name, "7"]]);

  assert.equal((await send("DELETE", `/api/shares/${who.share}`, own)).status, 204);
  assert.deepEqual(await values(), [[name, "7"]]);
});

test("in January, what the Mac uploads fills both years' boards", async () => {
  const today = "2048-01-31", { url, get } = await on(today), home = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-home-"));
  let body: string;
  try {
    // One prompt last year, one on 2 January, two last week and three today.
    const days = ["2047-12-20", "2048-01-02", "2048-01-22", "2048-01-22", today, today, today];
    mkdirSync(`${home}/.cmuxterm`);
    writeFileSync(`${home}/.cmuxterm/events.jsonl`, days.map((day, i) => `${JSON.stringify({ type: "event", boot_id: "B1", id: `B1-${i}`, seq: i,
      name: "workspace.prompt.submitted", occurred_at: `${day}T10:00:0${i}Z`, workspace_id: "W1", payload: { message_length: 4 } })}\n`).join(""));
    // Only these settings, because others could point it at real logs.
    body = execFileSync("python3", ["-c", "import json, sys; from cmux_wrapped import online; print(json.dumps(online.payload(float(sys.argv[1]))))", String(Date.parse(`${today}T12:00:00Z`) / 1000)],
      { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TZ: "UTC", PYTHONPATH: path.join(web, "../src"), PYTHONDONTWRITEBYTECODE: "1", NODE_ENV: "test" } });
  } finally {
    rmSync(home, { recursive: true });
  }
  const who = await person("year:2047", "2047-12-20", { prompts: 9 });
  const reply = await fetch(`${url}/api/shares/${who.share}`, { method: "PUT", body, headers: { "x-forwarded-for": address(), authorization: `Bearer ${who.edit}` } });
  assert.equal(reply.status, 200, await reply.text());
  const entries = await db("GET", `leaderboard_entries?profile_id=eq.${who.id}&select=period,from_day,to_day,prompts`);
  assert.deepEqual(entries.map((entry: object) => Object.values(entry).join(" ")).sort(), ["week:2048-W04 2048-01-22 2048-01-22 2",
    "week:2048-W05 2048-01-31 2048-01-31 3", "year:2047 2047-12-20 2047-12-20 1", "year:2048 2048-01-02 2048-01-31 6"]);
  for (const [period, prompts] of [["last-year", "1"], ["year", "6"]]) assert.deepEqual((await get(`/leaderboard/${period}/prompts`)).rows.map(([, name, , value]) => [name, value]), [[who.username, prompts]], period);
});

test("hiding by hand shows after five minutes and no sooner, for an entry and for a person", async () => {
  const day = "2045-06-15", { get, wind } = await on(day), place = "/leaderboard/year/prompts";
  const [ann, bob, cat] = [await person("year:2045", day, { prompts: 3 }), await person("year:2045", day, { prompts: 2 }), await person("year:2045", day, { prompts: 1 })];
  const all = [ann, bob, cat].map(({ username }) => username);
  assert.deepEqual((await get(place)).names, all);
  await db("PATCH", `leaderboard_entries?profile_id=eq.${ann.id}`, { hidden: true });
  await db("PATCH", `profiles?id=eq.${bob.id}`, { hidden: true });
  wind(290);
  assert.deepEqual((await get(place)).names, all);
  await new Promise((done) => setTimeout(done, 300));
  assert.deepEqual((await get(place)).names, all, "it was read again too soon");
  wind(301);
  await until("both are gone", async () => String((await get(place)).names) === cat.username);
});

test("a visited board loads with the database down, and an unvisited one says to try later", async () => {
  const day = "2046-06-15", site = await on(day), { get, wind, database } = site, stored = () => globSync(".next/cache/fetch-cache/*", { cwd: app }).length;
  const who = await person("year:2046", day, { prompts: 5, peak_workspaces: 4 });
  assert.deepEqual((await get("/leaderboard/year/prompts")).names, [who.username]);
  assert.deepEqual((await get("/leaderboard/year/agents")).rows, []);
  await until("both are stored", () => globSync(".next/cache/fetch-cache/*", { cwd: app }).length >= 2);
  database.open = false;
  for (const minutes of [0, 6, 12]) {
    wind(minutes * 60);
    const asked = database.asked.length, full = await get("/leaderboard/year/prompts"), empty = await get("/leaderboard/year/agents");
    assert.deepEqual([full.status, full.names, empty.status], [200, [who.username], 200], `${minutes} minutes`);
    assert.match(empty.text, /Nobody is on this board yet/); // An empty board is a real answer, so it was stored too.
    if (minutes) await until("a recheck of each", () => database.asked.length >= asked + 2);
  }
  const before = stored();
  for (let i = 0; i < 2; i++) {
    const reply = await get("/leaderboard/year/workspaces");
    assert.equal(reply.status, 503);
    assert.match(reply.text, /can’t be loaded right now.*Try again in a few minutes/s);
    assert.match(reply.text, /<meta name="robots" content="noindex"\/?>/);
    assert.equal(reply.headers.get("cache-control"), "no-store");
  }
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(stored(), before, "a failure was stored");
  database.open = true;
  assert.deepEqual((await get("/leaderboard/year/workspaces")).names, [who.username]);
  assert.match(site.log(), /request failed \w+ unreachable/);
  assert(!site.log().includes(who.username));
});

test("with boards off, every leaderboard address is a 404 and nothing is read", async () => {
  const { get, database } = await on("2047-01-15", { BOARDS_ENABLED: "0" });
  for (const place of ["/leaderboard", "/leaderboard/last-year/prompts", "/leaderboard/nope"]) {
    const { status, text } = await get(place);
    assert.deepEqual([status, /Leaderboards aren’t open/.test(text)], [404, true], place);
  }
  assert.deepEqual(database.asked, []);
});

test("a board has the strict policy, nothing inline, and may be indexed", async () => {
  const { get } = await on("2048-06-15");
  await person("year:2048", "2048-06-15", { prompts: 5 });
  for (const place of ["/leaderboard", "/leaderboard/year/prompts"]) {
    const { text, headers } = await get(place);
    assert.equal(headers.get("content-security-policy"), "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; "
      + "img-src 'self' data: https://avatars.githubusercontent.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    assert.doesNotMatch(text, /<style|<script|\sstyle=|\son[a-z]+=/i);
    assert(!text.includes("noindex") && /<meta name="description" content="[^"]*Self-reported/.test(text), place);
    // Not kept by browsers or anything between, or a deleted row would stay on show.
    assert.deepEqual([headers.get("x-robots-tag"), headers.get("cache-control")], [null, "private, no-cache"]);
  }
});
