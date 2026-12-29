// Clearing what the site has stored about links and boards. See docs/ARCHITECTURE.md, section 8.
import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { executeRevalidates } from "next/dist/server/revalidation-utils";
import { json, report } from "./http.ts";

/** The tag on the stored upload behind a link's page and image. */
export const shareTag = (id: string) => `share:${id}`;

/** The tag on the stored rows of every public board. */
export const BOARDS_TAG = "boards";

/** Clears a link's upload, page and image, and the boards it may be on. Call it after the database has changed. Throws if clearing fails. */
export function clearShare(id: string): Promise<void> {
  revalidateTag(shareTag(id), { expire: 0 });
  revalidatePath(`/s/${id}`);
  revalidatePath(`/s/${id}/opengraph-image`);
  return clearBoards();
}

/** Clears the public boards. Call it after someone joins or leaves them. Throws if clearing fails. */
export async function clearBoards(): Promise<void> {
  revalidateTag(BOARDS_TAG, { expire: 0 });
  // Left alone, Next.js clears while the reply is already on its way, so a failure would look like a success.
  // No public function waits for it. These internals can move in an upgrade, and tests/server.test.ts fails if they do.
  const store = workAsyncStorage.getStore()!, cleared = executeRevalidates(store);
  store.pendingRevalidatedTags = [];
  await cleared;
}

/** The reply to a change that is already saved: 204, or `error` if the stored copies couldn't be cleared.
 *  That gets a status nothing else here uses, so that the page doesn't take it for a change that failed. */
export async function saved(clearing: Promise<void>, error: string): Promise<Response> {
  try {
    await clearing;
  } catch (failure) {
    report(failure);
    return json({ error }, 424);
  }
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
