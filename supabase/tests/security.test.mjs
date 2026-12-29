// Attacks the database through its public web address, with invented data. See docs/ARCHITECTURE.md, section 9.
// Run: node --env-file=.env.supabase --test supabase/tests/security.test.mjs
// It creates its own users and deletes them, and everything they own, at the end.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";

const { SUPABASE_URL: URL_, SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE, SUPABASE_SECRET_KEY: SECRET } = process.env;
assert(URL_ && PUBLISHABLE && SECRET, "Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY.");

const hash = (text) => createHash("sha256").update(text).digest("hex");
const id = () => randomBytes(9).toString("base64url");
const token = () => hash(randomBytes(32));
const users = [], shares = [], keys = [];

async function call(method, path, { key = SECRET, jwt, body } = {}) {
  const headers = { apikey: key, "Content-Type": "application/json", Prefer: "return=representation" };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  const reply = await fetch(URL_ + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const text = await reply.text();
  return { status: reply.status, data: text ? JSON.parse(text) : null };
}
// The server's own calls, with the secret key. Anything but success is a broken test.
async function ok(method, path, body) {
  const reply = await call(method, path, { body });
  assert(reply.status < 300, `${method} ${path}: ${reply.status} ${JSON.stringify(reply.data)}`);
  return reply.data;
}
const rpc = (name, body) => ok("POST", `/rest/v1/rpc/${name}`, body);
const rows = (path) => ok("GET", `/rest/v1/${path}`);

async function person() {
  const n = randomBytes(5).toString("hex"), email = `test-${n}@example.com`, password = randomBytes(24).toString("hex");
  const user = await ok("POST", "/auth/v1/admin/users", { email, password, email_confirm: true });
  users.push(user.id);
  await ok("POST", "/rest/v1/profiles", { id: user.id, github_id: parseInt(n, 16) + 1, username: `test-${n}` });
  return { id: user.id, email, password };
}
const period = (over = {}) => ({ key: "week:2026-W53", from: "2026-12-28", to: "2026-12-29", focus_seconds: 7200,
  prompts: 60, peak_workspaces: 6, agents_at_once: 3, ...over });
const payload = (...periods) => ({ schema_version: 1, deck: {}, periods: periods.length ? periods : [period()] });
async function share(data = payload()) {
  const s = { id: id(), edit: token(), claim: token() };
  shares.push(s.id);
  assert.equal(await save(s, data), "unclaimed");
  return s;
}
const save = (s, data = payload(), edit = s.edit) =>
  rpc("save_share", { p_id: s.id, p_edit_hash: edit, p_payload: data, p_claim_hash: s.claim });
const claim = (s, who, listed = false) => rpc("claim_share", { p_claim_hash: s.claim, p_profile_id: who.id, p_public: listed });
async function board(owner) {
  const b = { id: id(), invite: token() };
  assert.equal(await rpc("create_board", { p_id: b.id, p_owner_id: owner.id, p_invite_hash: b.invite }), true);
  return b;
}
const join = async (b, who) => (await rpc("join_board", { p_invite_hash: b.invite, p_profile_id: who.id })).status;
const remove = (b, actor, member) => rpc("remove_member", { p_board_id: b.id, p_actor_id: actor.id, p_member_id: member.id });
const members = async (b) => (await rows(`friend_board_members?board_id=eq.${b.id}&select=profile_id`)).map((m) => m.profile_id);
const refused = (method, path, body) => call(method, path, { body }).then((r) => assert.equal(r.status, 400, JSON.stringify(r.data)));

let ann, bob, jwt;
before(async () => {
  // Waits for both, so that `after` knows every user that was made.
  const made = await Promise.allSettled([person(), person()]);
  for (const { reason } of made) if (reason) throw reason;
  [ann, bob] = made.map(({ value }) => value);
  const reply = await call("POST", "/auth/v1/token?grant_type=password", { key: PUBLISHABLE, body: { email: ann.email, password: ann.password } });
  assert.equal(reply.status, 200, "the test user can't sign in");
  jwt = reply.data.access_token;
});
after(async () => {
  // Deleting a user removes all they own, which one of the tests proves. Every step runs, even if one fails.
  const places = [...users.map((u) => `/auth/v1/admin/users/${u}`), ...shares.map((s) => `/rest/v1/shares?id=eq.${s}`), ...keys.map((k) => `/rest/v1/rate_limits?key=eq.${k}`)], done = [];
  while (places.length) done.push(...await Promise.allSettled(places.splice(0, 25).map((place) => ok("DELETE", place))));
  const failed = done.filter((d) => d.status === "rejected" && !/ 404 /.test(d.reason.message));
  assert.deepEqual(failed.map((f) => f.reason.message), [], "cleanup failed");
});

test("the publishable key opens no table and no function, signed out or signed in", async (t) => {
  const s = await share(), b = await board(bob), key = `test:${token()}`;
  // What the attack would add if it got in, so that cleanup covers it.
  const newShare = id(), newKey = `test:${token()}`;
  keys.push(key, newKey);
  shares.push(newShare);
  await claim(s, bob);
  await rpc("hit_rate_limit", { p_key: key, p_window_seconds: 3600, p_limit: 5 });
  // For each table: a row that exists, a harmless change to it, and a new row that would be valid.
  const tables = {
    profiles: [`id=eq.${bob.id}`, { public: true }, { id: ann.id, github_id: 1, username: "x" }],
    shares: [`id=eq.${s.id}`, { payload: payload() }, { id: newShare, edit_hash: token(), payload: payload() }],
    leaderboard_entries: [`profile_id=eq.${bob.id}`, { prompts: 1 },
      { profile_id: ann.id, period: "year:2026", share_id: s.id, from_day: "2026-12-28", to_day: "2026-12-28" }],
    friend_boards: [`id=eq.${b.id}`, { invite_hash: token() }, { id: id(), owner_id: ann.id }],
    friend_board_members: [`board_id=eq.${b.id}`, { joined_at: "2026-01-01" }, { board_id: b.id, profile_id: ann.id }],
    rate_limits: [`key=eq.${key}`, { count: 0 }, { key: newKey, window_start: "2026-01-01" }],
  };
  const functions = {
    write_entries: { p_share_id: s.id, p_profile_id: bob.id, p_payload: payload() },
    save_share: { p_id: s.id, p_edit_hash: s.edit, p_payload: payload(), p_claim_hash: s.claim },
    claim_share: { p_claim_hash: s.claim, p_profile_id: ann.id, p_public: true },
    create_board: { p_id: id(), p_owner_id: ann.id, p_invite_hash: token() },
    join_board: { p_invite_hash: b.invite, p_profile_id: ann.id },
    remove_member: { p_board_id: b.id, p_actor_id: bob.id, p_member_id: bob.id },
    hit_rate_limit: { p_key: key, p_window_seconds: 3600, p_limit: 5 },
    save_profile: { p_id: ann.id, p_github_id: 1, p_username: "x" },
    preview_claim: { p_claim_hash: s.claim, p_profile_id: ann.id },
    top_entries: { p_period: "week:2026-W53", p_metric: "focus" },
    board_name: { p_board_id: b.id },
    my_boards: { p_profile_id: bob.id },
    preview_invite: { p_invite_hash: b.invite, p_profile_id: bob.id },
    friend_board: { p_board_id: b.id, p_profile_id: bob.id, p_period: "week:2026-W53", p_metric: "focus" },
  };
  for (const [table, [row]] of Object.entries(tables))
    assert.equal((await rows(`${table}?${row}`)).length > 0, true, `${table} has a row to attack`);
  for (const [who, as] of [["signed out", {}], ["signed in", { jwt }]]) {
    const denied = async (what, method, path, body) => {
      const { status, data } = await call(method, path, { key: PUBLISHABLE, ...as, body });
      // 42501 is Postgres saying "permission denied". An empty list would mean only one of the two layers held.
      assert([401, 403].includes(status) && data.code === "42501", `${who}, ${what}: ${status} ${JSON.stringify(data)}`);
      // An open function would still be stopped by the tables it reads, with the same code.
      if (what === "call") assert.match(data.message, /permission denied for function/, `${who}, ${path}`);
    };
    for (const [table, [row, change, extra]] of Object.entries(tables))
      await t.test(`${who}: ${table}`, () => Promise.all([
        denied("read", "GET", `/rest/v1/${table}?${row}`),
        denied("insert", "POST", `/rest/v1/${table}`, extra),
        denied("update", "PATCH", `/rest/v1/${table}?${row}`, change),
        denied("delete", "DELETE", `/rest/v1/${table}?${row}`),
      ]));
    for (const [name, body] of Object.entries(functions))
      await t.test(`${who}: ${name}()`, () => denied("call", "POST", `/rest/v1/rpc/${name}`, body));
  }
});

test("signing in creates a profile once, then only refreshes its username", async () => {
  const cat = await person(), [made] = await rows(`profiles?id=eq.${cat.id}`);
  const save = (over) => ({ p_id: cat.id, p_github_id: made.github_id, p_username: "renamed", ...over });
  await ok("DELETE", `/rest/v1/profiles?id=eq.${cat.id}`);
  assert.equal(await rpc("save_profile", save({ p_username: made.username })), true);
  const [fresh] = await rows(`profiles?id=eq.${cat.id}`);
  assert.deepEqual([fresh.github_id, fresh.username, fresh.public, fresh.hidden], [made.github_id, made.username, false, false]);

  await ok("PATCH", `/rest/v1/profiles?id=eq.${cat.id}`, { public: true, hidden: true });
  assert.equal(await rpc("save_profile", save()), true);
  assert.deepEqual(await rows(`profiles?id=eq.${cat.id}`), [{ ...fresh, username: "renamed", public: true, hidden: true }]);
  assert.equal(await rpc("save_profile", save({ p_github_id: made.github_id + 1, p_username: "someone-else" })), false);
  assert.equal((await rows(`profiles?id=eq.${cat.id}`))[0].username, "renamed", "a name was put on another GitHub account's id");
  await refused("POST", "/rest/v1/rpc/save_profile", save({ p_username: "<b>" }));
  assert.equal((await call("POST", "/rest/v1/rpc/save_profile", { body: save({ p_id: ann.id }) })).status < 300, true);
  assert.notEqual((await rows(`profiles?id=eq.${ann.id}`))[0].username, "renamed", "one account took another's GitHub id");

  // Without a profile yet: a GitHub id somebody else has is refused, not an error.
  await ok("DELETE", `/rest/v1/profiles?id=eq.${cat.id}`);
  const [{ github_id: taken }] = await rows(`profiles?id=eq.${ann.id}`);
  assert.equal(await rpc("save_profile", save({ p_github_id: taken })), false);
  assert.deepEqual(await rows(`profiles?id=eq.${cat.id}`), []);
});

test("several first sign-ins at once by one person all work", async () => {
  const cat = await person(), [{ github_id, username }] = await rows(`profiles?id=eq.${cat.id}`);
  for (let round = 0; round < 10; round++) {
    await ok("DELETE", `/rest/v1/profiles?id=eq.${cat.id}`);
    const saves = Array.from({ length: 8 }, () => rpc("save_profile", { p_id: cat.id, p_github_id: github_id, p_username: username }));
    assert.deepEqual(await Promise.all(saves), Array(8).fill(true));
  }
});

test("looking at a claim shows its numbers and changes nothing", async () => {
  const s = await share(), cat = await person(), look = (hash = s.claim) => rpc("preview_claim", { p_claim_hash: hash, p_profile_id: cat.id });
  const before = await rows(`shares?id=eq.${s.id}`);
  assert.deepEqual([await look(), await look()], Array(2).fill({ periods: [period()], replaces: false }));
  assert.deepEqual(await rows(`shares?id=eq.${s.id}`), before);
  assert.equal(await look(token()), null);
  await claim(await share(), cat);
  assert.equal((await look()).replaces, true);
  await ok("PATCH", `/rest/v1/shares?id=eq.${s.id}`, { claim_expires_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(await look(), null);
});

// In 2099, where nobody else has entries.
test("a public board lists only people who chose it and aren't hidden, best first, and at most 100", async () => {
  const COLUMNS = { focus: "focus_seconds", prompts: "prompts", workspaces: "peak_workspaces", agents: "agents_at_once" };
  const s = await share(), top = (metric, p_period = "year:2099") => rpc("top_entries", { p_period, p_metric: metric });
  const enter = (who, values, over) => ok("POST", "/rest/v1/leaderboard_entries", { profile_id: who.id, period: "year:2099", share_id: s.id,
    from_day: "2099-02-01", to_day: "2099-02-03", ...values, ...over });
  const all = (value) => Object.fromEntries(Object.values(COLUMNS).map((column) => [column, value]));
  const [first, tieB, tieA, last, unlisted, hidden, hiddenEntry, zero, none, other] = await Promise.all(Array.from({ length: 10 }, person));
  const change = (who, body) => ok("PATCH", `/rest/v1/profiles?id=eq.${who.id}`, body);
  const n = randomBytes(5).toString("hex");
  await Promise.all([change(first, { public: true }), change(tieB, { public: true, username: `B-${n}` }), change(tieA, { public: true, username: `a-${n}` }),
    change(last, { public: true }), change(hidden, { public: true, hidden: true }), change(hiddenEntry, { public: true }), change(zero, { public: true }),
    change(none, { public: true }), change(other, { public: true })]);
  // Each metric has its own number, so that no column can stand in for another.
  const values = (value) => ({ focus_seconds: value, prompts: value + 1, peak_workspaces: value + 2, agents_at_once: value + 3 });
  await Promise.all([enter(first, values(500)), enter(tieB, values(400)), enter(tieA, values(400)), enter(last, values(300)), enter(unlisted, all(900)), enter(hidden, all(900)),
    enter(hiddenEntry, all(900), { hidden: true }), enter(zero, all(0)), enter(none, all(null)),
    enter(other, all(900), { period: "week:2099-W06", from_day: "2099-02-02", to_day: "2099-02-02" })]);

  for (const [i, metric] of Object.keys(COLUMNS).entries()) {
    const board = await top(metric);
    assert.deepEqual(board.map((row) => [row.rank, row.value]), [[1, 500 + i], [2, 400 + i], [2, 400 + i], [4, 300 + i]], metric);
    assert.deepEqual(board.slice(1, 3).map((row) => row.username), [`a-${n}`, `B-${n}`], metric);
    // No ids of ours: the page is made from this.
    assert.deepEqual(Object.keys(board[0]).sort(), ["from_day", "github_id", "rank", "to_day", "updated_at", "username", "value"]);
    assert.deepEqual([board[0].from_day, board[0].to_day], ["2099-02-01", "2099-02-03"]);
  }
  assert.deepEqual([await top("hidden"), await top("focus", "year:2098")], [[], []]);

  for (let i = 0; i < 10; i++) await Promise.all(Array.from({ length: 10 }, async (_, j) => {
    const one = await person();
    await change(one, { public: true });
    await enter(one, { prompts: 1000 + i * 10 + j });
  }));
  const full = await top("prompts");
  assert.deepEqual([full.length, full[0].value, full[99].value], [100, 1099, 1000]);
});

test("a claim token works once", async () => {
  const s = await share(), [cat, dan] = await Promise.all([person(), person()]);
  assert.equal(await claim(s, cat), s.id);
  assert.equal(await claim(s, dan), null);
  assert.equal((await rows(`shares?id=eq.${s.id}`))[0].profile_id, cat.id);
});

test("claims sent at the same moment have one winner", async () => {
  const s = await share(), people = await Promise.all(Array.from({ length: 6 }, person));
  const won = (await Promise.all(people.map((p) => claim(s, p)))).filter(Boolean);
  assert.deepEqual(won, [s.id]);
  assert.equal((await rows(`leaderboard_entries?share_id=eq.${s.id}`)).length, 1);
});

test("an expired or replaced claim token is refused", async () => {
  const s = await share(), cat = await person();
  await ok("PATCH", `/rest/v1/shares?id=eq.${s.id}`, { claim_expires_at: new Date(Date.now() - 1000).toISOString() });
  assert.equal(await claim(s, cat), null);
  const old = { ...s };
  s.claim = token();
  await save(s);
  assert.equal(await claim(old, cat), null);
  assert.equal(await claim(s, cat), s.id);
});

test("a link can't be changed with the wrong edit token", async () => {
  const s = await share();
  assert.equal(await save(s, payload(period({ prompts: 1 })), token()), "forbidden");
  const [row] = await rows(`shares?id=eq.${s.id}`);
  assert.equal(row.payload.periods[0].prompts, 60);
  assert.equal(row.claim_hash, s.claim);
});

test("claiming a second link replaces the first on the boards, and only there", async () => {
  const cat = await person(), one = await share(payload(period({ prompts: 1 }))), two = await share(payload(period({ prompts: 2 })));
  await claim(one, cat, true);
  await claim(two, cat, true);
  const entries = await rows(`leaderboard_entries?profile_id=eq.${cat.id}`);
  assert.deepEqual(entries.map((e) => [e.share_id, e.prompts]), [[two.id, 2]]);
  assert.equal((await rows(`shares?id=eq.${one.id}`))[0].profile_id, null);
  one.claim = token();
  assert.equal(await save(one, payload(period({ prompts: 9 }))), "unclaimed");
  assert.equal((await rows(`leaderboard_entries?profile_id=eq.${cat.id}`))[0].prompts, 2);
});

test("a hidden entry stays hidden after an update", async () => {
  const s = await share(), cat = await person();
  await claim(s, cat, true);
  await ok("PATCH", `/rest/v1/leaderboard_entries?profile_id=eq.${cat.id}`, { hidden: true });
  await ok("PATCH", `/rest/v1/profiles?id=eq.${cat.id}`, { hidden: true });
  assert.equal(await save(s, payload(period({ prompts: 99 }))), "claimed");
  const [entry] = await rows(`leaderboard_entries?profile_id=eq.${cat.id}`);
  assert.deepEqual([entry.prompts, entry.hidden], [99, true]);
  assert.equal((await rows(`profiles?id=eq.${cat.id}`))[0].hidden, true);
});

test("many people racing for the last place on a board: one gets it", async () => {
  const b = await board(bob);
  const crowd = [];
  for (let i = 0; i < 6; i++) crowd.push(...await Promise.all(Array.from({ length: 10 }, person)));
  await ok("POST", "/rest/v1/friend_board_members", crowd.slice(0, 48).map((p) => ({ board_id: b.id, profile_id: p.id })));
  const results = await Promise.all(crowd.slice(48).map((p) => join(b, p)));
  assert.deepEqual(results.sort(), [...Array(11).fill("full"), "joined"]);
  assert.equal((await members(b)).length, 50);
});

test("a removed member can't use the old invite, and nobody else can either", async () => {
  const b = await board(bob), cat = await person();
  assert.equal(await join(b, cat), "joined");
  assert.equal(await remove(b, bob, cat), true);
  assert.equal(await join(b, cat), "not_found");
  assert.equal(await join(b, ann), "not_found");
  assert.deepEqual(await members(b), [bob.id]);
});

test("one user can't act on another's board", async () => {
  const b = await board(bob), [cat, dan] = await Promise.all([person(), person()]);
  await join(b, cat);
  await join(b, dan);
  assert.equal(await remove(b, cat, dan), false, "a member removes another");
  assert.equal(await remove(b, ann, cat), false, "an outsider removes a member");
  assert.equal(await remove(b, cat, bob), false, "a member removes the owner");
  assert.equal(await remove(b, bob, bob), false, "the owner leaves");
  assert.equal((await members(b)).length, 3);
  assert.equal(await remove(b, cat, cat), true, "a member leaves");
  assert.equal(await join(b, ann), "joined", "leaving keeps the invite working");
});

const see = (b, who, metric = "focus", p_period = "week:2026-W53") => rpc("friend_board", { p_board_id: b.id, p_profile_id: who.id, p_period, p_metric: metric });

test("a friend board opens only for its members, and gives other people's ids only to the owner", async () => {
  const [owner, cat] = await Promise.all([person(), person()]), b = await board(owner);
  assert.equal(await see(b, cat), null, "an outsider");
  assert.equal(await see({ id: id() }, cat), null, "no such board");
  await join(b, cat);
  const theirs = await see(b, owner), seen = await see(b, cat);
  assert.deepEqual([theirs.mine, theirs.rows.map((row) => row.id).sort()], [true, [cat.id, null].sort()]);
  assert.deepEqual([seen.mine, seen.rows.map((row) => row.id)], [false, [null, null]]);
  assert(!JSON.stringify(seen).includes(owner.id));
  await remove(b, owner, cat);
  assert.equal(await see(b, cat), null, "after being removed");
});

test("a friend board ranks everyone on it, and gives no number for anyone hidden", async () => {
  const [top, tieA, tieB, zero, none, hidden, hiddenEntry] = await Promise.all(Array.from({ length: 7 }, person)), b = await board(top);
  for (const who of [tieA, tieB, zero, none, hidden, hiddenEntry]) await join(b, who);
  // Each metric has its own number, so that no column can stand in for another.
  const enter = async (who, value) => claim(await share(payload(period({ focus_seconds: value, prompts: value && value + 1, peak_workspaces: value && value + 2, agents_at_once: value && value + 3 }))), who);
  await Promise.all([enter(top, 500), enter(tieA, 400), enter(tieB, 400), enter(zero, 0), enter(hidden, 900), enter(hiddenEntry, 900)]);
  await ok("PATCH", `/rest/v1/profiles?id=eq.${hidden.id}`, { hidden: true });
  await ok("PATCH", `/rest/v1/leaderboard_entries?profile_id=eq.${hiddenEntry.id}`, { hidden: true });
  for (const [i, metric] of ["focus", "prompts", "workspaces", "agents"].entries()) {
    const { rows } = await see(b, top, metric);
    assert.deepEqual(rows.map((row) => [row.rank, row.value]), [[1, 500 + i], [2, 400 + i], [2, 400 + i], ...Array(4).fill([null, null])], metric);
    for (const row of rows.filter(({ id }) => [hidden.id, hiddenEntry.id].includes(id))) assert.deepEqual([row.from_day, row.to_day, row.updated_at], [null, null, null]);
  }
  for (const nothing of [await see(b, top, "hidden"), await see(b, top, "focus", "week:2026-W52")]) assert.deepEqual(nothing.rows.map((row) => row.value), Array(7).fill(null));
});

test("looking at an invite says whose board it is and changes nothing, and boards are numbered once there are several", async () => {
  const [owner, cat] = await Promise.all([person(), person()]), b = await board(owner), [{ username }] = await rows(`profiles?id=eq.${owner.id}`);
  const look = (hash = b.invite) => rpc("preview_invite", { p_invite_hash: hash, p_profile_id: cat.id }), mine = (who) => rpc("my_boards", { p_profile_id: who.id });
  assert.deepEqual([await look(), await look(token()), await members(b)], [{ name: `@${username}’s board`, members: 1, id: null }, null, [owner.id]]);
  assert.deepEqual(await mine(cat), []);
  await join(b, cat);
  const second = await board(owner);
  assert.deepEqual(await look(), { name: `@${username}’s board 1`, members: 2, id: b.id });
  assert.deepEqual(await mine(owner), [{ id: b.id, name: `@${username}’s board 1`, mine: true, members: 2 }, { id: second.id, name: `@${username}’s board 2`, mine: true, members: 1 }]);
  assert.deepEqual(await mine(cat), [{ id: b.id, name: `@${username}’s board 1`, mine: false, members: 2 }]);
});

test("nobody owns more than 10 boards, even when asking all at once", async () => {
  const cat = await person();
  const made = await Promise.all(Array.from({ length: 12 }, () =>
    rpc("create_board", { p_id: id(), p_owner_id: cat.id, p_invite_hash: token() })));
  assert.equal(made.filter(Boolean).length, 10);
});

test("impossible or malformed values are refused by the database itself", async () => {
  const s = await share(), cat = await person();
  await claim(s, cat);
  const bad = (over) => refused("POST", "/rest/v1/rpc/save_share",
    { p_id: s.id, p_edit_hash: s.edit, p_payload: payload(period(over)), p_claim_hash: s.claim });
  await Promise.all([
    bad({ focus_seconds: 2 * 90000 + 1 }), bad({ focus_seconds: -1 }), bad({ prompts: 10001 }), bad({ peak_workspaces: 1001 }),
    bad({ agents_at_once: 1001 }), bad({ key: "week:2026-W54" }), bad({ key: "month:2026-12" }), bad({ from: "2026-12-30" }),
    bad({ from: "2026-12-27" }), bad({ key: "year:2026", to: "2027-01-01" }),
    refused("POST", "/rest/v1/shares", { id: id(), edit_hash: token(), payload: { ...payload(), junk: "x".repeat(40000) } }),
    refused("POST", "/rest/v1/shares", { id: id(), edit_hash: token(), payload: payload(...Array(5).fill(period())) }),
    refused("POST", "/rest/v1/shares", { id: id(), edit_hash: token(), payload: {} }),
    refused("POST", "/rest/v1/shares", { id: "short", edit_hash: token(), payload: payload() }),
    refused("POST", "/rest/v1/shares", { id: id(), edit_hash: "a-raw-token", payload: payload() }),
    refused("POST", "/rest/v1/rate_limits", { key: "write:203.0.113.9", window_start: "2026-01-01" }),
  ]);
  assert.equal((await rows(`leaderboard_entries?profile_id=eq.${cat.id}`))[0].prompts, 60, "a refused update changes nothing");
});

test("ISO week 53 holds the first days of January, and the year does not", async () => {
  const s = await share(payload(period({ to: "2027-01-03" }), period({ key: "week:2026-W52", from: "2026-12-21", to: "2026-12-27" }), period({ key: "year:2026", to: "2026-12-31" }),
    period({ key: "year:2027", from: "2027-01-01", to: "2027-01-03" })));
  const cat = await person();
  assert.equal(await claim(s, cat), s.id);
  assert.equal((await rows(`leaderboard_entries?profile_id=eq.${cat.id}`)).length, 4);
});

test("the rate limit counts exactly, even all at once", async () => {
  const key = `test:${token()}`;
  keys.push(key);
  const hits = await Promise.all(Array.from({ length: 12 }, () => rpc("hit_rate_limit", { p_key: key, p_window_seconds: 86400, p_limit: 5 })));
  assert.equal(hits.filter(Boolean).length, 5);
});

test("deleting a link removes its entries but keeps the profile and boards", async () => {
  const s = await share(), cat = await person(), b = await board(cat);
  await claim(s, cat);
  await ok("DELETE", `/rest/v1/shares?id=eq.${s.id}`);
  assert.deepEqual(await rows(`leaderboard_entries?profile_id=eq.${cat.id}`), []);
  assert.equal((await rows(`profiles?id=eq.${cat.id}`)).length, 1);
  assert.deepEqual(await members(b), [cat.id]);
});

test("deleting an account removes everything it owned, and nothing of anyone else's", async () => {
  const s = await share(), cat = await person(), own = await board(cat), other = await board(bob);
  await claim(s, cat);
  await join(own, ann);
  await join(other, cat);
  await ok("DELETE", `/auth/v1/admin/users/${cat.id}`);
  for (const path of [`profiles?id=eq.${cat.id}`, `shares?id=eq.${s.id}`, `leaderboard_entries?profile_id=eq.${cat.id}`,
    `friend_boards?id=eq.${own.id}`, `friend_board_members?board_id=eq.${own.id}`])
    assert.deepEqual(await rows(path), [], path);
  assert.deepEqual(await members(other), [bob.id]);
  assert.equal((await rows(`profiles?id=eq.${ann.id}`)).length, 1);
});
