// The built app, as it will run: the share API and pages, their caching, headers, the health check, logs, and what reaches the browser.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { cpSync, existsSync, globSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { db, rpc } from "../lib/db.ts";
import { COMMAND } from "../lib/deck.ts";
import { hashToken, MAX_BODY, shareId } from "../lib/http.ts";
import { address, freePort, gate, keeping, newToken, next, sameHour, type Site, start, until, upload, web } from "./support/site.ts";

let site: Site;
// The stand-in cache writes down what it is asked to clear, and fails while the file `broken` exists.
const cache = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-cache-")), broken = path.join(cache, "broken");

const node = (args: string[], env = {}) => spawnSync(process.execPath, args, { cwd: web, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", ...env } });

before(async () => {
  site = await start({ CACHE_FOLDER: cache, NODE_OPTIONS: `--import=${pathToFileURL(path.join(import.meta.dirname, "support/cache.mjs"))}` });
});
after(() => rmSync(cache, { recursive: true }));

async function call(method: string, token: string | null, { id = shareId(token ?? newToken()), body = method === "PUT" ? JSON.stringify(upload()) : undefined,
  ip = address(), on = site, headers = {} }: { id?: string; body?: string; ip?: string; on?: Site; headers?: Record<string, string> } = {}) {
  const reply = await fetch(`${on.url}/api/shares/${id}`, { method, body,
    headers: { "x-forwarded-for": ip, ...(token !== null && { authorization: `Bearer ${token}` }), ...headers } });
  const text = await reply.text(), data = text ? JSON.parse(text) : null;
  assert.equal(reply.headers.get("cache-control"), "no-store");
  if (reply.status >= 300) assert.deepEqual([Object.keys(data), typeof data.error], [["error"], "string"]);
  return { status: reply.status, data };
}
const row = async (id: string) => (await db("GET", `shares?id=eq.${id}&select=*`))[0];
const cleared = (id: string) => (existsSync(`${cache}/cleared`) ? readFileSync(`${cache}/cleared`, "utf8") : "").split("\n").filter((tag) => tag.includes(id));
const TAGS = (id: string) => [`share:${id}`, `_N_T_/s/${id}`, `_N_T_/s/${id}/opengraph-image`];

test("a link is created, updated and deleted, and its page is cleared once each time", async () => {
  const token = newToken(), id = shareId(token);
  const first = await call("PUT", token, { headers: { "x-forwarded-host": "evil.example" } });
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.data), ["url", "claim_url"]);
  assert.equal(first.data.url, `https://wrapped.example/s/${id}`);
  // What the command-line tool accepts.
  assert.match(first.data.claim_url, /^https:\/\/wrapped\.example\/claim#[A-Za-z0-9_=-]{1,200}$/);
  const claim = first.data.claim_url.split("#")[1], stored = await row(id);
  assert.deepEqual([stored.payload, stored.edit_hash, stored.claim_hash], [upload(), hashToken(token), hashToken(claim)]);
  assert(!JSON.stringify(stored).includes(token) && !JSON.stringify(stored).includes(claim), "a token is stored");
  assert.deepEqual(cleared(id), TAGS(id));

  const second = await call("PUT", token, { body: JSON.stringify(upload(9)) });
  assert.equal(second.data.url, first.data.url);
  assert.notEqual(second.data.claim_url, first.data.claim_url);
  assert.equal((await row(id)).payload.deck.stats.prompts, 9);
  assert.deepEqual(cleared(id), [...TAGS(id), ...TAGS(id)]);

  assert.deepEqual(await call("DELETE", token), { status: 204, data: null });
  assert.equal(await row(id), undefined);
  assert.deepEqual(await call("DELETE", token), { status: 204, data: null });
  assert.equal(cleared(id).length, 12, "deleting again clears again");
});

test("the claim link is offered only while the link is unclaimed", async () => {
  const token = newToken(), id = shareId(token), created = await call("PUT", token);
  const reply = await fetch(`${process.env.SUPABASE_URL}/auth/v1/admin/users`, { method: "POST",
    headers: { apikey: process.env.SUPABASE_SECRET_KEY! }, body: JSON.stringify({ email: `${id}@example.com`, password: "invented" }) });
  const { id: person } = await reply.json();
  await db("POST", "profiles", { id: person, github_id: randomBytes(5).readUInt32BE(), username: "invented" });
  assert.equal(await rpc("claim_share", { p_claim_hash: hashToken(created.data.claim_url.split("#")[1]), p_profile_id: person, p_public: false }), id);

  assert.deepEqual(await call("PUT", token, { body: JSON.stringify(upload(8)) }), { status: 200, data: { url: created.data.url } });
  assert.equal((await row(id)).claim_hash, null);
  assert.equal((await db("GET", `leaderboard_entries?share_id=eq.${id}`))[0].prompts, 8);
  assert.equal((await call("DELETE", token)).status, 204);
  assert.deepEqual(await db("GET", `leaderboard_entries?share_id=eq.${id}`), []);
});

test("nobody can change or delete a link without its own token", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const before = await row(id), seen = cleared(id).length;
  for (const method of ["PUT", "DELETE"]) {
    assert.equal((await call(method, null, { id })).status, 401);
    assert.equal((await call(method, "short", { id })).status, 401);
    assert.equal((await call(method, newToken(), { id })).status, 403);
    for (const bad of ["short", `${id}x`, "%2e%2e%2fshares1", "abc&id=neq.x"]) assert.equal((await call(method, token, { id: bad })).status, 404, bad);
  }
  assert.deepEqual([await row(id), cleared(id).length], [before, seen]);

  // Two tokens with one id would take a 72-bit collision, so this row is made by hand. The database has the last word.
  const other = newToken(), taken = shareId(other), theirs = hashToken(newToken());
  await rpc("save_share", { p_id: taken, p_edit_hash: theirs, p_payload: upload(), p_claim_hash: hashToken(newToken()) });
  assert.equal((await call("PUT", other)).status, 403);
  await call("DELETE", other);
  assert.equal((await row(taken)).edit_hash, theirs);
});

