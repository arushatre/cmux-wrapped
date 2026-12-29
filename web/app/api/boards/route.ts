import { randomBytes } from "node:crypto";
import { mayChange, newInvite } from "../../../lib/boards.ts";
import { rpc } from "../../../lib/db.ts";
import { json, Refusal, route, siteUrl } from "../../../lib/http.ts";

/** Creates a friend board. This reply is the only place its invite link is ever shown. */
export const POST = route(async (request) => {
  const person = await mayChange(request), id = randomBytes(9).toString("base64url"), { invite_url, hash } = newInvite();
  if (!await rpc("create_board", { p_id: id, p_owner_id: person.id, p_invite_hash: hash })) throw new Refusal(409, "You already own 10 boards, which is the most. Delete one to make another.");
  return json({ url: siteUrl(`/boards/${id}`), invite_url });
});
