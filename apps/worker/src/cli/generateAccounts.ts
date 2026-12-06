import { existsSync } from "node:fs";
import { join } from "node:path";
import { generateGrid, saveAccounts } from "../accounts/accounts.js";
import { CONFIG, VENUES } from "../config.js";

// Usage: npm run accounts:generate -- --wallets 10 --venues hyperliquid,pacifica,lighter --capital 100 [--force]
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : undefined; };
const wallets = Number(arg("wallets") ?? 10);
const venues = (arg("venues") ?? Object.keys(VENUES).join(",")).split(",");
const capital = Number(arg("capital") ?? 100);

if (existsSync(join(CONFIG.dataDir, "accounts.json")) && !process.argv.includes("--force")) {
  console.error("data/accounts.json exists. Re-run with --force to overwrite.");
  process.exit(1);
}
const grid = generateGrid(wallets, venues, capital);
saveAccounts(grid);
const by = grid.reduce<Record<string, number>>((m, a) => ((m[a.strategy] = (m[a.strategy] ?? 0) + 1), m), {});
console.log(`Wrote ${grid.length} accounts (${wallets} wallets x ${venues.length} venues):`, by);
