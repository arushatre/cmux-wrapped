import { auth, cookie, readCookie } from "../../../lib/auth.ts";
import { rpc } from "../../../lib/db.ts";
import { report } from "../../../lib/http.ts";
import { limit } from "../../../lib/limit.ts";

/** Trades GitHub's code for a session. Returns the session's cookie, or throws. */
async function session(code: string, verifier: string): Promise<string> {
  const { access_token: token, expires_in: seconds } = await auth("POST", "token?grant_type=pkce", { auth_code: code, code_verifier: verifier });
  const user = await auth("GET", "user", undefined, token);
  // Never user_metadata: signed-in users can edit it, and could name themselves after someone else.
  const [github, another] = user.identities?.filter((identity: { provider: string }) => identity.provider === "github") ?? [];
  // With two, nothing says which one just signed in.
  if (!github || another || !Number.isInteger(seconds)) throw new Error("not exactly one GitHub identity");
  const saved = await rpc("save_profile", { p_id: user.id, p_github_id: Number(github.id), p_username: github.identity_data.user_name });
  // Supabase may put a new GitHub account on an old user with the same email address. The profile isn't theirs.
  if (saved !== true) throw new Error("the profile belongs to another GitHub account");
  return cookie("session", token, seconds);
}

/** Where GitHub and Supabase send people back to. Only the browser that started the sign-in has the verifier. */
export async function GET(request: Request): Promise<Response> {
  const code = new URL(request.url).searchParams.get("code");
  const [, verifier, next] = /^([\w-]{43})(\/claim|\/join|\/account)$/.exec(readCookie(request, "signin") ?? "") ?? [];
  const headers = new Headers({ Location: "/account?signin=failed", "Cache-Control": "no-store" });
  headers.append("Set-Cookie", cookie("signin", "", 0));
  if (code && verifier) {
    try {
      // Supabase counts sign-ins by our server's address, so one visitor could use up everyone's.
      await limit(request, "signin", 20);
      headers.append("Set-Cookie", await session(code, verifier));
      headers.set("Location", next);
    } catch (error) {
      if (report(error)) headers.set("Location", "/account?signin=later");
    }
  }
  return new Response(null, { status: 303, headers });
}