test("a bad upload is refused, and leaves the link as it was", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const before = await row(id);
  for (const [body, status] of [["", 400], ["{", 400], ["[]", 400], [JSON.stringify({ ...upload(), command: "ls" }), 400], [JSON.stringify(upload(5001)), 400],
    [JSON.stringify({ ...upload(), pad: "x".repeat(MAX_BODY) }), 413]] as const)
    assert.equal((await call("PUT", token, { body })).status, status, body.slice(0, 40));
  assert.deepEqual(await row(id), before);
});

test("an address gets 30 writes an hour, and badly formed requests cost none", async () => {
  const ip = address(), token = newToken(), id = shareId(token);
  await sameHour();
  await call("PUT", token);
  for (let i = 0; i < 5; i++) await Promise.all([call("PUT", token, { ip, id: "short" }), call("PUT", null, { ip, id }), call("DELETE", newToken(), { ip, id })]);
  const replies = await Promise.all(Array.from({ length: 30 }, () => call("PUT", token, { ip, body: "{" })));
  assert(replies.every(({ status }) => status === 400));
  for (const method of ["PUT", "DELETE"]) assert.equal((await call(method, token, { ip })).status, 429);
  assert(await row(id));
  assert.equal((await call("DELETE", token)).status, 204, "another address isn't affected");
});

test("requests at the same moment leave a whole link or none", async () => {
  const token = newToken(), id = shareId(token);
  const shares = await Promise.all([1, 2, 3, 4].map((n) => call("PUT", token, { body: JSON.stringify(upload(n)) })));
  assert(shares.every(({ status }) => status === 200));
  assert([1, 2, 3, 4].includes((await row(id)).payload.deck.stats.prompts));
  const mixed = await Promise.all([call("PUT", token), call("DELETE", token), call("PUT", token), call("DELETE", token)]);
  assert.deepEqual(mixed.map(({ status }) => status), [200, 204, 200, 204]);
  assert.equal((await call("DELETE", token)).status, 204);
  assert.equal(await row(id), undefined);
});

