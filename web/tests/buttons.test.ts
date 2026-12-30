// The built app in headless Chrome: what the pages' buttons do. Nothing else here runs the script in client/.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { db } from "../lib/db.ts";
import { browser, share, visit } from "./support/browser.ts";
import { address, gate, type Site, start, until, web } from "./support/site.ts";

const CHROME = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome"].find((file) => existsSync(file));
const skip = !CHROME && !process.env.CI && "Chrome isn't installed"; // On GitHub it always is, so there a missing one fails.

// `shaky` has a database that can stop answering, and the stand-in cache, which fails to clear while the file `broken` exists.
const cache = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-buttons-")), broken = path.join(cache, "broken");
after(() => rmSync(cache, { recursive: true }));
let site: Site, shaky: Site, database: Awaited<ReturnType<typeof gate>>, call: (method: string, params?: object, sessionId?: string) => Promise<any>;
before(async () => {
  if (skip) return;
  database = await gate();
  [site, shaky, call] = await Promise.all([start(), start({ SUPABASE_URL: database.url, CACHE_FOLDER: cache, NODE_OPTIONS: `--import=${pathToFileURL(path.join(web, "tests/support/cache.mjs"))}` }), chrome()]);
  visit(site);
});

/** Chrome may never answer, so nothing waits for it longer than this. */
const soon = <T>(what: string, work: Promise<T>) => Promise.race([work, wait(30_000, undefined, { ref: false }).then(() => { throw new Error(`took too long: ${what}`); })]);
let stop = async () => {};
after(() => stop()); // Not inside chrome(): what a "before" hook adds runs when that hook ends.
/** Starts Chrome, which can reach only this machine. Returns what sends it a command of its debugging protocol. */
async function chrome(): Promise<typeof call> {
  const folder = mkdtempSync(path.join(tmpdir(), "cmux-wrapped-chrome-"));
  const child = spawn(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${folder}`, "--no-first-run", "--use-mock-keychain",
    "--force-prefers-reduced-motion", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const gone = new Promise((done) => child.on("close", done)); // Not "exit": its helpers hold the pipe, and still write to the folder.
  stop = async () => { child.kill(); await soon("closing Chrome", gone).catch(() => {}); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); };
  let log = "";
  const place = await soon("starting Chrome", new Promise<string>((done) => child.stderr.on("data", (text) => { log += text; const [url] = /ws:\S+(?=\s)/.exec(log) ?? []; if (url) done(url); })));
  const socket = new WebSocket(place), waiting = new Map<number, (reply: any) => void>();
  await soon("reaching Chrome", new Promise((done) => socket.addEventListener("open", done)));
  socket.addEventListener("message", ({ data }) => { const reply = JSON.parse(data); waiting.get(reply.id)?.(reply); });
  socket.addEventListener("close", () => { for (const done of waiting.values()) done({ error: { message: "Chrome is gone" } }); });
  let last = 0;
  return async (method, params = {}, sessionId) => {
    const id = ++last, reply = await soon(method, new Promise<any>((done) => { waiting.set(id, done); socket.send(JSON.stringify({ id, method, params, sessionId })); }));
    waiting.delete(id);
    if (reply.error) throw new Error(`${method}: ${reply.error.message}`);
    return reply.result;
  };
}

/** Somebody who is signed in, with a tab of their own. */
async function person(on = site) {
  const me = browser(), { name, id: github } = await me.signIn(), [{ id }] = await db("GET", `profiles?github_id=eq.${github}&select=id`);
  const { browserContextId } = await call("Target.createBrowserContext"), { targetId } = await call("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true }), tab = (method: string, params = {}) => call(method, params, sessionId);
  await tab("Network.enable");
  await tab("Network.setExtraHTTPHeaders", { headers: { "x-forwarded-for": address() } });
  await tab("Network.setCookies", { cookies: [...me.jar].map(([name, value]) => ({ name, value, url: on.url, secure: true, httpOnly: true, path: "/", sameSite: "Lax" })) });
  /** What this gives in the page, or nothing while the page is changing. */
  const see = async (expression: string) => (await tab("Runtime.evaluate", { expression, returnByValue: true }).catch(() => null))?.result.value;
  const place = () => see("location.pathname + location.search + location.hash");
  const heading = () => see(`[...document.querySelectorAll("h1")].find((h) => h.checkVisibility())?.textContent`);
  /** For a wait that ran out: enough to tell a lost press, a refused request and a lost move to another page apart. */
  const shown = () => see(`JSON.stringify({ at: location.href, heading: [...document.querySelectorAll("h1")].find((h) => h.checkVisibility())?.textContent,
    says: [...document.querySelectorAll("[role=status]")].map((line) => line.textContent).filter(Boolean), disabled: [...document.querySelectorAll("button:disabled")].map((button) => button.id),
    asked: performance.getEntriesByType("resource").filter((entry) => entry.initiatorType === "fetch").map((entry) => [new URL(entry.name).pathname, entry.responseStatus]) })`);
  return { me, name, id: id as string, see, place, heading, shown,
    open: async (to: string) => {
      await tab("Page.navigate", { url: "about:blank" }); // Otherwise a new #token alone loads nothing.
      await tab("Page.navigate", { url: on.url + to });
      await until(`${to} loads`, () => see(`location.href !== "about:blank" && document.readyState === "complete"`));
    },
    /** Presses the mouse where the button is, once nothing covers it. */
    click: async (selector: string) => {
      let at: { x: number; y: number } | undefined;
      await until(`${selector} can be pressed`, async () => at = await see(`(() => {
        const button = document.querySelector(${JSON.stringify(selector)});
        if (!button || button.disabled) return;
        button.scrollIntoView({ block: "center", behavior: "instant" });
        const { x, y, width, height } = button.getBoundingClientRect(), at = { x: x + width / 2, y: y + height / 2 };
        if (button.contains(document.elementFromPoint(at.x, at.y))) return at;
      })()`), shown);
      for (const type of ["mousePressed", "mouseReleased"]) await tab("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    },
    says: (words: string) => until(`the heading says "${words}"`, async () => (await heading())?.includes(words), shown),
    /** The last address the tab was sent to, even if nothing answers there. */
    sent: async () => { const past = await tab("Page.getNavigationHistory").catch(() => null); return past?.entries[past.currentIndex].url; },
    clear: () => tab("Network.clearBrowserCookies") };
}
const held = (who: Awaited<ReturnType<typeof person>>, name: string) => who.see(`sessionStorage.getItem("${name}")`);

test("a claim lists somebody on the public boards only if they tick the box, and its token is gone afterwards", { skip }, async () => {
  for (const listed of [false, true]) {
    const who = await person(), { id, token } = await share(7);
    await who.open(`/claim#${token}`);
    await who.says("These numbers will be attached to");
    assert.deepEqual([await who.place(), await held(who, "claim")], ["/claim", token]);
    assert.equal(await who.see(`document.getElementById("public").checked`), false);
    if (listed) await who.click("#public");
    await who.click("#claim");
    await who.says(`Attached to @${who.name}`);
    assert.equal(await who.see(`document.getElementById("listed").textContent`), listed ? "You’re on the public boards." : "You’re not on the public boards.");
    assert.equal((await db("GET", `profiles?id=eq.${who.id}&select=public`))[0].public, listed);
    assert.equal((await db("GET", `shares?id=eq.${id}&select=profile_id`))[0].profile_id, who.id);
    assert.equal(await held(who, "claim"), null);
  }
});

