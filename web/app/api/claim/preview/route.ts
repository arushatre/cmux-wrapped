import { attempt, usedClaim } from "../../../../lib/boards.ts";
import { rpc } from "../../../../lib/db.ts";
import { hashToken, isToken, json, route } from "../../../../lib/http.ts";

/** What a claim would attach, and to whom. Changes nothing, so it can be asked again. */
export const POST = route(async (request) => {
  const { person, fields: { token } } = await attempt(request, "token");
  const found = isToken(token) ? await rpc("preview_claim", { p_claim_hash: hashToken(token), p_profile_id: person.id }) : null;
  if (!found) throw usedClaim();
  return json({ username: person.username, periods: found.periods, replaces: found.replaces });
});