test("with the database down, sharing and deleting say to try later", async () => {
  const token = newToken(), id = shareId(token), down = await start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` });
  await call("PUT", token);
  for (const method of ["PUT", "DELETE"]) {
    const { status, data } = await call(method, token, { on: down });
    assert.equal(status, 503);
    assert.match(data.error, /Try again in a few minutes/);
  }
  assert(await row(id));
});

// Next.js clears after the reply is chosen, so lib/cache.ts reaches into its internals. If an upgrade moves them, this fails.
test("a page that couldn't be cleared is an error, and trying again works", async () => {
  const token = newToken(), id = shareId(token);
  try {
    for (const [method, done] of [["PUT", 200], ["DELETE", 204]] as const) {
      writeFileSync(broken, "");
      assert.equal((await call(method, token)).status, 500, `${method} hid a failed clear`);
      // The database went first. The other way round, a visit in between would store the old page again.
      assert.equal(Boolean(await row(id)), method === "PUT");
      rmSync(broken);
      assert.equal((await call(method, token)).status, done);
    }
  } finally {
    rmSync(broken, { force: true });
  }
  assert.deepEqual(cleared(id), [...TAGS(id), ...TAGS(id)]);
});

/** A page as sent, with every header line: fetch would join two security policies into one. */
const visit = (place: string, on = site) => new Promise<{ status: number; body: Buffer; header: (name: string) => string[] }>((done, fail) => {
  http.get(on.url + place, async (reply) => {
    const lines = reply.rawHeaders, header = (name: string) => lines.filter((_, i) => i % 2 && lines[i - 1].toLowerCase() === name);
    done({ status: reply.statusCode!, body: Buffer.concat(await reply.toArray()), header });
  }).on("error", fail);
});
const inline = (page: string, tag: string) => new RegExp(`<${tag}>([^]*?)</${tag}>`).exec(page)![1];
const sha = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const payload = (page: string) => JSON.parse(/<script id="stats" type="application\/json">(.*?)<\/script>/.exec(page)![1]);
const isImage = ({ status, body, header }: Awaited<ReturnType<typeof visit>>) => {
  assert.deepEqual([status, ...header("content-type")], [200, "image/png"]);
  assert.deepEqual([body.toString("latin1", 1, 4), body.readUInt32BE(16), body.readUInt32BE(20)], ["PNG", 1200, 630]);
};

test("a share page is the deck with the upload in it, and has a preview image", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const reply = await visit(`/s/${id}`), page = reply.body.toString();
  assert.equal(reply.status, 200);
  assert.deepEqual(payload(page), { deck: upload().deck });
  assert(page.includes("Get yours") && page.includes(COMMAND)); // Both are in the script, which draws the page.
  for (const tag of ["<title>The Regular: a cmux Wrapped</title>", '<meta name="description" content="Somebody', '<meta property="og:title" content="The Regular',
    '<meta property="og:description" content="Somebody', `<meta property="og:url" content="https://wrapped.example/s/${id}">`,
    `<meta property="og:image" content="https://wrapped.example/s/${id}/opengraph-image">`, '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">', '<meta name="twitter:card" content="summary_large_image">', '<meta name="robots" content="noindex">'])
    assert.equal(page.split(tag).length, 2, tag);
  assert.deepEqual(reply.header("x-robots-tag"), ["noindex"]);
  isImage(await visit(`/s/${id}/opengraph-image`));
});

test("a share with too little for a personality claims none", async () => {
  const token = newToken(), id = shareId(token), full = upload(), { personality, ...deck } = full.deck, thin = { ...full, deck };
  assert.equal(personality, "regular");
  assert((await call("PUT", token, { body: JSON.stringify(thin) })).status < 300);
  const page = (await visit(`/s/${id}`)).body.toString();
  assert.deepEqual(payload(page), { deck: thin.deck });
  for (const tag of ["<title>Somebody’s cmux Wrapped</title>", '<meta property="og:title" content="Somebody’s cmux Wrapped">']) assert.equal(page.split(tag).length, 2, tag);
  isImage(await visit(`/s/${id}/opengraph-image`));
});

test("a share page has one security policy, which allows its own script and styles and no others", async () => {
  const token = newToken(), id = shareId(token);
  await call("PUT", token);
  const script = sha(inline((await visit(`/s/${id}`)).body.toString(), "script"));
  for (const place of [`/s/${id}`, "/s/abcdefghijkl", "/s/short"]) {
    const reply = await visit(place), page = reply.body.toString(), policies = reply.header("content-security-policy");
    assert.equal(policies.length, 1, place);
    const markup = page.replace(/<script>[^]*?<\/script>/, ""); // React's own code has the words that are looked for here.
    assert.doesNotMatch(markup, /http-equiv|\sstyle=|\son[a-z]+=|\ssrc=|<link|url\((?!["']?data:|%23)|@import/, place);
    const rules = Object.fromEntries(policies[0].split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)]));
    assert.deepEqual([rules["font-src"], rules["img-src"]], [["data:"], ["data:", "blob:"]]);
    // The deck's own style, and the one that both error pages have.
    assert.deepEqual([rules["style-src"].length, rules["style-src"][reply.status === 200 ? 0 : 1]], [2, sha(inline(page, "style"))], place);
    assert(!policies[0].includes("unsafe"));
    assert.deepEqual([reply.status, rules["script-src"], page.includes("<script")], place === `/s/${id}` ? [200, [script], true] : [404, [script], false], place);
  }
  // Styles that the deck sets must go through .style, which needs no exception. React's own code has some of these words, so the deck's source is read.
  const source = globSync("deck/*.{ts,tsx}", { cwd: web });
  assert(source.length > 5);
  for (const file of source) assert.doesNotMatch(readFileSync(path.join(web, file), "utf8"), /innerHTML|insertAdjacentHTML|cssText|setAttribute\("style"/i, file);
});

test("text in an upload can't break out of the page", async () => {
  const id = shareId(newToken()), nasty = `</script><script>alert(1)</script><!--<script>$&$'$\`$$__STATS__`;
  // The API refuses this, so the row is made by hand.
  const row = { ...upload(), deck: { ...upload().deck, personality: nasty, agents: [nasty], [nasty]: nasty } };
  await rpc("save_share", { p_id: id, p_edit_hash: hashToken(newToken()), p_payload: row, p_claim_hash: hashToken(newToken()) });
  const page = (await visit(`/s/${id}`)).body.toString();
  assert.deepEqual(payload(page), { deck: row.deck });
  assert.equal(page.split("</script>").length, 3);
  assert(!page.includes("<script>alert"));
  isImage(await visit(`/s/${id}/opengraph-image`));
});

