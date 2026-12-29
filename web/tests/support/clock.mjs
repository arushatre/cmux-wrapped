// Loaded before Next.js in the caching tests: moves the clock its cache reads ahead by the seconds in a file.
import { readFileSync } from "node:fs";

const now = performance.now.bind(performance);
performance.now = () => now() + 1000 * Number(readFileSync(process.env.CLOCK_FILE, "utf8"));
