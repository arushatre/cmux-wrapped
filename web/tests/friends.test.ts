// The built app: friend boards. Who may do what is also tested on the database itself, in supabase/tests/security.test.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { db } from "../lib/db.ts";
import { hashToken } from "../lib/http.ts";
import { openPeriods } from "../lib/standings.ts";
import { browser, invented, refused, secrets, visit } from "./support/browser.ts";
import { freePort, newToken, sameHour, type Site, start, web } from "./support/site.ts";

let site: Site, down: Site, closed: Site;
before(async () => {
  [site, down, closed] = await Promise.all([start(), start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ BOARDS_ENABLED: "0" })]);
  visit(site);
});

const MISSING = "AAAAAAAAAAAA", NOBODY = "00000000-0000-4000-8000-000000000000";
async function person() {
  const me = browser(), who = await me.signIn(invented()), [{ id }] = await db("GET", `profiles?github_id=eq.${who.id}&select=id`);
  secrets.push(id);
  return { ...me, me, name: who.name, github: who.id, id: id as string };
}
type Person = Awaited<ReturnType<typeof person>>;
const people = (count: number) => Promise.all(Array.from({ length: count }, person));
const invited = (link: string) => {
  const [, token] = /^https:\/\/wrapped\.example\/join#([\w-]{43})$/.exec(link)!;
  secrets.push(token);
  return token;
};
/** A board as its owner makes it, with these people on it. */
async function board(owner: Person, ...members: Person[]) {
  const { status, data } = await owner.post("/api/boards"), [, id] = /^https:\/\/wrapped\.example\/boards\/([\w-]{12})$/.exec(data.url)!;
  assert.deepEqual([status, Object.keys(data)], [200, ["url", "invite_url"]]);
  secrets.push(id);
  const made = { id, at: `/boards/${id}`, token: invited(data.invite_url) };
  for (const who of members) assert.equal((await join(who, made.token)).status, 200);
  return made;
}
const join = (who: Person, token: unknown) => who.post("/api/boards/join", { token });
const look = (who: Person, token: unknown) => who.post("/api/boards/join/preview", { token });
const drop = (who: Person, at: string, member = "") => who.send("DELETE", `/api${at}${member && `/members/${member}`}`);
const renew = (who: Person, at: string) => who.post(`/api${at}/invite`);
const members = async (id: string) => (await db("GET", `friend_board_members?board_id=eq.${id}&select=profile_id`)).map((row: any) => row.profile_id).sort();
const stored = async (id: string) => [await db("GET", `friend_boards?id=eq.${id}&select=*`), await members(id)];
const ids = (...all: Person[]) => all.map(({ id }) => id).sort();
const rows = (text: string) => [...text.matchAll(/<tr[^>]*><td role="cell">(\d*)<\/td>.*?>@([^<]+)<\/a>(.*?)<\/p>.*?<td role="cell">([^<]*)<\/td><\/tr>/g)].map(([, rank, name, days, value]) => [rank, name, value, days.length > 0]);

test("the whole path: create, look, join, and see each other", async () => {
  const [ann, bob] = await people(2);
  assert.match((await ann.get("/account")).text, /None yet\. Create one.*Create a friend board/s);
  const { id, at, token } = await board(ann), name = `@${ann.name}’s board`;
  assert.match((await browser().get("/join")).text, /data-signin="\/join"/);

  const first = await look(bob, token);
  assert.deepEqual([first.status, first.data], [200, { name, members: 1, url: null }]);
  assert.deepEqual(await members(id), [ann.id], "looking joined");
  const page = (await bob.get("/join")).text;
  assert(page.includes(`@${bob.name}`) && /your numbers.*even if you’re not on the public boards/.test(page));
  assert.equal((await bob.get(at)).status, 404);

  const joined = await join(bob, token);
  assert.deepEqual([joined.status, joined.data], [200, { url: `https://wrapped.example${at}` }]);
  assert.deepEqual((await look(bob, token)).data, { name, members: 2, url: `https://wrapped.example${at}` });
  for (const who of [ann, bob]) {
    const { status, text } = await who.get(at);
    assert.equal(status, 200);
    assert.deepEqual(rows(text).map(([, name]) => name).sort(), [ann.name, bob.name].sort());
    assert((await who.get("/account")).text.includes(`<a href="${at}">${name}</a> <span class="small">2 people</span>`));
  }
});

