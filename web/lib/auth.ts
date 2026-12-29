// Sign-in with GitHub through Supabase Auth, on the server only. See docs/ARCHITECTURE.md, sections 4 and 9.
import "server-only";
import { db, DbError, supabase } from "./db.ts";
import { Refusal } from "./http.ts";

export type Person = { id: string; username: string; github_id: number; public: boolean };

/** One call to Supabase Auth, as a signed-in user if there is an access token. */
export const auth = (method: "GET" | "POST", path: string, body?: unknown, token?: string) =>
  supabase(method, `auth/v1/${path}`, process.env.SUPABASE_PUBLISHABLE_KEY, body, token);

/** A Set-Cookie line. "__Host-" makes browsers refuse the cookie from another subdomain or without HTTPS. */
export const cookie = (name: "signin" | "session", value: string, seconds: number) =>
  `__Host-${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;

/** A cookie's value, if it has only the characters ours have. Others could break the header it is sent on in. */
export const readCookie = (request: Request, name: "signin" | "session") =>
  new RegExp(`(?:^|; ?)__Host-${name}=([\\w./-]+)(?:;|$)`).exec(request.headers.get("cookie") ?? "")?.[1];

/** Who is signed in, or null. Asks Supabase every time, so a deleted account is out at once. Throws if it can't be reached.
 *  shortcut: no refresh token is kept, so a session lasts an hour and then takes one click. Add refreshing if people complain. */
export async function signedIn(request: Request): Promise<Person | null> {
  const token = readCookie(request, "session");
  if (!token) return null;
  let user;
  try {
    user = await auth("GET", "user", undefined, token);
  } catch (error) {
    if (error instanceof DbError && /^http-40[134]$/.test(error.code)) return null;
    throw error;
  }
  return (await db("GET", `profiles?id=eq.${user.id}&select=id,username,github_id,public`))[0] ?? null;
}

export async function mustBeSignedIn(request: Request): Promise<Person> {
  const person = await signedIn(request);
  if (!person) throw new Refusal(401, "Sign in with GitHub first.");
  return person;
}

/** Shown beside the username, which is why it needs no text of its own. */
export const avatar = (person: Person) => `https://avatars.githubusercontent.com/u/${person.github_id}?s=80&v=4`;
