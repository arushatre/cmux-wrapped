// Reading what is stored, a link's upload or a public board's rows, so that visited pages survive an outage. See docs/ARCHITECTURE.md, section 8.
import "server-only";
import { unstable_cache } from "next/cache";
import { BOARDS_TAG, shareTag } from "./cache.ts";
import { db, rpc } from "./db.ts";
import { hashToken, isId } from "./http.ts";
import type { Metric, Row } from "./standings.ts";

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

/** A public board's rows, at most five minutes old, or older while the database is down. Throws if it didn't answer and there is no copy.
 *  Unlike a missing link, an empty board is a real answer, so it is stored. Bound for the same reason as above. */
export function readBoard(period: string, metric: Metric): Promise<Row[]> {
  const read = (): Promise<Row[]> => rpc("top_entries", { p_period: period, p_metric: metric });
  return unstable_cache(read.bind(null), ["board", period, metric], { tags: [BOARDS_TAG], revalidate: 300 })();
}
