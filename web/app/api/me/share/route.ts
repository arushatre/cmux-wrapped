import { mayWrite } from "../../../../lib/auth.ts";
import { clearShare, saved } from "../../../../lib/cache.ts";
import { db } from "../../../../lib/db.ts";
import { route } from "../../../../lib/http.ts";

/** Deletes the link attached to the account, for a lost Mac. The profile and friend boards stay. Safe to repeat. */
export const DELETE = route(async (request) => {
  const { id } = await mayWrite(request);
  const [link] = await db("GET", `shares?profile_id=eq.${id}&select=id`);
  // As for the command-line tool, the row goes first. Otherwise a visit in between would store the page again.
  if (link) await db("DELETE", `shares?id=eq.${link.id}&profile_id=eq.${id}`);
  return saved(link ? clearShare(link.id) : Promise.resolve(),
    "Your link is deleted, but stored copies couldn't be cleared. The page may still open until the site rechecks it, on a visit an hour or more later.");
});
