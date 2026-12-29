// What everything about leaderboards shares: the switch that turns them off, and the checks on secret links and friend boards.
import "server-only";
import { randomBytes } from "node:crypto";
import { mayWrite, mustBeSignedIn } from "./auth.ts";
import { db } from "./db.ts";
import { checkOrigin, hashToken, isId, readFields, Refusal, siteUrl } from "./http.ts";
import { limit } from "./limit.ts";
import { html, page } from "./page.ts";

export const boardsOpen = () => process.env.BOARDS_ENABLED === "1";

/** What every leaderboard page shows while they are off. */
export const closedPage = () => page({ title: "Leaderboards aren’t open", status: 404, body: html`<section class="row one"><div class="pane mar">
<h1>Leaderboards aren’t open.</h1>
<p>Your link works without them, so there is nothing you need to do.</p>
<p><a href="/account">Your account</a></p>
</div></section>` });

const mustBeOpen = () => {
  if (!boardsOpen()) throw new Refusal(404, "Leaderboards aren't open.");
};

export const usedClaim = () => new Refusal(410, "This claim link has already been used or has expired. Run cmux-wrapped share again for a new one.");
export const deadInvite = () => new Refusal(410, "This invite link doesn't work any more. Ask the board's owner for a new one.");

/** Someone trying a claim or invite token: who they are, and exactly the fields asked for. */
export async function attempt(request: Request, ...names: string[]) {
  mustBeOpen();
  checkOrigin(request);
  const person = await mustBeSignedIn(request);
  await limit(request, "attempt", 20);
  return { person, fields: await readFields(request, ...names) };
}

/** Someone changing friend boards. */
export function mayChange(request: Request) {
  mustBeOpen();
  return mayWrite(request);
}

/** The same answer whether the board is missing or somebody else's, so that nobody learns which boards exist. */
export const notYours = () => new Refusal(404, "That board or person isn't there any more, or isn't yours to change.");

/** Someone changing a board that they own. */
export async function mayManage(request: Request, id: string) {
  const person = await mayChange(request);
  if (!isId(id) || !(await db("GET", `friend_boards?id=eq.${id}&owner_id=eq.${person.id}&select=id`)).length) throw notYours();
  return person;
}

/** A new invite: the link, which is shown once, and its hash, which is all that is kept. */
export function newInvite() {
  const token = randomBytes(32).toString("base64url");
  return { invite_url: siteUrl(`/join#${token}`), hash: hashToken(token) };
}
