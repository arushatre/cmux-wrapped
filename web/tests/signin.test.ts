// The built app: signing in with GitHub, claiming a link, and the pages around them.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { before, test } from "node:test";
import { db } from "../lib/db.ts";
import { hashToken, shareId } from "../lib/http.ts";
import { address, freePort, newToken, sameHour, type Site, start, upload, web } from "./support/site.ts";

let site: Site, down: Site, closed: Site;
before(async () => {
  [site, down, closed] = await Promise.all([start(), start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ BOARDS_ENABLED: "0" })]);
});

/** Everything that must never be in a log. The last test looks for it. */
const secrets: string[] = [];
const invented = () => ({ id: randomBytes(5).readUInt32BE() + 1, name: `test-${randomBytes(5).toString("hex")}` });
type Init = { body?: unknown; headers?: Record<string, string>; on?: Site };

/** A browser: it keeps cookies, says where it is, and has its own address. */
function browser() {
  const jar = new Map<string, string>(), ip = address();
  const send = async (method: string, place: string, { body, headers = {}, on = site }: Init = {}) => {
    const reply = await fetch(on.url + place, { method, redirect: "manual", body: body === undefined ? undefined : JSON.stringify(body), headers: {
      "x-forwarded-for": ip, cookie: [...jar].map(([name, value]) => `${name}=${value}`).join("; "), ...(method !== "GET" && { origin: on.url }), ...headers } });
    const set = reply.headers.getSetCookie();
    for (const line of set) {
      const [, name, value, age] = /^([^=]+)=([^;]*);.*Max-Age=(\d+)/.exec(line)!;
      if (age === "0") jar.delete(name); else { jar.set(name, value); secrets.push(value); }
    }
    const text = await reply.text(), type = reply.headers.get("content-type") ?? "";
    return { status: reply.status, text, data: type.includes("json") ? JSON.parse(text) : null, headers: reply.headers, set, to: reply.headers.get("location") };
  };
  const post = (place: string, body?: unknown, rest: Init = {}) => send("POST", place, { body, ...rest });
  /** Presses "Sign in with GitHub", and says yes there as `who`. Returns where that leads on our site. */
  const approve = async (who: { id: number; name: string }, { next = "/account", extra = "", on = site } = {}) => {
    const { data } = await post("/auth/github", { next }, { on });
    const back = new URL((await fetch(`${data.url}&as=${who.id}:${who.name}${extra}`, { redirect: "manual" })).headers.get("location")!);
    secrets.push(back.searchParams.get("code")!, who.name);
    return back.pathname + back.search;
  };
  const signIn = async (who = invented(), options = {}) => {
    const reply = await send("GET", await approve(who, options), options);
    assert(jar.has("__Host-session"), "not signed in");
    return { ...who, to: reply.to };
  };
  return { jar, send, post, approve, signIn, get: (place: string, rest: Init = {}) => send("GET", place, rest) };
}
/** Uploads a link as the command-line tool does. Returns its id and claim token. */
async function share(prompts = 5, { edit = newToken(), on = site } = {}) {
  const reply = await fetch(`${on.url}/api/shares/${shareId(edit)}`, { method: "PUT", body: JSON.stringify(upload(prompts)),
    headers: { "x-forwarded-for": address(), authorization: `Bearer ${edit}` } });
  const data = await reply.json(), token: string = data.claim_url?.split("#")[1];
  if (token) secrets.push(token);
  return { id: shareId(edit), edit, token, data };
}
const profile = async (who: { id: number }) => (await db("GET", `profiles?github_id=eq.${who.id}&select=*`))[0];
const entries = async (who: { id: number }) => db("GET", `leaderboard_entries?profile_id=eq.${(await profile(who)).id}&select=*`);
const link = async (id: string) => (await db("GET", `shares?id=eq.${id}&select=*`))[0];
const refused = (reply: { status: number; data: any }, status: number, what = "") => {
  assert.equal(reply.status, status, `${what} ${JSON.stringify(reply.data)}`);
  assert.deepEqual([Object.keys(reply.data), typeof reply.data.error], [["error"], "string"], what);
};

