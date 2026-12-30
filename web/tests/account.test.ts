// The built app: the account page, the public listing, and deleting a link or an account.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { db, rpc } from "../lib/db.ts";
import { hashToken } from "../lib/http.ts";
import { browser, invented, refused, secrets, share, visit } from "./support/browser.ts";
import { freePort, newToken, sameHour, type Site, start } from "./support/site.ts";

// `noted` has the stand-in cache, which writes down what it is asked to clear and fails while the file `broken` exists.
const cache = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-account-")), broken = path.join(cache, "broken");
const cleared = () => (existsSync(`${cache}/cleared`) ? readFileSync(`${cache}/cleared`, "utf8") : "").split("\n").filter(Boolean);

/** Stands between a server and Supabase. `meet` runs before each question, and stops it from being answered by returning true. */
const gate = { url: "", asked: [] as string[], meet: async (_question: string): Promise<unknown> => false };
const between = http.createServer(async (request, response) => {
  const { method, headers } = request, question = `${method} ${request.url}`, body = Buffer.concat(await request.toArray());
  gate.asked.push(question);
  if (await gate.meet(question)) return request.socket.destroy();
  const reply = await fetch(process.env.SUPABASE_URL + request.url!, { method, body: body.length ? body : undefined,
    headers: { apikey: String(headers.apikey), ...(headers.authorization && { authorization: headers.authorization }) } });
  response.writeHead(reply.status).end(Buffer.from(await reply.arrayBuffer()));
});