const both = (id: string) => [`/s/${id}`, `/s/${id}/opengraph-image`];
/** The same addresses with an "s", a "/" or a character of the id spelled as a code. */
const spelled = (id: string) => both(id).flatMap((place) => [place.replace("/s/", "/%73/"), place.replace("/s/", "/s%2f"), place.replace(`/${id[0]}`, `/%${id.charCodeAt(0).toString(16)}`)]);
const statuses = (id: string, on: Site) => Promise.all(both(id).map(async (place) => (await visit(place, on)).status));

test("a missing link is a 404 with the command, and a badly formed one never reaches the database", async () => {
  const database = await gate(), on = await keeping(database), id = shareId(newToken());
  for (const bad of ["short", `${id}x`, "abcdefghijk%20", "abcdefghijk.", "abc&id=neq.x", "-", "%2e%2e%2fshares1"]) assert.deepEqual(await statuses(bad, on), [404, 404], bad);
  assert.deepEqual(database.asked, []);
  assert.deepEqual(globSync(".next/server/route-cache/**/s/short*", { cwd: web }), [], "badly formed ids each stored a page");
  assert.deepEqual(await statuses(id, on), [404, 404]);
  assert.equal(database.asked.length, 2);
  await new Promise((done) => setTimeout(done, 300));
  // By id, because the other test files store uploads in this folder too.
  assert(!globSync(".next/cache/fetch-cache/*", { cwd: web }).some((file) => readFileSync(path.join(web, file), "utf8").includes(id)), "a missing row was stored");
  for (const place of [`/s/${id}`, "/s/short"]) {
    const reply = await visit(place, on), page = reply.body.toString();
    assert(page.includes("There is no cmux Wrapped at this address.") && page.includes(COMMAND), place);
    assert.deepEqual([reply.header("x-robots-tag"), reply.header("referrer-policy")], [["noindex"], ["no-referrer"]]);
  }
});

