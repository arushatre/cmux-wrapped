import { auth, cookie, readCookie } from "../../../lib/auth.ts";
import { checkOrigin, route } from "../../../lib/http.ts";

/** Signs out. The cookie goes even if Supabase can't be told, and there is no limit: nobody should be stuck signed in. */
export const POST = route(async (request) => {
  checkOrigin(request);
  const token = readCookie(request, "session");
  if (token) await auth("POST", "logout?scope=local", undefined, token).catch(() => {});
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store", "Set-Cookie": cookie("session", "", 0) } });
});
