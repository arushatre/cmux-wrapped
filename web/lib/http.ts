// What every API route needs: reading requests safely, and answering in one shape.
import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { DbError } from "./db.ts";

export const MAX_BODY = 16 * 1024;

/** An expected "no". The message is shown to the user, so it says what to do. */
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

/** The reply to a change that has nothing to say. */
export const empty = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

/** Logs a failure, and says whether it is only that Supabase can't be reached. */
export function report(error: unknown): boolean {
  // Only a kind and a code. An error's message can quote the request, tokens included.
  const code = error instanceof DbError ? error.code : "unexpected";
  console.error("request failed", error instanceof Error ? error.constructor.name : typeof error, code);
  return code === "unreachable" || /^http-5/.test(code);
}

/** Wraps a route handler, so every failure has the same shape and gives nothing away. */
export function route<Args extends unknown[]>(handler: (request: Request, ...args: Args) => Promise<Response>) {
  return async (request: Request, ...args: Args): Promise<Response> => {
    try {
      return await handler(request, ...args);
    } catch (error) {
      if (error instanceof Refusal) return json({ error: error.message }, error.status);
      const down = report(error);
      return json({ error: down ? "The service can't be reached right now. Try again in a few minutes."
        : "Something went wrong on our side. Try again later." }, down ? 503 : 500);
    }
  };
}

/** The request's JSON object. Counts bytes as they arrive, so a false or missing Content-Length changes nothing. */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) {
    const reader = request.body.getReader();
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.byteLength;
      if (size > MAX_BODY) {
        reader.cancel().catch(() => {});
        throw new Refusal(413, "That is too large. The limit is 16 KB.");
      }
      chunks.push(part.value);
    }
  }
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new Refusal(400, "The request isn't valid JSON.");
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Refusal(400, "The request must be a JSON object.");
  return data as Record<string, unknown>;
}

/** The request's fields: all of these, and no others. */
export async function readFields(request: Request, ...names: string[]): Promise<Record<string, unknown>> {
  const data = await readJson(request);
  if (Object.keys(data).length !== names.length || !names.every((name) => Object.hasOwn(data, name)))
    throw new Refusal(400, `The request must have exactly these fields: ${names.join(", ")}.`);
  return data;
}

/** Tokens are 32 random bytes in base64url. The database only ever sees this hash. */
export const isToken = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** The edit token from "Authorization: Bearer ...". */
export function bearer(request: Request): string {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!isToken(token)) throw new Refusal(401, "The edit token is missing or damaged.");
  return token;
}

/** A link's id comes from its edit token. online.py has the same rule. */
export const shareId = (token: string) =>
  createHash("sha256").update(`cmux-wrapped-id:${token}`).digest("base64url").slice(0, 12);
export const isId = (value: string) => /^[A-Za-z0-9_-]{12}$/.test(value);
export const isUuid = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

/** Refuses a token that doesn't belong to this link, before any database work. */
export function checkOwner(id: string, token: string): void {
  if (!isId(id)) throw new Refusal(404, "There is no link with that address.");
  if (!timingSafeEqual(Buffer.from(shareId(token)), Buffer.from(id))) throw new Refusal(403, "That edit token is for a different link.");
}

/** An address on this site. Built from a setting, because the Host header is whatever the sender says. */
export function siteUrl(path: string): string {
  if (!process.env.SITE_URL) throw new Error("SITE_URL isn't set");
  return new URL(path, process.env.SITE_URL).href;
}

/** For writes that use the session cookie: the request must come from a page on this site. */
export function checkOrigin(request: Request): void {
  const origin = request.headers.get("origin"), host = request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin) || new URL(origin).host !== host) throw new Refusal(403, "Open the site and try again from there.");
}