test("a stored page changes when its link does, and is gone when its link is", async () => {
  const database = await gate(), on = await keeping(database), token = newToken(), id = shareId(token);
  assert.deepEqual(await statuses(id, on), [404, 404]);
  await call("PUT", token, { on });
  const first = await Promise.all(both(id).map((place) => visit(place, on)));
  assert.equal(payload(first[0].body.toString()).deck.stats.prompts, 5);
  isImage(first[1]);
  const asked = database.asked.length;
  assert.deepEqual(await statuses(id, on), [200, 200]);
  assert.equal(database.asked.length, asked, "a second visit asked the database");

  await call("PUT", token, { on, body: JSON.stringify(upload(9)) });
  const second = await Promise.all(both(id).map((place) => visit(place, on)));
  assert.equal(payload(second[0].body.toString()).deck.stats.prompts, 9);
  isImage(second[1]);
  assert(!second[1].body.equals(first[1].body), "the old image was served");

  await call("DELETE", token, { on });
  assert.deepEqual(await statuses(id, on), [404, 404]);
});

test("visited links load with the database down: after the recheck, and after a new deployment", async () => {
  const database = await gate(), on = await keeping(database), token = newToken(), id = shareId(token), unseen = shareId(newToken());
  await call("PUT", token, { on });
  assert.deepEqual(await statuses(id, on), [200, 200]);
  database.open = false;
  assert.deepEqual(await statuses(id, on), [200, 200]);

  for (const hours of [1, 2, 3]) {
    on.wind(hours * 3601);
    const asked = database.asked.length;
    assert.deepEqual(await statuses(id, on), [200, 200]);
    await until("a recheck", () => database.asked.length > asked);
    // The visit after a recheck gets what the recheck stored.
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(payload((await visit(`/s/${id}`, on)).body.toString()).deck.stats.prompts, 5);
    isImage(await visit(`/s/${id}/opengraph-image`, on));
  }

  // Vercel empties the page cache with each deployment, and keeps the uploads.
  rmSync(path.join(web, ".next/server/route-cache"), { recursive: true, maxRetries: 3 }); // Other test files may be storing pages there.
  const deployed = await keeping(database);
  assert.deepEqual(await statuses(id, deployed), [200, 200]);

  // Even with the upload gone from the cache, a page that can't be rechecked stays.
  for (const file of globSync(".next/cache/fetch-cache/*", { cwd: web })) if (readFileSync(path.join(web, file), "utf8").includes(id)) rmSync(path.join(web, file));
  const emptied = await keeping(database), asked = database.asked.length;
  emptied.wind(3601);
  assert.deepEqual(await statuses(id, emptied), [200, 200]);
  await until("both rechecks", () => database.asked.length >= asked + 2);
  await new Promise((done) => setTimeout(done, 500));
  assert.deepEqual(await statuses(id, emptied), [200, 200]);

  // A link nobody had visited says to try later, stores nothing, and works as soon as the database does.
  await rpc("save_share", { p_id: unseen, p_edit_hash: hashToken(newToken()), p_payload: upload(), p_claim_hash: hashToken(newToken()) });
  for (const place of [...both(unseen), ...both(unseen)]) {
    const reply = await visit(place, on), page = reply.body.toString();
    assert.deepEqual([reply.status, ...reply.header("content-type")], [503, "text/html; charset=utf-8"], place);
    assert.match(reply.header("cache-control").join(), /no-store/);
    assert.match(page, /can’t be loaded right now.*Try again in a few minutes/s);
    assert(!page.includes("<script"));
    if (place === `/s/${unseen}`) assert(reply.header("content-security-policy").join().includes(sha(inline(page, "style"))));
  }
  assert.deepEqual(globSync(`.next/server/route-cache/**/${unseen}*`, { cwd: web }), []);
  database.open = true;
  assert.equal(payload((await visit(`/s/${unseen}`, on)).body.toString()).deck.stats.prompts, 5);
  isImage(await visit(`/s/${unseen}/opengraph-image`, on));

  // Whoever has an id can open its link, so neither a failed recheck nor a failed first visit may log one.
  for (const { log } of [on, deployed, emptied]) for (const value of [id, unseen]) assert(!log().includes(value), "a link id was logged");
  assert.match(on.log(), /revalidating cache with key/, "no failed recheck was logged, so this proves nothing");
});

