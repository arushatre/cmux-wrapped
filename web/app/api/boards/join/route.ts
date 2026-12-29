import { attempt, deadInvite } from "../../../../lib/boards.ts";
import { rpc } from "../../../../lib/db.ts";
import { hashToken, isToken, json, Refusal, route, siteUrl } from "../../../../lib/http.ts";

/** Joins the board an invite is for. Safe to repeat. */
export const POST = route(async (request) => {
  const { person, fields: { token } } = await attempt(request, "token");
  if (!isToken(token)) throw deadInvite();
  const { status, board_id } = await rpc("join_board", { p_invite_hash: hashToken(token), p_profile_id: person.id });
  if (status === "full") throw new Refusal(409, "This board is full. It has 50 people, which is the most.");
  if (status !== "joined") throw deadInvite();
  return json({ url: siteUrl(`/boards/${board_id}`) });
});
