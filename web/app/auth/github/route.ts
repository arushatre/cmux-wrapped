import { createHash, randomBytes } from "node:crypto";
import { cookie } from "../../../lib/auth.ts";
import { checkOrigin, json, readFields, Refusal, route, siteUrl } from "../../../lib/http.ts";

/** Starts a sign-in. Answers with an address instead of a redirect, because the security policy stops forms that lead to other sites. */
export const POST = route(async (request) => {
  checkOrigin(request);
  const { next } = await readFields(request, "next");
  if (typeof next !== "string" || !["/claim", "/join", "/account"].includes(next)) throw new Refusal(400, "Sign-in can't lead to that page.");
  const verifier = randomBytes(32).toString("base64url");
  const url = new URL("/auth/v1/authorize", process.env.SUPABASE_URL);
  url.search = new URLSearchParams({ provider: "github", redirect_to: siteUrl("/auth/callback"),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "s256" }).toString();
  const reply = json({ url: url.href });
  // The verifier is 43 characters and `next` starts with a slash, so they need nothing between them.
  reply.headers.append("Set-Cookie", cookie("signin", verifier + next, 600));
  return reply;
});
