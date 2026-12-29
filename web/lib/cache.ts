// Clearing what the site has stored about a link. See docs/ARCHITECTURE.md, section 8.
import "server-only";
import { revalidatePath, revalidateTag } from "next/cache";
import { workAsyncStorage } from "next/dist/server/app-render/work-async-storage.external";
import { executeRevalidates } from "next/dist/server/revalidation-utils";

/** The tag on the stored upload behind a link's page and image. */
export const shareTag = (id: string) => `share:${id}`;

/** Clears a link's upload, page and image. Call it after the database has changed. Throws if clearing fails. */
export async function clearShare(id: string): Promise<void> {
  revalidateTag(shareTag(id), { expire: 0 });
  revalidatePath(`/s/${id}`);
  revalidatePath(`/s/${id}/opengraph-image`);
  // Left alone, Next.js clears while the reply is already on its way, so a failure would look like a success.
  // No public function waits for it. These internals can move in an upgrade, and tests/server.test.ts fails if they do.
  const store = workAsyncStorage.getStore()!, cleared = executeRevalidates(store);
  store.pendingRevalidatedTags = [];
  await cleared;
}
