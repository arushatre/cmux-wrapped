import { mayManage, newInvite } from "../../../../../lib/boards.ts";
import { db } from "../../../../../lib/db.ts";
import { json, route } from "../../../../../lib/http.ts";

/** Makes a new invite link. The old one stops working, because only one hash is kept. */
export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params, person = await mayManage(request, id), { invite_url, hash } = newInvite();
  await db("PATCH", `friend_boards?id=eq.${id}&owner_id=eq.${person.id}`, { invite_hash: hash });
  return json({ invite_url });
});