test("a request that isn't a visit never changes what the next visitor gets, before the first visit or after the hour", async () => {
  const on = await keeping({ url: process.env.SUPABASE_URL! }), methods = ["OPTIONS", "POST", "PUT", "PATCH", "DELETE"];
  const links = await Promise.all(methods.map(async (method) => { const token = newToken(); await call("PUT", token, { on }); return { method, id: shareId(token) }; }));
  for (const hours of [0, 1]) {
    on.wind(hours * 3601);
    for (const { method, id } of links) for (const place of [...both(id), ...spelled(id)]) {
      const reply = await fetch(on.url + place, { method });
      assert.deepEqual([reply.status, reply.headers.get("allow")], [405, "GET, HEAD"], `${method} ${place}`);
    }
    await new Promise((done) => setTimeout(done, 500)); // A recheck stores its result after the reply.
    for (const { method, id } of links) {
      const [page, image] = await Promise.all(both(id).map((place) => visit(place, on)));
      assert.equal(page.status, 200, `${method}, ${hours} h`);
      assert.equal(payload(page.body.toString()).deck.stats.prompts, 5);
      isImage(image);
    }
  }
  assert.equal((await fetch(on.url + both(links[0].id)[0], { method: "HEAD" })).status, 200);
});

test("a mistake of ours gives the same page as a 500, which isn't stored either", async () => {
  const id = shareId(newToken());
  await rpc("save_share", { p_id: id, p_edit_hash: hashToken(newToken()), p_payload: { deck: null, periods: [] }, p_claim_hash: hashToken(newToken()) });
  const reply = await visit(`/s/${id}`, await keeping(await gate()));
  assert.equal(reply.status, 500);
  assert.match(reply.body.toString(), /can’t be loaded right now/);
  assert.match(reply.header("cache-control").join(), /no-store/);
});

test("a stored upload has the same name in every build, so that a new deployment finds it", async () => {
  const id = "fixed-id-000", file = path.join(web, ".next/cache/fetch-cache/37901b3e5bed0a3dc422d8d72192739af2887876c4d98eb3f247d70548747e95");
  rmSync(file, { force: true }); // Next.js keeps this folder between builds.
  await rpc("save_share", { p_id: id, p_edit_hash: hashToken(newToken()), p_payload: upload(), p_claim_hash: hashToken(newToken()) });
  assert.deepEqual(await statuses(id, await keeping(await gate())), [200, 200]);
  await until("the upload is stored", () => existsSync(file));
});

test("a row deleted by hand is a 404 after the recheck, not the old copy", async () => {
  const database = await gate(), on = await keeping(database), token = newToken(), id = shareId(token);
  await call("PUT", token, { on });
  assert.deepEqual(await statuses(id, on), [200, 200]);
  await db("DELETE", `shares?id=eq.${id}`);
  assert.deepEqual(await statuses(id, on), [200, 200]);
  on.wind(3601);
  await until("404 for both", async () => String(await statuses(id, on)) === "404,404");
});

test("the health check asks the database, clears old rows, and is never cached", async () => {
  const day = 86400_000, key = (n: string) => `health:${n.repeat(64)}`;
  await db("POST", "rate_limits", [
    { key: key("a"), window_start: new Date(Date.now() - 2 * day).toISOString() },
    { key: key("b"), window_start: new Date(Date.now() - day / 2).toISOString() },
  ]);
  const reply = await fetch(`${site.url}/api/health`);
  assert.deepEqual([reply.status, await reply.json()], [200, { ok: true }]);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  const kept = (await db("GET", "rate_limits?select=key")).map((row: { key: string }) => row.key);
  assert.deepEqual([kept.includes(key("a")), kept.includes(key("b"))], [false, true]);
});

test("the health check says 503 when the database is unreachable or refuses the key", async () => {
  const [gone, locked] = await Promise.all([start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ SUPABASE_SECRET_KEY: "sb_secret_wrong" })]);
  for (const broken of [gone, locked]) {
    const reply = await fetch(`${broken.url}/api/health`);
    assert.deepEqual([reply.status, await reply.json()], [503, { error: "The database didn't answer." }]);
    assert.equal(reply.headers.get("cache-control"), "no-store");
  }
});