test("only a hash of the invite is kept, and no page shows the link again", async () => {
  const [ann, bob] = await people(2), { id, at, token } = await board(ann, bob), hash = hashToken(token);
  assert.equal((await db("GET", `friend_boards?id=eq.${id}&select=invite_hash`))[0].invite_hash, hash);
  for (const who of [ann, bob]) for (const place of [at, "/account", "/join"]) {
    const { text } = await who.get(place);
    for (const value of [token, hash, "example.com"]) assert(!text.includes(value), `${place} shows ${value}`);
  }
});

test("several boards of one owner are numbered in the order they were made", async () => {
  const [ann, bob] = await people(2), made = [await board(ann, bob), await board(ann), await board(ann)], other = await board(bob);
  const listed = async (who: Person) => [...(await who.get("/account")).text.matchAll(/<li><a href="(\/boards\/[^"]+)">([^<]+)<\/a>/g)].map(([, at, name]) => [at, name]);
  assert.deepEqual(await listed(ann), made.map(({ at }, i) => [at, `@${ann.name}’s board ${i + 1}`]));
  assert.deepEqual(await listed(bob), [[other.at, `@${bob.name}’s board`], [made[0].at, `@${ann.name}’s board 1`]]);
  assert((await bob.get(made[0].at)).text.includes(`<span class="name">@${ann.name}’s</span> board 1</h1>`));
});

test("someone who isn't on a board can't tell it from one that doesn't exist", async () => {
  const [ann, bob, eve] = await people(3), { at, token } = await board(ann, bob), out = browser();
  const seen = async (who: Pick<Person, "get">, place: string) => {
    const { status, text, headers } = await who.get(place);
    return { status, text, type: headers.get("content-type"), cache: headers.get("cache-control") };
  };
  const nothing = await seen(eve, `/boards/${MISSING}`);
  assert.deepEqual([nothing.status, nothing.cache, /There’s no such board/.test(nothing.text)], [404, "no-store", true]);
  for (const place of [at, `${at}/year/prompts`, `/boards/${MISSING}/year/prompts`, `${at}/month/focus`, `${at}/week`, `${at}/week/focus/x`, `${at}/week/hidden`, "/boards", "/boards/short", "/boards/%27or%271%27%3D%271"])
    assert.deepEqual(await seen(eve, place), nothing, place);

  // Signed out, the page doesn't look, so it can't tell either.
  const asked = await seen(out, `/boards/${MISSING}`);
  assert.deepEqual([asked.status, /data-signin="\/account"/.test(asked.text), /takes you to your account/.test(asked.text)], [200, true, true]);
  assert.deepEqual(await seen(out, at), asked);

  const refusals = [];
  for (const place of [at, `/boards/${MISSING}`, "/boards/short"]) refusals.push(await drop(eve, place), await renew(eve, place), await drop(eve, place, bob.id), await drop(eve, place, eve.id), await drop(eve, place, NOBODY), await drop(eve, place, "x"));
  for (const reply of refusals) {
    refused(reply, 404);
    assert.equal(reply.text, refusals[0].text);
  }
  await drop(bob, at, bob.id);
  assert.deepEqual(await seen(bob, at), nothing, "after leaving");
  assert.equal((await look(eve, token)).data.url, null, "the address was given before joining");
});

test("outsiders and members can't do what the owner can, and nobody acts for somebody else", async () => {
  const [ann, bob, cat, eve] = await people(4), mine = await board(ann, bob, cat), hers = await board(eve, bob), before = [await stored(mine.id), await stored(hers.id)];
  for (const who of [bob, eve]) for (const [what, reply] of Object.entries({ delete: await drop(who, mine.at), invite: await renew(who, mine.at),
    "remove a member": await drop(who, mine.at, cat.id), "remove the owner": await drop(who, mine.at, ann.id) })) refused(reply, 404, `${what} as ${who === bob ? "a member" : "an outsider"}`);
  refused(await drop(ann, mine.at, ann.id), 404, "the owner leaves");
  refused(await drop(ann, hers.at, bob.id), 404, "the owner of another board");
  refused(await drop(ann, mine.at, eve.id), 404, "somebody who isn't on it");
  assert.deepEqual([await stored(mine.id), await stored(hers.id)], before);
});