test("the whole path: share, sign in, look, claim, and be on the boards", async () => {
  const { id, token } = await share(7), me = browser();
  assert.match((await me.get("/claim")).text, /Sign in with GitHub/);
  const who = await me.signIn(undefined, { next: "/claim" });
  assert.equal(who.to, "/claim");
  assert((await me.get("/claim")).text.includes(`These numbers will be attached to <span class="name">@${who.name}</span></h1>`));

  const look = await me.post("/api/claim/preview", { token });
  assert.deepEqual([look.status, look.data], [200, { username: who.name, periods: upload(7).periods, replaces: false }]);
  const done = await me.post("/api/claim", { token, public: true });
  assert.deepEqual([done.status, done.data], [200, { url: `https://wrapped.example/s/${id}` }]);

  const [entry, ...more] = await entries(who), person = await profile(who);
  assert.deepEqual([entry.share_id, entry.prompts, more], [id, 7, []]);
  assert.deepEqual([person.username, person.public], [who.name, true]);
  const page = (await me.get("/account")).text;
  assert(page.includes(`<h1 class="name">@${who.name}</h1>`) && page.includes(`https://avatars.githubusercontent.com/u/${who.id}?s=80&amp;v=4`));
});

test("the cookies have exactly the flags that keep them safe", async () => {
  const me = browser(), start = await me.post("/auth/github", { next: "/join" });
  assert.equal(start.set.length, 1);
  assert.match(start.set[0], /^__Host-signin=[\w-]{43}\/join; Path=\/; Max-Age=600; Secure; HttpOnly; SameSite=Lax$/);
  const back = await me.get(await me.approve(invented()));
  assert.equal(back.status, 303);
  assert.equal(back.set.length, 2);
  assert.equal(back.set[0], "__Host-signin=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax");
  assert.match(back.set[1], /^__Host-session=[\w.-]+; Path=\/; Max-Age=3600; Secure; HttpOnly; SameSite=Lax$/);
  const out = await me.post("/auth/signout");
  assert.deepEqual([out.status, out.set], [204, ["__Host-session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax"]]);
  for (const reply of [start, back, out]) assert.equal(reply.headers.get("cache-control"), "no-store");
});

test("a callback that isn't the end of this browser's own sign-in gives no session", async () => {
  const failed = async (what: string, who: ReturnType<typeof browser>, place: string, on = site, to = "/account?signin=failed") => {
    const reply = await who.get(place, { on });
    assert.deepEqual([reply.status, reply.to, reply.set], [303, to, ["__Host-signin=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax"]], what);
    assert.equal(who.jar.has("__Host-session"), false, what);
  };
  const stranger = browser(), other = browser();
  const place = await stranger.approve(invented());
  await failed("no verifier", browser(), place);
  await other.post("/auth/github", { next: "/account" });
  await failed("another browser's verifier", other, place);

  // The same code again, with the right verifier: only its being used is wrong.
  const verifier = stranger.jar.get("__Host-signin")!;
  assert.equal((await stranger.get(place)).to, "/account");
  stranger.jar.clear();
  stranger.jar.set("__Host-signin", verifier);
  await failed("a used code", stranger, place);

  for (const query of ["?code=made-up", "?error=access_denied&error_description=The+user+denied+it", "", "?code="]) {
    const me = browser();
    await me.post("/auth/github", { next: "/claim" });
    await failed(query, me, `/auth/callback${query}`);
  }
  const me = browser();
  await me.post("/auth/github", { next: "/claim" }, { on: down });
  await failed("Supabase is down", me, "/auth/callback?code=anything", down, "/account?signin=later");

  assert.match((await me.get("/account?signin=failed")).text, /You weren’t signed in/);
  assert.match((await me.get("/account?signin=later")).text, /can’t be reached right now/);
  assert.doesNotMatch((await me.get("/account?signin=toString")).text, /class="bar" role/);
});

