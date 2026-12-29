// The request helpers, one protection at a time. Run with: npm test
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mock, test } from "node:test";
import { db, DbError, rpc } from "../lib/db.ts";
import { bearer, checkOrigin, checkOwner, hashToken, json, MAX_BODY, readJson, Refusal, route, shareId, siteUrl } from "../lib/http.ts";
import { addressKey, limit, network } from "../lib/limit.ts";
import { html, page } from "../lib/page.ts";

const token = () => randomBytes(32).toString("base64url");
const request = (init: RequestInit & { duplex?: "half" } = {}) => new Request("https://wrapped.example/api/x", { method: "POST", ...init });
const refusal = (status: number) => (error: unknown) => error instanceof Refusal && error.status === status;
const from = (ip: string) => request({ headers: { "x-forwarded-for": ip } });

test("a body of exactly 16 KB is read, and one byte more is refused", async () => {
  const body = (size: number) => JSON.stringify({ a: "x".repeat(size - 8) });
  assert.equal(body(MAX_BODY).length, MAX_BODY);
  assert.equal(((await readJson(request({ body: body(MAX_BODY) }))).a as string).length, MAX_BODY - 8);
  await assert.rejects(readJson(request({ body: body(MAX_BODY + 1) })), refusal(413));
});

test("an endless body is cut off early, whatever its headers claim", async () => {
  for (const headers of [{}, { "content-length": "10" }] as Record<string, string>[]) {
    let sent = 0, cancelled = false;
    const body = new ReadableStream({
      pull(controller) {
        sent += 1024;
        if (sent > 1024 * 1024) controller.error(new Error("read far too much"));
        else controller.enqueue(new Uint8Array(1024).fill(120));
      },
      cancel() { cancelled = true; },
    });
    await assert.rejects(readJson(request({ body, headers, duplex: "half" })), refusal(413));
    assert(sent <= MAX_BODY + 4096, `read ${sent} bytes`);
    assert(cancelled);
  }
});

test("only a JSON object is accepted", async () => {
  for (const body of ["", "{", "[]", "null", "1", '"text"', new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])])
    await assert.rejects(readJson(request({ body })), refusal(400));
  await assert.rejects(readJson(request()), refusal(400));
});

test("the edit token must be a well-formed bearer token", () => {
  const good = token();
  assert.equal(bearer(request({ headers: { authorization: `Bearer ${good}` } })), good);
  for (const value of ["", good, `Basic ${good}`, "Bearer ", `Bearer ${good}x`, `Bearer ${good.slice(1)}`, `Bearer ${good} ${good}`, `Bearer ${"é".repeat(43)}`])
    assert.throws(() => bearer(request({ headers: { authorization: value } })), refusal(401), value);
  assert.throws(() => bearer(request()), refusal(401));
});

test("a link id comes from its token, and no other token passes", () => {
  // Worked out separately with Python's hashlib and base64, as the command-line tool will.
  assert.equal(shareId("A".repeat(43)), "A_6CPJlJrKU_");
  const mine = token();
  checkOwner(shareId(mine), mine);
  assert.throws(() => checkOwner(shareId(token()), mine), refusal(403));
  for (const id of ["", "short", shareId(mine) + "x", "../../../etc", "éééééééééééé"]) assert.throws(() => checkOwner(id, mine), refusal(404), id);
});

test("tokens are hashed in the form the database accepts", () => {
  assert.equal(hashToken("abc"), createHash("sha256").update("abc").digest("hex"));
  assert.match(hashToken(token()), /^[0-9a-f]{64}$/);
});

test("cookie routes accept only this site as the origin", () => {
  const ask = (origin?: string) => checkOrigin(request({ headers: { host: "wrapped.example", ...(origin === undefined ? {} : { origin }) } }));
  ask("https://wrapped.example");
  for (const origin of [undefined, "", "null", "https://evil.example", "https://wrapped.example.evil.example", "https://wrapped.example:444", "https://a.wrapped.example"])
    assert.throws(() => ask(origin), refusal(403), origin);
});

