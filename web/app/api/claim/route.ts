import { attempt, usedClaim } from "../../../lib/boards.ts";
import { clearBoards } from "../../../lib/cache.ts";
import { rpc } from "../../../lib/db.ts";
import { hashToken, isToken, json, Refusal, report, route, siteUrl } from "../../../lib/http.ts";

/** Attaches a link to the signed-in account. The token works once. */
export const POST = route(async (request) => {
  const { person, fields: { token, public: listed } } = await attempt(request, "token", "public");
  if (typeof listed !== "boolean") throw new Refusal(400, "public must be true or false.");
  const id = isToken(token) ? await rpc("claim_share", { p_claim_hash: hashToken(token), p_profile_id: person.id, p_public: listed }) : null;
  if (!id) throw usedClaim();
  await clearBoards().catch(report); // The token is spent, so an error here would look like a failed claim. The boards catch up within minutes.
  return json({ url: siteUrl(`/s/${id}`) });
});
