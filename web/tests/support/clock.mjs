// Loaded before Next.js in the caching tests: moves the clock its cache reads ahead by the seconds in a file.
// TODAY, if it is set, is the date that our own code sees. The cache doesn't read that one.
import { readFileSync } from "node:fs";
import { mock } from "node:test";

const now = performance.now.bind(performance);
performance.now = () => now() + 1000 * Number(readFileSync(process.env.CLOCK_FILE, "utf8"));
if (process.env.TODAY) mock.timers.enable({ apis: ["Date"], now: Date.parse(process.env.TODAY) });
