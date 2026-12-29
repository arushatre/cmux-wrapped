// The only door to Supabase, and to the database with the secret key. "server-only" fails the build if browser code imports this.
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

type Method = "GET" | "POST" | "PATCH" | "DELETE";

/** One call to Supabase, as a signed-in user if there is an access token. Returns the parsed reply, or null if it is empty. */
export async function supabase(method: Method, path: string, key?: string, body?: unknown, token?: string): Promise<any> {
  const { SUPABASE_URL } = process.env;
  if (!SUPABASE_URL || !key) throw new DbError("not-configured");
  let status: number, text: string;
  try {
    const reply = await fetch(`${SUPABASE_URL}/${path}`, {
      method, cache: "no-store", signal: AbortSignal.timeout(5000),
      headers: { apikey: key, "Content-Type": "application/json", Prefer: "return=minimal", ...(token && { Authorization: `Bearer ${token}` }) },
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

/** One call to the database's REST API. */
export const db = (method: Method, path: string, body?: unknown) => supabase(method, `rest/v1/${path}`, process.env.SUPABASE_SECRET_KEY, body);
export const rpc = (name: string, args: Record<string, unknown>) => db("POST", `rpc/${name}`, args);
