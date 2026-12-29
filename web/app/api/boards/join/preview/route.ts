import { attempt, deadInvite } from "../../../../../lib/boards.ts";
import { rpc } from "../../../../../lib/db.ts";
import { hashToken, isToken, json, route, siteUrl } from "../../../../../lib/http.ts";

/** Whose board an invite is for. Changes nothing, so it can be asked again. The address only comes for somebody who is on it already. */
export const POST = route(async (request) => {
  const { person, fields: { token } } = await attempt(request, "token");
  const found = isToken(token) ? await rpc("preview_invite", { p_invite_hash: hashToken(token), p_profile_id: person.id }) : null;
  if (!found) throw deadInvite();
  return json({ name: found.name, members: found.members, url: found.id && siteUrl(`/boards/${found.id}`) });
});