let site: Site, noted: Site, gated: Site, down: Site, closed: Site;
before(async () => {
  await new Promise<void>((ready) => between.listen(0, "127.0.0.1", ready));
  gate.url = `http://127.0.0.1:${(between.address() as AddressInfo).port}`;
  const noting = { CACHE_FOLDER: cache, NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, "support/cache.mjs"))}` };
  [site, noted, gated, down, closed] = await Promise.all([start(), start(noting), start({ ...noting, SUPABASE_URL: gate.url }),
    start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ BOARDS_ENABLED: "0" })]);
  visit(site);
});
after(() => {
  between.close();
  between.closeAllConnections();
  rmSync(cache, { recursive: true });
});

type Browser = ReturnType<typeof browser>;
const remove = (me: Browser, place = "/api/me", on = site) => me.send("DELETE", place, { on });
const list = (me: Browser, listed: unknown, on = site) => me.send("PATCH", "/api/me", { body: { public: listed }, on });
const GONE = "__Host-session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax";

/** Somebody signed in, on the public boards, with a claimed link and a friend board of their own. */
async function person() {
  const me = browser(), who = await me.signIn(invented()), link = await share();
  assert.equal((await me.post("/api/claim", { token: link.token, public: true })).status, 200);
  const [{ id }] = await db("GET", `profiles?github_id=eq.${who.id}&select=id`), board = randomBytes(9).toString("base64url"), invite = hashToken(newToken());
  assert.equal(await rpc("create_board", { p_id: board, p_owner_id: id, p_invite_hash: invite }), true);
  secrets.push(link.id, link.edit, id, board);
  return { me, who, name: who.name, id, link: link.id, board, invite };
}
type Person = Awaited<ReturnType<typeof person>>;
const join = async (who: Person, board: Person) => assert.equal((await rpc("join_board", { p_invite_hash: board.invite, p_profile_id: who.id })).status, "joined");

/** Every row somebody has, their sign-in included. */
async function holdings({ id, link, board }: Person) {
  const rows = await Promise.all([`profiles?id=eq.${id}`, `shares?id=eq.${link}`, `leaderboard_entries?profile_id=eq.${id}`, `friend_boards?id=eq.${board}`,
    `friend_board_members?profile_id=eq.${id}`].map((query) => db("GET", `${query}&select=*`)));
  // The stand-in can't list users, and answers 400 when a profile is added for a user who isn't there. Here it is there or taken: 23503 or 23505.
  const user = await db("POST", "profiles", { id, github_id: randomBytes(5).readUInt32BE() + 1, username: "probe" }).then(() => "no profile", (error) => error.code);
  return { rows, user };
}
const statuses = (id: string) => Promise.all([`/s/${id}`, `/s/${id}/opengraph-image`].map(async (place) => (await fetch(site.url + place)).status));

test("deleting an account removes everything of theirs, and nothing of anybody else's", async () => {
  const [ann, bob] = await Promise.all([person(), person()]);
  await join(ann, bob);
  const bobs = await holdings(bob);
  await join(bob, ann);
  assert.deepEqual((await holdings(ann)).rows.map((rows) => rows.length), [1, 1, 1, 1, 2]);
  assert.deepEqual([await statuses(ann.link), await statuses(bob.link)], [[200, 200], [200, 200]]);

  const reply = await remove(ann.me);
  assert.deepEqual([reply.status, reply.text, reply.set, reply.headers.get("cache-control")], [204, "", [GONE], "no-store"]);
  assert.deepEqual(await holdings(ann), { rows: [[], [], [], [], []], user: "23503" });
  assert.deepEqual(await statuses(ann.link), [404, 404]);
  assert.match((await ann.me.get("/account")).text, /Sign in with GitHub/);

  // Bob is as he was before he joined Ann's board, and that board is gone for him too.
  assert.deepEqual([await holdings(bob), await statuses(bob.link)], [bobs, [200, 200]]);
  assert.deepEqual((await db("GET", `friend_board_members?board_id=eq.${bob.board}&select=profile_id`)).map((row: any) => row.profile_id), [bob.id]);

  // Coming back starts from nothing, and off the boards.
  for (const again of [browser(), browser()]) await again.signIn(ann.who);
  const [fresh, ...more] = await db("GET", `profiles?github_id=eq.${ann.who.id}&select=*`);
  assert.deepEqual([fresh.public, fresh.id === ann.id, more], [false, false, []]);
});

test("each change clears exactly the stored copies it makes wrong", async () => {
  const [ann, bob] = await Promise.all([person(), person()]), tags = (id: string) => [`share:${id}`, `_N_T_/s/${id}`, `_N_T_/s/${id}/opengraph-image`, "boards"];
  const clears = async (action: () => Promise<{ status: number }>, expected: string[]) => {
    const before = cleared().length;
    assert.equal((await action()).status, 204);
    assert.deepEqual(cleared().slice(before).sort(), expected.sort());
  };
  await clears(() => list(ann.me, false, noted), ["boards"]);
  await clears(() => remove(ann.me, "/api/me/share", noted), tags(ann.link));
  await clears(() => remove(ann.me, "/api/me/share", noted), []);
  await clears(() => remove(ann.me, "/api/me", noted), ["boards"]);
  await clears(() => remove(bob.me, "/api/me", noted), tags(bob.link));
});

test("deleting an account again is safe, one after the other and at the same moment", async () => {
  const [ann, bob] = await Promise.all([person(), person()]), copy = browser();
  copy.jar.set("__Host-session", ann.me.jar.get("__Host-session")!);
  assert.equal((await remove(ann.me)).status, 204);
  refused(await remove(copy), 401);

  // Somebody else's request deletes the user while this one is under way.
  gate.meet = async (question) => {
    if (question.startsWith("GET /rest/v1/shares")) await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users/${bob.id}`, { method: "DELETE", headers: { apikey: process.env.SUPABASE_SECRET_KEY! } });
  };
  const reply = await remove(bob.me, "/api/me", gated);
  gate.meet = async () => false;
  assert.deepEqual([reply.status, reply.set], [204, [GONE]]);
  assert.deepEqual((await holdings(bob)).user, "23503");
});

test("deleting only the link keeps the account and its boards, and is safe to repeat", async () => {
  const [ann, bob] = await Promise.all([person(), person()]), before = await holdings(ann), bobs = await holdings(bob);
  assert.deepEqual(await statuses(ann.link), [200, 200]);
  for (let i = 0; i < 2; i++) {
    const reply = await remove(ann.me, "/api/me/share");
    assert.deepEqual([reply.status, reply.text, reply.set], [204, "", []]);
  }
  const [profile, , , board, places] = before.rows;
  assert.deepEqual(await holdings(ann), { rows: [profile, [], [], board, places], user: "23505" });
  assert.deepEqual([await statuses(ann.link), await holdings(bob), await statuses(bob.link)], [[404, 404], bobs, [200, 200]]);
  assert.match((await ann.me.get("/account")).text, /None yet\. Run <code[^>]*>uvx git\+https:\S+ share<\/code>/);
});

