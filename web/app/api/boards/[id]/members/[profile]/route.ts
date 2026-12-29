import { mayChange, notYours } from "../../../../../../lib/boards.ts";
import { rpc } from "../../../../../../lib/db.ts";
import { empty, isId, isUuid, route } from "../../../../../../lib/http.ts";

/** The owner removes someone, which also cancels the invite link, or a member leaves. The database decides who may. */
export const DELETE = route(async (request, { params }: { params: Promise<{ id: string; profile: string }> }) => {
  const { id, profile } = await params, person = await mayChange(request);
  if (!isId(id) || !isUuid(profile) || !await rpc("remove_member", { p_board_id: id, p_actor_id: person.id, p_member_id: profile })) throw notYours();
  return empty();
});
