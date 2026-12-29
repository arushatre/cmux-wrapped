// Reading a link's upload, so that visited links survive an outage. See docs/ARCHITECTURE.md, section 8.
import "server-only";
import { unstable_cache } from "next/cache";
import { shareTag } from "./cache.ts";
import { db } from "./db.ts";
import { hashToken, isId } from "./http.ts";

/** The upload behind a link, or null if there is certainly none. Throws if the database didn't answer. */
export async function readShare(id: string): Promise<any> {
  if (!isId(id)) return null;
  let gone = false;
  const read = async () => {
    const [row] = await db("GET", `shares?id=eq.${id}&select=payload`);
    if (row) return row.payload;
    gone = true;
    throw new Error("no such link"); // Whatever is returned gets stored, and a missing row must not be.
  };
  try {
    // Next.js puts the function's source in the key, and compiled source changes between builds. A bound function has none,
    // so a new deployment finds the old entries. When a recheck fails, Next.js hands back the old copy instead of throwing,
    // and logs the key: the id is hashed there, because whoever has it can open the link.
    const upload = await unstable_cache(read.bind(null), ["upload", hashToken(id)], { tags: [shareTag(id)], revalidate: 3600 })();
    return gone ? null : upload;
  } catch (error) {
    if (gone) return null;
    throw error;
  }
}