test("the address key hides the address and changes with the day and the secret", () => {
  const noon = new Date("2026-12-31T12:00:00Z"), key = addressKey(from("203.0.113.9"), noon);
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(addressKey(from("203.0.113.9, 10.0.0.1"), noon), key);
  assert.notEqual(addressKey(from("203.0.113.8"), noon), key);
  assert.notEqual(addressKey(from("203.0.113.9"), new Date("2027-01-01T00:00:00Z")), key);
  // Without a secret in it, anyone could hash all 4 billion addresses and look one up.
  assert.notEqual(key, hashToken("2026-12-31|203.0.113.9"));
  const secret = process.env.IP_HASH_SECRET;
  try {
    process.env.IP_HASH_SECRET = "z".repeat(32);
    assert.notEqual(addressKey(from("203.0.113.9"), noon), key);
    process.env.IP_HASH_SECRET = "too short";
    assert.throws(() => addressKey(from("203.0.113.9"), noon));
  } finally {
    process.env.IP_HASH_SECRET = secret;
  }
});

test("IPv6 addresses count by their first half", () => {
  assert.equal(network("2001:db8:0:7:1:2:3:4"), "2001:db8:0:7");
  assert.equal(network("2001:0DB8:0000:0007::9"), "2001:db8:0:7");
  assert.equal(network("2001:db8::1"), "2001:db8:0:0");
  assert.equal(network("::1"), "0:0:0:0");
  assert.equal(network("::ffff:203.0.113.9"), "203.0.113.9");
  assert.equal(network("203.0.113.9"), "203.0.113.9");
  assert.equal(network("2001:db8:0:7:1:2:3:4", 3), "2001:db8:0");
  for (const ip of ["203.0.113.9", "::ffff:203.0.113.9", ""]) assert.equal(network(ip, 3), network(ip));
});

test("the limit holds per address and per kind, and stores no address", async () => {
  const kind = `t${randomBytes(6).toString("hex").replace(/\d/g, "x")}`, ip = "198.51.100.77";
  for (let i = 0; i < 3; i++) await limit(from(ip), kind, 3);
  await assert.rejects(limit(from(ip), kind, 3), refusal(429));
  await limit(from("198.51.100.78"), kind, 3);
  await limit(from(ip), `${kind}b`, 3);
  const stored = JSON.stringify(await db("GET", "rate_limits?select=key"));
  assert(stored.includes(addressKey(from(ip))) && !stored.includes(ip));
});

test("moving between the blocks of one IPv6 network runs into a limit of ten times as many", async () => {
  const kind = `t${randomBytes(6).toString("hex").replace(/\d/g, "x")}`, block = (i: number, site = "77") => from(`2001:db8:${site}:${i.toString(16)}::1`);
  // One block that is refused uses up nothing of the others'.
  for (let i = 0; i < 2; i++) await limit(block(0), kind, 2);
  for (let i = 0; i < 5; i++) await assert.rejects(limit(block(0), kind, 2), refusal(429));
  for (let i = 1; i <= 18; i++) await limit(block(i), kind, 2);
  await assert.rejects(limit(block(19), kind, 2), refusal(429));
  await limit(block(19, "78"), kind, 2);
  for (let i = 0; i < 25; i++) await limit(from(`198.51.100.${i}`), kind, 2);

  const stored: { key: string }[] = await db("GET", `rate_limits?select=key`), mine = stored.filter(({ key }) => key.startsWith(`${kind}:`));
  assert.equal(mine.length, 20 + 1 + 2 + 25);
  assert(mine.every(({ key }) => /^t[a-z]+:[0-9a-f]{64}$/.test(key)));
});

test("a refusal by the database carries a code, never the values", async () => {
  const hash = hashToken(token()), args = { p_id: "bad id", p_edit_hash: hash, p_payload: { periods: [] }, p_claim_hash: hash };
  await assert.rejects(rpc("save_share", args), (error) => error instanceof DbError && error.code === "23514" && !JSON.stringify([error.message, error.stack, { ...error }]).includes(hash));
});