test("every reply has the security headers", async () => {
  for (const place of ["/", "/api/health", "/s/abcdefghijkl", "/nothing/here"]) {
    const { headers } = await fetch(site.url + place), csp = headers.get("content-security-policy") ?? "";
    const own = place.startsWith("/s/") ? ["default-src 'none'", "script-src 'sha256-", "form-action 'none'"] : ["default-src 'self'", place === "/" ? "script-src 'self' 'nonce-" : "script-src 'self';", "form-action 'self'"];
    for (const rule of [...own, "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'"])
      assert(csp.includes(rule), `${place}: ${rule}`);
    assert(!/unsafe-(inline|eval)/.test(csp), place);
    assert.equal(headers.get("referrer-policy"), "no-referrer", place);
    assert.equal(headers.get("x-content-type-options"), "nosniff", place);
    assert.match(headers.get("strict-transport-security") ?? "", /max-age=\d{8}/, place);
    assert.equal(headers.get("x-powered-by"), null, place);
  }
});

test("a React page allows only the scripts that carry this visit's nonce, and is never stored", async () => {
  const seen = new Set<string>();
  for (const place of ["/", "/", "/privacy", "/privacy?nonce=chosen"]) {
    // Whatever a visitor sends, the site makes its own.
    const reply = await fetch(site.url + place, { headers: { "content-security-policy": "script-src 'nonce-chosen'", "x-nonce": "chosen" } }), page = await reply.text();
    const nonce = /script-src 'self' 'nonce-([\w+/=]{48})';/.exec(reply.headers.get("content-security-policy")!)?.[1], scripts = page.match(/<script[^>]*>/gi) ?? [];
    assert(nonce && !seen.has(nonce), place);
    seen.add(nonce);
    assert(scripts.length > 1 && scripts.every((tag) => tag.includes(` nonce="${nonce}"`)), place);
    assert.deepEqual([reply.status, /no-store/.test(reply.headers.get("cache-control")!)], [200, true]);
    assert.equal((await visit(place)).header("content-security-policy").length, 1);
    for (const method of ["POST", "OPTIONS", "DELETE"]) assert.equal((await fetch(site.url + place, { method })).status, 405, method);
  }
});

test("a page that can't be loaded, or isn't there, has the right status and says so without JavaScript", async () => {
  const [down, closed] = await Promise.all([start({ SUPABASE_URL: `http://127.0.0.1:${await freePort()}` }), start({ BOARDS_ENABLED: "0" })]);
  for (const [on, status, heading, places] of [
    [down, 503, "This page can’t be loaded right now.", ["/leaderboard/last-week/prompts", "/boards/abcdefghijkl", "/account", "/claim", "/join"]],
    [site, 404, "There’s no such board.", ["/leaderboard/nope", "/boards/short", "/boards/abcdefghijkl/nope"]],
    [site, 404, "There’s no page here.", ["/nope", "/privacy/nope"]],
    [closed, 404, "The boards aren’t open.", ["/leaderboard", "/boards/abcdefghijkl", "/claim", "/join"]],
  ] as const) for (const place of places) {
    const reply = await fetch(on.url + place, { headers: { cookie: "__Host-session=invented" } }), page = await reply.text();
    assert.deepEqual([reply.status, /<h1[^>]*>([^<]*)<\/h1>/.exec(page)?.[1], reply.headers.get("cache-control"), reply.headers.get("content-type")],
      [status, heading, "no-store", "text/html; charset=utf-8"], place);
    assert.match(page, /^<!DOCTYPE html>.*<meta name="robots" content="noindex"\/>.*<link rel="stylesheet" href="\/look\.css"\/>.*<main[^>]*>.*<p>/s, place);
    assert.doesNotMatch(page, /<script|<style|\sstyle=|\son[a-z]+=|\shidden|<template/i, place);
    assert.match(reply.headers.get("content-security-policy")!, /script-src 'self';/, place);
  }
});

