import { db } from "../../../lib/db.ts";
import { json } from "../../../lib/http.ts";

export const dynamic = "force-dynamic";

/** Called daily. Several real queries, because Supabase pauses free projects that see too few. */
export async function GET(): Promise<Response> {
  const yesterday = new Date(Date.now() - 86400_000).toISOString();
  try {
    await Promise.all([
      db("DELETE", `rate_limits?window_start=lt.${yesterday}`),
      ...["shares?select=id", "profiles?select=id", "leaderboard_entries?select=period", "friend_boards?select=id"]
        .map((query) => db("GET", `${query}&limit=1`)),
    ]);
    return json({ ok: true });
  } catch {
    return json({ error: "The database didn't answer." }, 503);
  }
}
