// Rate limits by address, without storing the address.
import "server-only";
import { createHmac } from "node:crypto";
import { isIPv6 } from "node:net";
import { rpc } from "./db.ts";
import { Refusal } from "./http.ts";

/** One home or phone has a whole block of IPv6 addresses, so those count by their first half. */
export function network(ip: string): string {
  if (!isIPv6(ip) || ip.includes(".")) return ip.replace(/^::ffff:/i, "");
  const [head, tail] = ip.split("::").map((side) => (side ? side.split(":") : []));
  const groups = tail ? [...head, ...Array(8 - head.length - tail.length).fill("0"), ...tail] : head;
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":");
}

/** A keyed hash of the address and the day: it changes daily, and can't be reversed without the secret. */
export function addressKey(request: Request, now = new Date()): string {
  const secret = process.env.IP_HASH_SECRET;
  if (!secret || secret.length < 32) throw new Error("IP_HASH_SECRET must have at least 32 characters");
  // Vercel overwrites this header, so a visitor can't choose it. Without it, everyone shares one limit.
  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  return createHmac("sha256", secret).update(`${now.toISOString().slice(0, 10)}|${network(ip)}`).digest("hex");
}

/** Counts this request, and refuses it if the address has had `most` of this kind in the hour. */
export async function limit(request: Request, kind: string, most: number): Promise<void> {
  const allowed = await rpc("hit_rate_limit", { p_key: `${kind}:${addressKey(request)}`, p_window_seconds: 3600, p_limit: most });
  if (allowed !== true) throw new Refusal(429, "Too many requests. Try again in an hour.");
}