test("the proxy leaves out the files in public/ and nothing else", async () => {
  // The picture is only for link previews, so its calls are few, and it keeps its policy.
  const files = readdirSync(path.join(web, "public")).filter((file) => file !== "sample.png");
  for (const file of files) assert.deepEqual([(await visit(`/${file}`)).status, (await visit(`/${file}`)).header("content-security-policy")], [200, []], file);
  for (const place of ["/sample.png", "/nope.svg", "/look.css/x", "/x/look.css", "/lookxcss", "/look.css2"])
    assert.match((await visit(place)).header("content-security-policy").join(), /^default-src 'self'; script-src 'self';/, place);
});

test("private pages and links are kept out of search engines, and public pages are not", async () => {
  const robots = async (place: string) => (await fetch(site.url + place)).headers.get("x-robots-tag");
  for (const place of ["/s/abcdefghijkl", "/s/abcdefghijkl/opengraph-image", "/claim", "/join", "/boards/abcdefghijkl", "/account", "/api/health"])
    assert.equal(await robots(place), "noindex", place);
  for (const place of ["/", "/leaderboard", "/privacy", "/demo"]) assert.equal(await robots(place), null, place);
});

test("the server's own log holds no tokens, settings or bodies", async () => {
  const token = "t".repeat(43);
  await fetch(`${site.url}/api/health`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "body-marker" });
  await fetch(`${site.url}/api/health`, { headers: { authorization: `Bearer ${token}` } });
  const { data } = await call("PUT", token);
  await call("PUT", token, { body: '{"body-marker":1}' });
  await call("DELETE", token);
  for (const value of [token, hashToken(token), shareId(token), data.claim_url.split("#")[1], "body-marker", process.env.SUPABASE_SECRET_KEY!, process.env.IP_HASH_SECRET!]) assert(!site.log().includes(value));
});

test("no server setting reaches the browser, and the check notices when one does", () => {
  const check = (...args: string[]) => node(["scripts/check-bundle.mjs", ...args]);
  assert.equal(check().status, 0, check().stderr);
  const fake = path.join(web, ".probe/leak");
  for (const leak of ["SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY!, process.env.IP_HASH_SECRET!, "sb_secret_x"]) {
    mkdirSync(`${fake}/static/chunks`, { recursive: true });
    writeFileSync(`${fake}/static/chunks/page.js`, `var a="${leak}"`);
    assert.equal(check(fake).status, 1, leak);
  }
  rmSync(fake, { recursive: true });
  mkdirSync(`${fake}/static`, { recursive: true });
  assert.equal(check(fake).status, 1, "a check of no files must not pass");
  rmSync(fake, { recursive: true });
});

test("browser code that imports the database module doesn't build", async () => {
  // Inside web/, so that it finds node_modules. The same page without the import must build, or this proves nothing.
  const build = (name: string, line: string) => {
    const probe = path.join(web, ".probe", name);
    mkdirSync(path.join(probe, "app"), { recursive: true });
    for (const folder of ["lib", "deck"]) cpSync(path.join(web, folder), path.join(probe, folder), { recursive: true });
    writeFileSync(path.join(probe, "package.json"), '{"type":"module"}');
    writeFileSync(path.join(probe, "app/layout.jsx"), "export default ({ children }) => <html><body>{children}</body></html>;");
    writeFileSync(path.join(probe, "app/page.jsx"), `"use client";\n${line}\nexport default function Page() { return <p>{typeof db}</p>; }`);
    return new Promise<{ status: number | null; output: string }>((done) => {
      const child = spawn(process.execPath, [next, "build", probe], { cwd: web, env: { ...process.env, NODE_OPTIONS: "" } });
      let output = "";
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { output += text; });
      child.on("close", (status) => done({ status, output }));
    });
  };
  try {
    const files = ["db", "http", "limit", "upload", "cache", "share", "auth", "boards", "standings"];
    const [fine, ...refused] = await Promise.all([build("fine", "const db = 1;"),
      ...files.map((file) => build(file, `import * as db from "../lib/${file}.ts";`))]);
    assert.equal(fine.status, 0, fine.output);
    refused.forEach(({ status, output }, i) => {
      assert.notEqual(status, 0, `${files[i]}.ts was allowed into the browser`);
      assert.match(output, /server-only/, files[i]);
    });
  } finally {
    rmSync(path.join(web, ".probe"), { recursive: true, force: true });
  }
});
