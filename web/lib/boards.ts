// What everything about leaderboards shares: the switch that turns them off, and the checks on a secret link.
import "server-only";
import { mustBeSignedIn } from "./auth.ts";
import { checkOrigin, readFields, Refusal } from "./http.ts";
import { limit } from "./limit.ts";
import { html, page } from "./page.ts";

export const boardsOpen = () => process.env.BOARDS_ENABLED === "1";

/** What every leaderboard page shows while they are off. */
export const closedPage = () => page({ title: "Leaderboards aren’t open", status: 404, body: html`<section class="row one"><div class="pane mar">
<h1>Leaderboards aren’t open.</h1>
<p>Your link works without them, so there is nothing you need to do.</p>
<p><a href="/account">Your account</a></p>
</div></section>` });

export const usedClaim = () => new Refusal(410, "This claim link has already been used or has expired. Run cmux-wrapped share again for a new one.");

/** Someone trying a claim or invite token: who they are, and exactly the fields asked for. */
export async function attempt(request: Request, ...names: string[]) {
  if (!boardsOpen()) throw new Refusal(404, "Leaderboards aren't open.");
  checkOrigin(request);
  const person = await mustBeSignedIn(request);
  await limit(request, "attempt", 20);
  return { person, fields: await readFields(request, ...names) };
}