test("a claim link that somebody already used is forgotten", { skip }, async () => {
  const [first, who] = [browser(), await person()], { token } = await share();
  await first.signIn();
  assert.equal((await first.post("/api/claim", { token, public: false })).status, 200);
  await who.open(`/claim#${token}`);
  await who.says("This link is spent.");
  assert.deepEqual([await who.place(), await held(who, "claim")], ["/claim", null]);
});

test("a board: made, joined by its link, and only the person chosen in the list is removed", { skip }, async () => {
  const [ann, bob, cat, dan] = [await person(), await person(), await person(), await person()];
  await ann.open("/account");
  await ann.click("#create");
  await ann.says("Your board is ready.");
  const invite: string = await ann.see(`document.getElementById("invite").textContent`), token = invite.split("#")[1];
  const board = new URL(await ann.see(`document.getElementById("board").href`)).pathname;
  for (const who of [bob, cat]) {
    await who.open(`/join#${token}`);
    await who.says(`Join @${ann.name}`);
    assert.equal(await who.place(), "/join");
    await who.click("#join");
    await until("joining leads to the board", async () => await who.sent() === `https://wrapped.example${board}`, async () => `${await who.sent()} ${await who.shown()}`);
    await who.open(board); // By hand, because Chrome can't reach the site's public address from here.
    assert.equal(await held(who, "join"), null);
  }

  await ann.open(board);
  const [stays, goes] = JSON.parse(await ann.see(`JSON.stringify([...document.getElementById("member").options].map((o) => o.text))`));
  assert.deepEqual([stays, goes].sort(), [bob.name, cat.name].sort());
  await ann.see(`(() => { const list = document.getElementById("member"); list.selectedIndex = 1; list.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await ann.click("[data-ask=remove]");
  assert.equal(await ann.see(`document.getElementById("remove-title").textContent`), `Remove @${goes}?`);
  await ann.click("#remove [data-delete]");
  await ann.says(`@${goes} is off the board.`);
  const left = (await db("GET", `friend_board_members?board_id=eq.${board.split("/")[2]}&select=profile_id`)).map((row: any) => row.profile_id);
  assert.deepEqual(left.sort(), [ann.id, stays === bob.name ? bob.id : cat.id].sort());

  // Removing cancelled the first link, so only the new one can let anybody in.
  await ann.open(board);
  await ann.click("#renew");
  await until("the new link shows", () => ann.see(`document.getElementById("invite").checkVisibility() && document.getElementById("invite").textContent`));
  const [, fresh] = (await ann.see(`document.getElementById("invite").textContent`)).split("#");
  assert.equal((await dan.me.post("/api/boards/join", { token: fresh })).status, 200);
});

test("the public boards' tick is what is saved, and goes back if it couldn't be", { skip }, async () => {
  const who = await person(shaky), says = (words: string) => until(words, () => who.see(`document.getElementById("saved").textContent.includes(${JSON.stringify(words)})`));
  const both = async () => [await who.see(`document.getElementById("public").checked`), (await db("GET", `profiles?id=eq.${who.id}&select=public`))[0].public];
  await who.open("/account");
  await who.click("#public");
  await says("Your numbers can show on the public boards.");
  assert.deepEqual(await both(), [true, true]);
  await who.click("#public");
  await says("You’re off the public boards.");
  assert.deepEqual(await both(), [false, false]);
  database.open = false;
  try {
    await who.click("#public");
    await says("can't be reached");
  } finally {
    database.open = true;
  }
  assert.deepEqual(await both(), [false, false]);
});

test("a delete that is done, but left stored copies behind, says both", { skip }, async () => {
  const who = await person(shaky);
  await who.open("/account");
  await who.click("[data-ask=delete-account]");
  writeFileSync(broken, "");
  try {
    await who.click("#delete-account [data-delete]");
    await who.says("Your account is deleted.");
  } finally {
    rmSync(broken);
  }
  assert.match(await who.see(`document.querySelector("#delete-account-done [role=status]").textContent`), /^Your account and its data are deleted, but /);
  assert.equal((await db("GET", `profiles?id=eq.${who.id}&select=id`)).length, 0);
});

test("deleting after the hour is up leads to sign-in, and deletes nothing", { skip }, async () => {
  const who = await person();
  await who.open("/account");
  await who.click("[data-ask=delete-account]");
  await who.clear();
  await who.click("#delete-account [data-delete]");
  await until("sign-in", async () => await who.place() === "/account?signin=over");
  assert.equal((await db("GET", `profiles?id=eq.${who.id}&select=id`)).length, 1);
});

test("a delete that fails says so, and one that works deletes", { skip }, async () => {
  const who = await person(shaky), gone = async () => (await db("GET", `profiles?id=eq.${who.id}&select=id`)).length === 0;
  await who.open("/account");
  await who.click("[data-ask=delete-account]");
  database.open = false;
  await who.click("#delete-account [data-delete]");
  await until("it says why", () => who.see(`/can't be reached/.test(document.querySelector("#delete-account [role=status]").textContent)`));
  database.open = true;
  assert.deepEqual([await who.heading(), await who.see(`document.getElementById("delete-account").open`), await gone()], [`@${who.name}`, true, false]);
  await who.click("#delete-account [data-delete]");
  await who.says("Your account is deleted.");
  assert(await gone());
});