test("Supabase answering without its database behind it counts as unreachable", async () => {
  const replies: [number, string, number][] = [[503, "PGRST001", 503], [504, "PGRST003", 503], [500, "XX000", 500]], real = process.env.SUPABASE_URL;
  const quiet = mock.method(console, "error", () => {});
  let next = replies[0];
  const server = http.createServer((_, response) => { response.writeHead(next[0]).end(JSON.stringify({ code: next[1] })); });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    process.env.SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    for (next of replies) assert.equal((await route(async () => json(await db("GET", "shares")))(request())).status, next[2], next[1]);
  } finally {
    process.env.SUPABASE_URL = real;
    quiet.mock.restore();
    server.closeAllConnections();
    server.close();
  }
});

test("links go to the site in the settings", () => {
  assert.equal(siteUrl("/s/abc"), "https://wrapped.example/s/abc");
  const site = process.env.SITE_URL;
  try {
    process.env.SITE_URL = "https://wrapped.example/";
    assert.equal(siteUrl("/s/abc"), "https://wrapped.example/s/abc");
    delete process.env.SITE_URL;
    assert.throws(() => siteUrl("/s/abc"));
  } finally {
    process.env.SITE_URL = site;
  }
});

test("every failure has one shape, and neither replies nor logs give anything away", async () => {
  const secret = token();
  const lines: unknown[][] = [];
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) => mock.method(console, level, (...line: unknown[]) => { lines.push(line); }));
  const fail = async (error: unknown) => {
    const reply = await route(async () => { throw error; })(request({ headers: { authorization: `Bearer ${secret}` }, body: secret }));
    const body = await reply.json();
    assert.deepEqual(Object.keys(body), ["error"]);
    assert.equal(reply.headers.get("cache-control"), "no-store");
    assert(!body.error.includes(secret));
    return [reply.status, body.error];
  };
  try {
    assert.deepEqual(await fail(new Refusal(413, "Too big.")), [413, "Too big."]);
    assert.equal(lines.length, 0, "an expected refusal isn't logged");
    assert.equal((await fail(new Error(`bad value ${secret}`)))[0], 500);
    assert.equal((await fail(Object.assign(new Error(), { name: secret })))[0], 500);
    assert.equal((await fail(secret))[0], 500);
    assert.equal((await fail(new DbError("23505")))[0], 500);
    assert.equal((await fail(new DbError("unreachable")))[0], 503);
    assert.equal((await fail(new DbError("http-503")))[0], 503);
  } finally {
    spies.forEach((spy) => spy.mock.restore());
  }
  assert.equal(lines.length, 6);
  assert(!lines.flat().map(String).join(" ").includes(secret), "a log line holds the token");
  assert.equal((await route(async () => json({ ok: true }))(request())).status, 200);
});

test("html escapes every value, in text and attributes, unless html made it", async () => {
  const nasty = `<script>&"'`, safe = "&lt;script&gt;&amp;&quot;&#39;";
  assert.equal(html`<p title="${nasty}">${nasty}</p>`.text, `<p title="${safe}">${safe}</p>`);
  assert.equal(html`<ul>${[nasty, html`<li>${nasty}</li>`, [nasty]]}</ul>`.text, `<ul>${safe}<li>${safe}</li>${safe}</ul>`);
  // Something that only looks like it came from html, as parsed JSON could.
  assert.equal(html`${{ text: "<b>", toString: () => "<i>" }}`.text, "&lt;i&gt;");
  assert.equal(html`${undefined}${null}${false}${0}${""}`.text, "0");
  const text = await page({ title: nasty, description: nasty, body: html`${nasty}` }).text();
  assert(!text.includes(nasty) && text.split(safe).length === 4);
});

test("a page is kept out of search engines and caches unless it is public", async () => {
  const [hidden, open] = [page({ title: "x", body: html`` }), page({ title: "x", body: html``, index: true })];
  assert.deepEqual([hidden.headers.get("cache-control"), open.headers.get("cache-control")], ["no-store", null]);
  assert.deepEqual([(await hidden.text()).includes("noindex"), (await open.text()).includes("noindex")], [true, false]);
});