test("the public listing changes only for a real true or false, and only for oneself", async () => {
  const [ann, bob] = await Promise.all([person(), person()]), listed = async (who: Person) => (await db("GET", `profiles?id=eq.${who.id}&select=public`))[0].public;
  for (const wrong of ["false", 0, null, "", [], {}]) refused(await list(ann.me, wrong), 400, JSON.stringify(wrong));
  for (const body of [{}, { public: false, extra: 1 }, { public: false, id: bob.id }, { public: false, hidden: false }, [], "false"])
    refused(await ann.me.send("PATCH", "/api/me", { body }), 400, JSON.stringify(body));
  assert.equal(await listed(ann), true);
  for (const value of [false, false, true, false]) {
    assert.deepEqual([(await list(ann.me, value)).status, await listed(ann), await listed(bob)], [204, value, true]);
    assert.equal(/id="public"[^>]* checked/.test((await ann.me.get("/account")).text), value);
  }
});

const CHANGES = [["PATCH", "/api/me", { public: false }], ["DELETE", "/api/me/share"], ["DELETE", "/api/me"]] as const;

test("other sites, people who aren't signed in, and too many requests are refused, and change nothing", async () => {
  await sameHour();
  const ann = await person(), before = await holdings(ann), session = ann.me.jar.get("__Host-session")!;
  for (const [method, place, body] of CHANGES) {
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1", ""]) {
      const reply = await ann.me.send(method, place, { body, headers: { origin } });
      refused(reply, 403, `${method} ${place} from ${origin}`);
      assert.deepEqual(reply.set, []);
    }
    const reply = await fetch(site.url + place, { method, body: JSON.stringify(body), headers: { cookie: `__Host-session=${session}` } });
    assert.equal(reply.status, 403, `${method} ${place} with no origin`);
    refused(await browser().send(method, place, { body }), 401, `${method} ${place}`);
  }
  // None of those counted. These do, and all three share one limit.
  const tries = await Promise.all(Array.from({ length: 30 }, () => list(ann.me, "no")));
  assert(tries.every(({ status }) => status === 400), String(tries.map(({ status }) => status)));
  for (const [method, place, body] of CHANGES) refused(await ann.me.send(method, place, { body }), 429, `${method} ${place}`);
  assert.deepEqual(await holdings(ann), before);
  assert.equal((await ann.me.post("/auth/signout")).status, 204, "signing out has no limit");
});

test("when stored copies can't be cleared, the reply says what is done and what isn't", async () => {
  const [ann, bob] = await Promise.all([person(), person()]);
  writeFileSync(broken, "");
  try {
    const off = await list(ann.me, false, noted), link = await remove(ann.me, "/api/me/share", noted), account = await remove(bob.me, "/api/me", noted);
    for (const [reply, words] of [[off, /^That is saved, but .* up to five minutes\.$/], [link, /^Your link is deleted, but .* until the site rechecks it, on a visit an hour or more later\.$/],
      [account, /^Your account and its data are deleted, but .* until the site rechecks it, on a visit an hour or more later\.$/]] as const) {
      refused(reply, 424);
      assert.match(reply.data.error, words);
    }
    assert.deepEqual([off.set, link.set, account.set], [[], [], [GONE]]);
  } finally {
    rmSync(broken);
  }
  const left = await holdings(ann);
  assert.deepEqual([left.rows[0][0].public, left.rows[1], left.rows[2]], [false, [], []]);
  assert.deepEqual(await holdings(bob), { rows: [[], [], [], [], []], user: "23503" });
});

test("with Supabase down, or failing at any step, nothing is half-done", async () => {
  const ann = await person(), before = await holdings(ann), seen = cleared().length;
  const unchanged = async (reply: Awaited<ReturnType<Browser["send"]>>, what: string) => {
    refused(reply, 503, what);
    assert.match(reply.data.error, /Try again in a few minutes/);
    assert.deepEqual([reply.set, await holdings(ann), cleared().length], [[], before, seen], what);
  };
  for (const [method, place, body] of CHANGES) await unchanged(await ann.me.send(method, place, { body, on: down }), `${method} ${place}, down`);
  const steps = { "/api/me/share": ["GET /auth/", "GET /rest/v1/profiles", "POST /rest/v1/rpc/hit", "GET /rest/v1/shares", "DELETE /rest/v1/shares"],
    "/api/me": ["GET /auth/", "GET /rest/v1/profiles", "POST /rest/v1/rpc/hit", "GET /rest/v1/shares", "DELETE /auth/v1/admin/users"] };
  try {
    for (const [place, failing] of Object.entries(steps)) for (const step of failing) {
      let met = false;
      gate.meet = async (question) => question.startsWith(step) && (met = true);
      await unchanged(await remove(ann.me, place, gated), `${place}, failing at ${step}`);
      assert(met, `${place} never asked ${step}`);
    }
  } finally {
    gate.meet = async () => false;
  }
  assert.equal((await remove(ann.me, "/api/me", gated)).status, 204, "and afterwards it works");
});