test("sign-in leads only to our own pages, and nothing in the request changes where it returns to", async () => {
  const me = browser();
  for (const next of ["https://evil.example", "//evil.example", "/", "/claim/../x", "/account?x=1", "/s/abcdefghijkl", "", 1, null, ["/claim"]]) {
    const reply = await me.post("/auth/github", { next });
    refused(reply, 400, String(next));
    assert.deepEqual(reply.set, []);
  }
  // A cookie changed by hand is no way around that either.
  const place = await me.approve(invented());
  me.jar.set("__Host-signin", me.jar.get("__Host-signin")!.replace("/account", "//evil.example"));
  assert.equal((await me.get(place)).to, "/account?signin=failed");

  // fetch won't send a false Host.
  const sent = await new Promise<any>((done, fail) => http.request(`${site.url}/auth/github`, { method: "POST", headers: { host: "evil.example",
    origin: "https://evil.example", "x-forwarded-host": "evil.example", "x-forwarded-proto": "http", forwarded: "host=evil.example" } },
  async (reply) => done(JSON.parse(Buffer.concat(await reply.toArray()).toString()))).on("error", fail).end('{"next":"/claim"}'));
  const url = new URL(sent.url);
  assert.equal(url.origin + url.pathname, `${process.env.SUPABASE_URL}/auth/v1/authorize`);
  assert.equal(url.searchParams.get("redirect_to"), "https://wrapped.example/auth/callback");
  assert.deepEqual([url.searchParams.get("provider"), url.searchParams.get("code_challenge_method")], ["github", "s256"]);
});

// The stand-in's user_metadata always says "somebody-else", number 1.
test("the name and number come from the GitHub identity, and without one there is no account", async () => {
  const me = browser(), who = await me.signIn(), person = await profile(who);
  assert.deepEqual([person.username, person.github_id, person.public], [who.name, who.id, false]);
  assert.equal(await profile({ id: 1 }), undefined);

  const renamed = { id: who.id, name: `${who.name}-new` };
  await browser().signIn(renamed);
  assert.deepEqual(await profile(who), { ...person, username: renamed.name });

  const nobody = browser(), stranger = invented();
  const reply = await nobody.get(await nobody.approve(stranger, { extra: "&identity=none" }));
  assert.deepEqual([reply.to, nobody.jar.size], ["/account?signin=failed", 0]);
  assert.equal(await profile(stranger), undefined);
});

