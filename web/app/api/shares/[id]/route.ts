import { randomBytes } from "node:crypto";
import { boardsOpen } from "../../../../lib/boards.ts";
import { clearShare } from "../../../../lib/cache.ts";
import { db, rpc } from "../../../../lib/db.ts";
import { bearer, checkOwner, hashToken, json, readJson, Refusal, route, siteUrl } from "../../../../lib/http.ts";
import { limit } from "../../../../lib/limit.ts";
import { checkUpload } from "../../../../lib/upload.ts";

type Context = { params: Promise<{ id: string }> };

/** The link's id and the hash of its edit token, once they are known to belong together. */
async function owner(request: Request, { params }: Context) {
  const { id } = await params, token = bearer(request);
  checkOwner(id, token);
  await limit(request, "write", 30);
  return { id, editHash: hashToken(token) };
}

/** Creates or updates a link. */
export const PUT = route(async (request, context: Context) => {
  const { id, editHash } = await owner(request, context);
  const payload = checkUpload(await readJson(request));
  const claim = randomBytes(32).toString("base64url");
  const reply = { url: siteUrl(`/s/${id}`), claim_url: siteUrl(`/claim#${claim}`) };
  const status = await rpc("save_share", { p_id: id, p_edit_hash: editHash, p_payload: payload, p_claim_hash: hashToken(claim) });
  if (status === "forbidden") throw new Refusal(403, "That edit token is for a different link.");
  await clearShare(id);
  return json(status === "unclaimed" && boardsOpen() ? reply : { url: reply.url });
});

/** Deletes a link. Safe to repeat: if it is already gone, this clears the cache again. */
export const DELETE = route(async (request, context: Context) => {
  const { id, editHash } = await owner(request, context);
  // The row goes first. Otherwise a visit in between would store the page again.
  await db("DELETE", `shares?id=eq.${id}&edit_hash=eq.${editHash}`);
  await clearShare(id);
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
});
