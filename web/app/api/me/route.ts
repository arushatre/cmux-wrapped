import { cookie, deleteUser, mayWrite } from "../../../lib/auth.ts";
import { clearBoards, clearShare, saved } from "../../../lib/cache.ts";
import { db } from "../../../lib/db.ts";
import { readFields, Refusal, route } from "../../../lib/http.ts";

/** Goes on the public boards, or leaves them. */
export const PATCH = route(async (request) => {
  const { id } = await mayWrite(request), { public: listed } = await readFields(request, "public");
  if (typeof listed !== "boolean") throw new Refusal(400, "public must be true or false.");
  await db("PATCH", `profiles?id=eq.${id}`, { public: listed });
  return saved(clearBoards(), "That is saved, but the public boards may show the old list for up to five minutes.");
});

/** Deletes the account and everything with it. */
export const DELETE = route(async (request) => {
  const { id } = await mayWrite(request);
  // Read first, because afterwards nothing says which page to clear.
  const [link] = await db("GET", `shares?profile_id=eq.${id}&select=id`);
  await deleteUser(id);
  const reply = await saved(link ? clearShare(link.id) : clearBoards(),
    "Your account and its data are deleted, but stored copies couldn't be cleared. Your page may still open until the site rechecks it, on a visit an hour or more later.");
  reply.headers.append("Set-Cookie", cookie("session", "", 0));
  return reply;
});