test("a member's page has no other member's id and nothing for the owner, and the owner's has both", async () => {
  const [ann, bob, cat] = await people(3), { at } = await board(ann, bob, cat), [owner, member] = [(await ann.get(at)).text, (await bob.get(at)).text];
  assert.deepEqual([ann, bob, cat].map(({ id }) => member.includes(id)), [false, true, false]);
  assert(member.includes(`data-delete="/api${at}/members/${bob.id}">Leave<`));
  assert.doesNotMatch(member, /<select|id="renew"|id="delete"|board\.js/);
  assert.deepEqual([ann, bob, cat].map(({ id }) => owner.includes(id)), [false, true, true]);
  assert.match(owner, /<select.*id="renew"|id="renew".*<select/s);
  assert.match(owner, /This also cancels the invite link/);
  assert.match(owner, /A new link stops the old one working/);
  assert.doesNotMatch(owner, /Leave this board/);
});

test("the ranking has everyone on the board, and never a hidden number", async () => {
  const all = await people(7), [ann, bob, cat, dan, none, hidden, entry] = all, { at } = await board(ann, bob, cat, dan, none, hidden, entry);
  const today = new Date().toISOString().slice(0, 10), { week, year } = openPeriods();
  const enter = async (who: Person, period: string, numbers: Record<string, number | null>, over = {}) => {
    const share = newToken().slice(0, 12);
    await db("POST", "shares", { id: share, edit_hash: hashToken(newToken()), payload: { periods: [] } });
    await db("POST", "leaderboard_entries", { profile_id: who.id, period, share_id: share, from_day: today, to_day: today, ...numbers, ...over });
  };
  await enter(ann, week.key, { focus_seconds: 60, prompts: 10 });
  await enter(bob, week.key, { focus_seconds: 7200, prompts: 10 });
  await enter(cat, week.key, { focus_seconds: 60, prompts: 0 });
  await enter(dan, year.key, { focus_seconds: 9000 });
  await enter(hidden, week.key, { focus_seconds: 4242, prompts: 4242 });
  await enter(entry, week.key, { focus_seconds: 4242, prompts: 4242 }, { hidden: true });
  await db("PATCH", `profiles?id=eq.${hidden.id}`, { hidden: true });
  const names = (...some: Person[]) => some.map(({ name }) => name).sort(), blank = (...some: Person[]) => names(...some).map((name) => ["", name, "no data", false]);

  const expected = {
    "": [["1", bob.name, "2\u00a0h", true], ...names(ann, cat).map((name) => ["2", name, "1\u00a0min", true]), ...blank(dan, none, hidden, entry)],
    "/week/prompts": [...names(ann, bob).map((name) => ["1", name, "10", true]), ...blank(cat, dan, none, hidden, entry)],
    "/year/focus": [["1", dan.name, "2\u00a0h 30\u00a0min", true], ...blank(ann, bob, cat, none, hidden, entry)],
    "/last-week/agents": blank(...all),
  };
  for (const [view, list] of Object.entries(expected)) for (const who of [ann, none]) {
    const { text } = await who.get(at + view);
    assert.deepEqual(rows(text), list, view);
    assert.match(text, /<p class="small">Self-reported: /);
    assert(!text.includes("4,242") && !text.includes("1\u00a0h 10\u00a0min"), "a hidden number");
    assert.equal(/No numbers here yet/.test(text), view === "/last-week/agents");
    for (const [, link] of text.matchAll(/<li><a href="([^"]+)"/g)) assert(link.startsWith(at) && (await who.get(link)).status === 200, link);
  }
});

test("a removed member can't come back with the old link, and a new link ends the one before", async () => {
  const [ann, bob, cat] = await people(3), { id, at, token } = await board(ann, bob);
  const gone = await drop(ann, at, bob.id);
  assert.deepEqual([gone.status, gone.text, gone.headers.get("cache-control")], [204, "", "no-store"]);
  for (const who of [bob, cat]) for (const reply of [await look(who, token), await join(who, token)]) {
    refused(reply, 410);
    assert.equal(reply.data.error, "This invite link doesn't work any more. Ask the board's owner for a new one.");
  }
  const links = [];
  for (let i = 0; i < 2; i++) {
    const { status, data } = await renew(ann, at);
    assert.deepEqual([status, Object.keys(data)], [200, ["invite_url"]]);
    links.push(invited(data.invite_url));
  }
  refused(await join(cat, links[0]), 410);
  assert.deepEqual(await members(id), [ann.id]);
  assert.equal((await join(cat, links[1])).status, 200);
  for (const wrong of ["short", newToken(), 1, null, hashToken(links[1])]) for (const reply of [await look(bob, wrong), await join(bob, wrong)]) refused(reply, 410, String(wrong));
  assert.deepEqual(await members(id), ids(ann, cat));
});

