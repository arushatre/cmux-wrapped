import { mayManage } from "../../../../lib/boards.ts";
import { db } from "../../../../lib/db.ts";
import { empty, route } from "../../../../lib/http.ts";

/** Deletes a friend board, for everyone on it. */
export const DELETE = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params, person = await mayManage(request, id);
  await db("DELETE", `friend_boards?id=eq.${id}&owner_id=eq.${person.id}`);
  return empty();
});
