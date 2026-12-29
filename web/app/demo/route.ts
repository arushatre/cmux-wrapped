import { DEMO } from "../../lib/deck.ts";

export const dynamic = "force-static";
export const GET = () => new Response(DEMO, { headers: { "Content-Type": "text/html; charset=utf-8" } });