test("leaving takes only that person off, and the link still works", async () => {
  const [ann, bob, cat] = await people(3), { id, at, token } = await board(ann, bob, cat);
  assert.equal((await drop(bob, at, bob.id)).status, 204);
  assert.deepEqual(await members(id), ids(ann, cat));
  assert(!(await bob.get("/account")).text.includes(at));
  refused(await drop(bob, at, bob.id), 404, "leaving twice");
  assert.equal((await join(bob, token)).status, 200);
});

test("joining twice counts once, and the last place goes to one of those who ask at once", async () => {
  const racers = await people(5), [ann, bob, ...rest] = racers, { id, token } = await board(ann);
  const twice = await Promise.all([join(bob, token), join(bob, token)]);
  assert.deepEqual([twice.map(({ status }) => status), await members(id)], [[200, 200], ids(ann, bob)]);
  const add = async () => {
    const reply = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, { method: "POST", headers: { apikey: process.env.SUPABASE_SECRET_KEY! }, body: JSON.stringify({ email: `${newToken()}@example.com`, password: "invented" }) });
    const { id: user } = await reply.json(), who = invented();
    await db("POST", "profiles", { id: user, github_id: who.id, username: who.name });
    await db("POST", "friend_board_members", { board_id: id, profile_id: user });
  };
  for (let i = 0; i < 47; i++) await add();
  const replies = await Promise.all(rest.map((who) => join(who, token)));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409, 409]);
  const full = replies.find(({ status }) => status === 409)!;
  refused(full, 409);
  assert.match(full.data.error, /full.*50 people/);
  assert.equal((await members(id)).length, 50);
  assert.equal((await join(bob, token)).status, 200, "somebody already on a full board");
});

test("nobody owns more than 10 boards, and the reply and the page say so", async () => {
  const [ann] = await people(1), replies = await Promise.all(Array.from({ length: 12 }, () => ann.post("/api/boards")));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [...Array(10).fill(200), 409, 409]);
  const over = replies.find(({ status }) => status === 409)!;
  refused(over, 409);
  assert.match(over.data.error, /10 boards.*Delete one/);
  assert.equal((await db("GET", `friend_boards?owner_id=eq.${ann.id}&select=id`)).length, 10);
  const { text } = await ann.get("/account");
  assert(/You own 10 boards/.test(text) && !/id="create"/.test(text));
});

test("deleting a board, or its owner's account, takes it from everyone and touches nothing else", async () => {
  const [ann, bob] = await people(2), one = await board(ann, bob), two = await board(ann, bob), hers = await board(bob, ann), kept = await stored(two.id);
  assert.equal((await drop(ann, one.at)).status, 204);
  assert.deepEqual([await stored(one.id), await stored(two.id)], [[[], []], kept]);
  for (const who of [ann, bob]) assert.equal((await who.get(one.at)).status, 404);
  refused(await drop(ann, one.at), 404, "deleting it twice");
  refused(await join(bob, one.token), 410);

  assert.equal((await ann.send("DELETE", "/api/me")).status, 204);
  assert.deepEqual([await stored(two.id), await members(hers.id)], [[[], []], [bob.id]]);
  assert.equal((await bob.get(two.at)).status, 404);
});

const writes = ({ at, token }: { at: string; token: string }, member: string) => [["POST", "/api/boards"], ["DELETE", `/api${at}`], ["POST", `/api${at}/invite`], ["DELETE", `/api${at}/members/${member}`],
  ["POST", "/api/boards/join/preview", { token }], ["POST", "/api/boards/join", { token }]] as [string, string, unknown?][];

test("other sites, people who aren't signed in, and extra fields are refused, and change nothing", async () => {
  const [ann, bob] = await people(2), made = await board(ann, bob), before = await stored(made.id);
  for (const [method, place, body] of writes(made, bob.id)) {
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1", ""]) refused(await ann.send(method, place, { body, headers: { origin } }), 403, `${method} ${place} from ${origin}`);
    const reply = await fetch(site.url + place, { method, body: JSON.stringify(body), headers: { cookie: `__Host-session=${ann.jar.get("__Host-session")}` } });
    assert.equal(reply.status, 403, `${method} ${place} with no origin`);
    refused(await browser().send(method, place, { body }), 401, `${method} ${place}`);
    if (body) for (const wrong of [{ ...body, profile: bob.id }, {}, []]) refused(await ann.send(method, place, { body: wrong }), 400, `${place} ${JSON.stringify(wrong)}`);
  }
  assert.deepEqual([await stored(made.id), (await db("GET", `friend_boards?owner_id=eq.${ann.id}&select=id`)).length], [before, 1]);
});

