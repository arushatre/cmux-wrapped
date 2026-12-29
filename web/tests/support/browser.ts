// People using the site in a browser, and links uploaded as the command-line tool does it. All invented.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { shareId } from "../../lib/http.ts";
import { address, newToken, type Site, upload } from "./site.ts";

/** Everything that must never be in a log. The last test in each file looks for it. */
export const secrets: string[] = [];
export const invented = () => ({ id: randomBytes(5).readUInt32BE() + 1, name: `test-${randomBytes(5).toString("hex")}` });
/** The site that people visit unless a test says otherwise. */
let site: Site;
export const visit = (on: Site) => { site = on; };
type Init = { body?: unknown; headers?: Record<string, string>; on?: Site };

/** A browser: it keeps cookies, says where it is, and has its own address. */
export function browser() {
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
export async function share(prompts = 5, { edit = newToken(), on = site } = {}) {
  const reply = await fetch(`${on.url}/api/shares/${shareId(edit)}`, { method: "PUT", body: JSON.stringify(upload(prompts)),
    headers: { "x-forwarded-for": address(), authorization: `Bearer ${edit}` } });
  const data = await reply.json(), token: string = data.claim_url?.split("#")[1];
  if (token) secrets.push(token);
  return { id: shareId(edit), edit, token, data };
}
export const refused = (reply: { status: number; data: any }, status: number, what = "") => {
  assert.equal(reply.status, status, `${what} ${JSON.stringify(reply.data)}`);
  assert.deepEqual([Object.keys(reply.data), typeof reply.data.error], [["error"], "string"], what);
};
