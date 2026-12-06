import { join } from "node:path";
import { CONFIG } from "../config.js";
import { FEEDS } from "./feeds.js";
import { TickWriter } from "./writer.js";

// Usage: npm run record -- --venues hyperliquid,pacifica,lighter --symbols BTC,ETH,SOL
// Writes to DATA_DIR/ticks/<venue>/<symbol>/<date>/<hour>.jsonl.gz. Run it 24/7 on a server close to the venues.
const arg = (k: string, d: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : d; };
const venues = arg("venues", "hyperliquid,pacifica,lighter").split(",") as (keyof typeof FEEDS)[];
const symbols = arg("symbols", "BTC,ETH,SOL").split(",").map((s) => s.toUpperCase());

const writer = new TickWriter(join(CONFIG.dataDir, "ticks"));
const feeds = venues.map((v) => {
  const F = FEEDS[v];
  if (!F) throw new Error(`unknown venue ${v}`);
  return new F(symbols, (t) => writer.write(t));
});

for (const f of feeds) {
  try { await f.prepare(); f.start(); console.log(`[recorder] ${f.venue}: ${symbols.join(",")}`); }
  catch (e) { console.error(`[recorder] ${f.venue} failed to start:`, e); }
}

setInterval(() => {
  const s = feeds.map((f) => `${f.venue} ${f.stats.connected ? "up" : "DOWN"} ticks=${f.stats.ticks} reconnects=${f.stats.reconnects} gap=${(f.stats.gapMs / 1000).toFixed(0)}s`).join(" | ");
  console.log(`[recorder] written=${writer.written} ${s}`);
}, 60_000);

const shutdown = () => { feeds.forEach((f) => f.stop()); writer.close(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