test("an address gets 20 tries at an invite and 30 changes an hour", async () => {
  await sameHour();
  const [ann, bob, cat] = await people(3), made = await board(ann, bob);
  const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? look : join)(cat, "x")));
  assert(tries.every(({ status }) => status === 410));
  refused(await look(cat, made.token), 429);
  refused(await join(cat, made.token), 429);

  const changes = await Promise.all(Array.from({ length: 30 }, () => drop(bob, `/boards/${MISSING}`)));
  assert(changes.every(({ status }) => status === 404));
  for (const [method, place, body] of writes(made, bob.id).slice(0, 4)) refused(await bob.send(method, place, { body }), 429, `${method} ${place}`);
  assert.deepEqual(await members(made.id), ids(ann, bob));
});

test("with Supabase down, everything says to try later", async () => {
  const [ann, bob] = await people(2), made = await board(ann, bob);
  for (const [method, place, body] of writes(made, bob.id)) refused(await ann.send(method, place, { body, on: down }), 503, `${method} ${place}`);
  for (const place of [made.at, `/boards/${MISSING}`, "/join", "/account"]) {
    const { status, text, headers } = await ann.get(place, { on: down });
    assert.deepEqual([status, /Try again in a few minutes/.test(text), headers.get("cache-control")], [503, true, "no-store"], place);
  }
});

test("with boards off, pages and changes are a 404, and deleting an account still works", async () => {
  const [ann, bob] = await people(2), made = await board(ann, bob), before = await stored(made.id);
  for (const [method, place, body] of writes(made, bob.id)) refused(await ann.send(method, place, { body, on: closed }), 404, `${method} ${place}`);
  for (const place of [made.at, "/boards", "/join"]) {
    const { status, text } = await ann.get(place, { on: closed });
    assert.deepEqual([status, /Leaderboards aren’t open/.test(text)], [404, true], place);
  }
  const account = await ann.get("/account", { on: closed });
  assert(account.status === 200 && !account.text.includes(made.at) && !account.text.includes('id="create"'));
  assert.deepEqual(await stored(made.id), before);
  assert.equal((await ann.send("DELETE", "/api/me", { on: closed })).status, 204);
  assert.deepEqual(await stored(made.id), [[], []]);
});

test("the pages have the strict policy, nothing inline, and stay out of caches and search engines", async () => {
  const [ann, bob] = await people(2), { at } = await board(ann, bob), out = browser(), csp = (await out.get("/account")).headers.get("content-security-policy");
  for (const [who, place] of [[ann, at], [bob, at], [out, at], [ann, `/boards/${MISSING}`], [ann, "/join"], [out, "/join"], [ann, "/account"]] as const) {
    const { text, headers } = await who.get(place);
    assert.deepEqual(["content-security-policy", "cache-control", "x-robots-tag"].map((name) => headers.get(name)), [csp, "no-store", "noindex"], place);
    assert(text.includes('<meta name="robots" content="noindex">'));
    assert.doesNotMatch(text, /<style|<script(?! type="module" src="\/[a-z]+\.js"><\/script>)|\sstyle=|\son[a-z]+=/i);
    for (const [, file] of text.matchAll(/(?:src|href)="(\/[a-z]+\.(?:js|css))"/g)) assert.equal((await out.get(file)).status, 200, file);
  }
});

// As for the claim page: this only pins the order, and the rest was checked in Chrome.
test("the join page's script clears the address bar before it loads or sends anything", () => {
  const code = readFileSync(`${web}/public/join.js`, "utf8"), cleared = code.indexOf("history.replaceState(");
  assert(cleared > 0 && !/^import\s/m.test(code));
  for (const later of ["sessionStorage.", "import(", "post("]) assert(code.indexOf(later) > cleared, later);
  assert.doesNotMatch(code + readFileSync(`${web}/public/board.js`, "utf8") + readFileSync(`${web}/public/account.js`, "utf8"), /innerHTML|insertAdjacentHTML|document\.write/);
});

// Last, so that it covers everything the tests above sent.
test("no invite, hash, board, name or cookie is in any server's log", () => {
  assert(secrets.length > 100);
  for (const { log } of [site, down, closed]) for (const value of secrets) {
    assert(!log().includes(value), "a secret was logged");
    assert(!log().includes(hashToken(value)), "a secret's hash was logged");
  }
  assert.match(down.log(), /request failed \w+ unreachable/, "nothing was logged, so this proves nothing");
});
