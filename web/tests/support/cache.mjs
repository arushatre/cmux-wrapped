// Stands in for Vercel's cache in the server tests: loaded before Next.js, which then uses it in place of its own.
import { appendFileSync, existsSync } from "node:fs";

const folder = process.env.CACHE_FOLDER;
globalThis[Symbol.for("@next/cache-handlers")] = { FetchCache: class {
  async get() { return null; }
  async set() {}
  resetRequestCache() {}
  async revalidateTag(tags) {
    if (existsSync(`${folder}/broken`)) throw new Error("the cache is down");
    appendFileSync(`${folder}/cleared`, [tags].flat().map((tag) => `${tag}\n`).join(""));
  }
} };
