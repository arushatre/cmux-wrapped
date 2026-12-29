// The only door to the database, using the secret key. "server-only" fails the build if browser code imports this.
import "server-only";

/** Carries a short code and nothing else: Postgres puts the refused values, such as token hashes, in its messages. */
export class DbError extends Error {
  readonly code: string;
  constructor(code: string) {
    super("the database call failed");
    this.name = "DbError";
    this.code = code;
  }
}

/** One call to Supabase's REST API. Returns the parsed reply, or null if it is empty. */
export async function db(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<any> {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new DbError("not-configured");
  let status: number, text: string;
  try {
    const reply = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: { apikey: SUPABASE_SECRET_KEY, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    [status, text] = [reply.status, await reply.text()];
  } catch {
    throw new DbError("unreachable");
  }
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new DbError(`http-${status}`);
  }
  // 502 to 504 mean that Postgres itself is down or full, whatever code comes along.
  if (status >= 300) throw new DbError((status < 502 || status > 504) && /^[A-Z0-9]{5,8}$/.test(data?.code) ? data.code : `http-${status}`);
  return data;
}

export const rpc = (name: string, args: Record<string, unknown>) => db("POST", `rpc/${name}`, args);