test("everything works with the boards off", async () => {
  const ann = await person();
  assert((await ann.me.get("/account", { on: closed })).text.includes(ann.link));
  assert.equal((await list(ann.me, false, closed)).status, 204);
  assert.equal((await holdings(ann)).rows[0][0].public, false);
  assert.equal((await remove(ann.me, "/api/me/share", closed)).status, 204);
  assert.match((await ann.me.get("/account", { on: closed })).text, /can’t be attached while leaderboards are closed/);
  assert.equal((await remove(ann.me, "/api/me", closed)).status, 204);
  assert.deepEqual(await holdings(ann), { rows: [[], [], [], [], []], user: "23503" });
});

test("the page shows a person their own link and dates, and never anybody else's", async () => {
  const [ann, bob, cat] = await Promise.all([person(), person(), person()]);
  await join(ann, bob);
  await db("PATCH", `shares?id=eq.${ann.link}`, { created_at: "2026-03-04T23:59:00Z", updated_at: "2026-05-06T00:01:00Z" });
  const { text } = await ann.me.get("/account?id=" + bob.id), out = (await browser().get("/account")).text;
  assert(text.includes(`<a href="/s/${ann.link}">https://wrapped.example/s/${ann.link}</a>`) && text.includes(`@${ann.name}`));
  assert(text.includes("Online since 4\u00a0March\u00a02026. Last updated 6\u00a0May\u00a02026."));
  assert.doesNotMatch(text, /<style|<script(?! type="module" src="\/page\.js"><\/script>)|\sstyle=|\son[a-z]+=/i);
  assert.equal((await ann.me.get("/page.js")).status, 200);
  for (const value of [bob.link, bob.id, cat.link, cat.name, cat.id, cat.board]) assert(!text.includes(value));
  assert(text.includes(`<a href="/boards/${bob.board}">@${bob.name}’s board</a>`), "a board they are on is missing");
  for (const value of [ann.link, ann.name, bob.link, bob.name]) assert(!out.includes(value));

  // A link that a newer one replaced isn't theirs any more, so it isn't shown and isn't deleted.
  const newer = await share();
  secrets.push(newer.id);
  await ann.me.post("/api/claim", { token: newer.token, public: false });
  const later = (await ann.me.get("/account")).text;
  assert(later.includes(newer.id) && !later.includes(ann.link));
  assert.equal((await remove(ann.me)).status, 204);
  assert.deepEqual([await statuses(newer.id), await statuses(ann.link)], [[404, 404], [200, 200]]);
});

test("an address gets 20 sign-ins an hour, and Supabase isn't asked about the rest", async () => {
  await sameHour();
  const me = browser(), callback = async (place: string) => (await me.get(place, { on: gated })).to;
  for (let i = 0; i < 20; i++) {
    await me.post("/auth/github", { next: "/account" });
    assert.equal(await callback("/auth/callback?code=made-up"), "/account?signin=failed");
  }
  const who = invented(), place = await me.approve(who), other = browser(), asked = gate.asked.length;
  assert.equal(await callback(place), "/account?signin=failed");
  assert.equal(me.jar.size, 0);
  assert.deepEqual(gate.asked.slice(asked), ["POST /rest/v1/rpc/hit_rate_limit"]);
  assert.equal((await other.signIn(invented(), { on: site })).to, "/account", "another address isn't affected");
});

// Last, so that it covers everything the tests above sent.
test("no name, link, token or cookie is in any server's log", () => {
  assert(secrets.length > 60);
  for (const { log } of [site, noted, gated, down, closed]) for (const value of secrets) {
    assert(!log().includes(value), "a secret was logged");
    assert(!log().includes(hashToken(value)), "a secret's hash was logged");
  }
  assert.match(noted.log(), /request failed Error unexpected/, "nothing was logged, so this proves nothing");
  assert.match(down.log(), /request failed \w+ unreachable/);
});