test("a session shows only its own person, and a deleted user's session is over", async () => {
  const [ann, bob, thief] = [browser(), browser(), browser()], [a, b] = [await ann.signIn(), await bob.signIn()], { token } = await share();
  thief.jar.set("__Host-session", bob.jar.get("__Host-session")!);
  const page = (await thief.get("/account")).text;
  assert(page.includes(b.name) && !page.includes(a.name));
  assert.equal((await thief.post("/api/claim/preview", { token })).data.username, b.name);

  await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users/${(await profile(b)).id}`, { method: "DELETE", headers: { apikey: process.env.SUPABASE_SECRET_KEY! } });
  for (const who of [bob, thief]) {
    assert.match((await who.get("/account")).text, /Sign in with GitHub/);
    refused(await who.post("/api/claim/preview", { token }), 401);
    refused(await who.post("/api/claim", { token, public: true }), 401);
  }
  for (const value of ["", "made-up", "x\ty", "a b", "é"]) {
    const reply = await fetch(`${site.url}/account`, { headers: { cookie: Buffer.from(`__Host-session=${value}`).toString("latin1") } });
    assert.match(await reply.text(), /Sign in with GitHub/, value);
  }
});

test("signing out ends the session itself, and works with Supabase down", async () => {
  const me = browser(), copy = browser();
  await me.signIn();
  copy.jar.set("__Host-session", me.jar.get("__Host-session")!);
  await me.post("/auth/signout");
  for (const who of [me, copy]) assert.match((await who.get("/account")).text, /Sign in with GitHub/);
  assert.equal((await copy.post("/auth/signout", undefined, { on: down })).status, 204);
  assert.equal(copy.jar.size, 0);
});

test("a claim works once: twice in a row, and at once from two accounts", async () => {
  const [ann, bob] = [browser(), browser()], [a, b] = [await ann.signIn(), await bob.signIn()], one = await share(), two = await share();
  assert.equal((await ann.post("/api/claim", { token: one.token, public: false })).status, 200);
  for (const who of [ann, bob]) {
    refused(await who.post("/api/claim", { token: one.token, public: false }), 410);
    refused(await who.post("/api/claim/preview", { token: one.token }), 410);
  }
  const replies = await Promise.all([ann, bob, ann, bob].map((who) => who.post("/api/claim", { token: two.token, public: false })));
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 410, 410, 410]);
  const winner = replies.findIndex(({ status }) => status === 200) % 2 ? b : a;
  assert.equal((await link(two.id)).profile_id, (await profile(winner)).id);
  assert.deepEqual((await db("GET", `leaderboard_entries?share_id=eq.${two.id}&select=profile_id`)).length, 1);
});

test("expired, replaced and damaged claim tokens are refused, and looking uses nothing up", async () => {
  const me = browser(), who = await me.signIn(), first = await share(), late = await share();
  const second = await share(6, { edit: first.edit });
  await db("PATCH", `shares?id=eq.${late.id}`, { claim_expires_at: new Date(Date.now() - 1000).toISOString() });
  for (const token of [first.token, late.token, "short", newToken(), 1, null]) for (const [place, body] of [["/api/claim/preview", { token }], ["/api/claim", { token, public: true }]] as const) {
    const reply = await me.post(place, body);
    refused(reply, 410, `${place} ${token}`);
    assert.equal(reply.data.error, "This claim link has already been used or has expired. Run cmux-wrapped share again for a new one.");
  }
  const before = await link(second.id);
  for (let i = 0; i < 3; i++) assert.equal((await me.post("/api/claim/preview", { token: second.token })).status, 200);
  assert.deepEqual([await link(second.id), await entries(who)], [before, []]);
  assert.equal((await me.post("/api/claim", { token: second.token, public: false })).status, 200);
});

test("nobody is listed without the tick, and a second link replaces the first only on the boards", async () => {
  const me = browser(), who = await me.signIn(), one = await share(1), two = await share(2);
  assert.doesNotMatch((await me.get("/claim")).text, /<input[^>]*checked/);
  for (const listed of [undefined, "true", 1, null]) refused(await me.post("/api/claim", { token: one.token, public: listed }), 400, String(listed));
  await me.post("/api/claim", { token: one.token, public: false });
  assert.equal((await profile(who)).public, false);

  assert.equal((await me.post("/api/claim/preview", { token: two.token })).data.replaces, true);
  await me.post("/api/claim", { token: two.token, public: true });
  assert.equal((await profile(who)).public, true);
  assert.deepEqual((await entries(who)).map((entry: any) => [entry.share_id, entry.prompts]), [[two.id, 2]]);
  assert.equal((await link(one.id)).profile_id, null);
  assert.equal((await fetch(`${site.url}/s/${one.id}`)).status, 200);
});

test("every write refuses other sites, extra fields and people who aren't signed in", async () => {
  const me = browser(), { token, id } = await share();
  await me.signIn();
  const writes = { "/auth/github": { next: "/claim" }, "/auth/signout": undefined, "/api/claim/preview": { token }, "/api/claim": { token, public: true } };
  for (const [place, body] of Object.entries(writes)) {
    for (const origin of ["https://evil.example", "null", "http://127.0.0.1", ""]) {
      const reply = await me.post(place, body, { headers: { origin } });
      refused(reply, 403, `${place} from ${origin}`);
      assert.deepEqual(reply.set, []);
    }
    const reply = await fetch(site.url + place, { method: "POST", body: JSON.stringify(body), headers: { cookie: `__Host-session=${me.jar.get("__Host-session")}` } });
    assert.equal(reply.status, 403, `${place} with no origin`);
    // Signing out takes no fields, so it reads none.
    if (body) for (const wrong of [{ ...body, extra: 1 }, {}, []]) refused(await me.post(place, wrong), 400, `${place} ${JSON.stringify(wrong)}`);
    if (place.startsWith("/api/")) refused(await browser().post(place, body), 401, place);
  }
  assert.equal((await link(id)).profile_id, null);
  assert.match((await me.get("/account")).text, /data-signout/);
});

test("an address gets 20 claim attempts an hour, looks included", async () => {
  await sameHour();
  const me = browser(), { token } = await share();
  await me.signIn();
  const tries = await Promise.all(Array.from({ length: 20 }, (_, i) => me.post(...(i % 2 ? ["/api/claim/preview", { token: "x" }] : ["/api/claim", { token: "x", public: false }]) as [string, unknown])));
  assert(tries.every(({ status }) => status === 410));
  refused(await me.post("/api/claim/preview", { token }), 429);
  refused(await me.post("/api/claim", { token, public: false }), 429);
  assert.equal((await me.post("/auth/signout")).status, 204, "signing out has no limit");
});

test("every page has the strict policy, nothing inline, and stays out of caches and search engines", async () => {
  const me = browser(), out = browser(), policy = /default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' data: https:\/\/avatars\.githubusercontent\.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'/;
  await me.signIn();
  const pages = await Promise.all([me.get("/claim"), me.get("/account"), out.get("/claim"), out.get("/account"), out.get("/account?signin=failed"),
    me.get("/claim", { on: down }), me.get("/account", { on: down }), me.get("/claim", { on: closed })]);
  assert.deepEqual(pages.map(({ status }) => status), [200, 200, 200, 200, 200, 503, 503, 404]);
  for (const { text, headers } of pages) {
    assert.match(headers.get("content-security-policy")!, new RegExp(`^${policy.source}$`));
    assert.deepEqual([headers.get("content-type"), headers.get("cache-control"), headers.get("x-robots-tag")], ["text/html; charset=utf-8", "no-store", "noindex"]);
    assert(text.includes('<meta name="robots" content="noindex">'));
    assert.doesNotMatch(text, /<style|<script(?! type="module" src="\/[a-z]+\.js"><\/script>)|\sstyle=|\son[a-z]+=/i);
    for (const [, file] of text.matchAll(/(?:src|href)="(\/[a-z]+\.(?:js|css))"/g)) assert.equal((await out.get(file)).status, 200, file);
  }
  for (const font of ["/display.woff2", "/text.woff2"]) assert.equal((await out.get(font)).status, 200, font);
});

test("with Supabase down, a claim says to try later", async () => {
  const me = browser(), { token } = await share();
  await me.signIn();
  for (const [place, body] of [["/api/claim/preview", { token }], ["/api/claim", { token, public: false }]] as const) refused(await me.post(place, body, { on: down }), 503);
});

test("with boards off there are no claims, and signing in and out still works", async () => {
  const me = browser(), { id, data, token } = await share(5, { on: closed }), open = await share();
  assert.deepEqual([data, token], [{ url: `https://wrapped.example/s/${id}` }, undefined]);
  await me.signIn(undefined, { on: closed });
  const page = await me.get("/claim", { on: closed });
  assert.deepEqual([page.status, /Leaderboards aren’t open/.test(page.text)], [404, true]);
  refused(await me.post("/api/claim/preview", { token: open.token }, { on: closed }), 404);
  refused(await me.post("/api/claim", { token: open.token, public: true }, { on: closed }), 404);
  assert.match((await me.get("/account", { on: closed })).text, /data-signout/);
  assert.equal((await me.post("/auth/signout", undefined, { on: closed })).status, 204);
  assert.match((await me.get("/account", { on: closed })).text, /Sign in with GitHub/);
});

// It can't run in the tests without a browser, so this only pins the order. The rest was checked by hand in Chrome.
test("the claim page's script clears the address bar before it loads or sends anything", () => {
  const code = readFileSync(`${web}/public/claim.js`, "utf8"), cleared = code.indexOf("history.replaceState(");
  assert(cleared > 0 && !/^import\s/m.test(code));
  for (const later of ["sessionStorage.", "import(", "post("]) assert(code.indexOf(later) > cleared, later);
  assert.doesNotMatch(code + readFileSync(`${web}/public/site.js`, "utf8"), /innerHTML|insertAdjacentHTML|document\.write/);
});

// Last, so that it covers everything the tests above sent.
test("no token, code, cookie or username is in any server's log", () => {
  assert(secrets.length > 60);
  for (const { log } of [site, down, closed]) for (const value of secrets) {
    assert(!log().includes(value), "a secret was logged");
    assert(!log().includes(hashToken(value)), "a secret's hash was logged");
    assert(!log().includes(createHash("sha256").update(value).digest("base64url")), "a challenge was logged");
  }
  assert.match(site.log(), /request failed \w+ http-40\d/, "nothing was logged, so this proves nothing");
  assert.match(down.log(), /request failed \w+ unreachable/);
});
