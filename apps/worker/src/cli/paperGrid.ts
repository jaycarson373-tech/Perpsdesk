/**
 * Creates the paper-run account grid in DATA_DIR, unless one exists.
 *   DATA_DIR=... npx tsx src/cli/paperGrid.ts [--capital 200] [--force] [--no-suite]  # grid100 (10 wallets x 10 venues) + 40-account RWA suite
 *   DATA_DIR=... npx tsx src/cli/paperGrid.ts --classic [--capital 150] [--wallets 10] [--force]
 * Paper only: accounts are labels (w01..w10), never keys.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../config.js";
import { generateGrid, generateGrid100, generateImperialSuite, generateRealMain, generateRwaSuite, GRID100_VENUES, RWA_SUITE_VENUES, saveAccounts } from "../accounts/accounts.js";
import { ADAPTER_IDS } from "../venues/index.js";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const file = join(CONFIG.dataDir, "accounts.json");
if (existsSync(file) && !argv.includes("--force")) {
  console.log(`${file} exists; keeping it (pass --force to regenerate)`);
} else {
  // Default: the 100-account desk (10 wallets x 10 venues, $200 each). --classic = the older wallets x every-venue grid.
  const g100 = !argv.includes("--classic");
  const cap = Number(arg("capital", "200"));
  // grid100 + the RWA / Robinhood hedged-volume suite (40 more accounts on Lighter RH, QFEX, Entropy, trade.xyz). --no-suite = grid100 only.
  const suite = g100 && !argv.includes("--no-suite") ? generateRwaSuite(cap) : [];
  // Plus the REAL main account (REAL maker + Lighter taker hedged volume, 2 accounts). --no-real-main to leave it out.
  const realMain = g100 && !argv.includes("--no-real-main") ? generateRealMain(cap) : [];
  // Imperial held-OI suite on w01-w05 (replaces those wallets' grid100 Imperial account). --no-imperial to keep grid100's.
  const imp = g100 && !argv.includes("--no-imperial") ? generateImperialSuite(cap) : [];
  const impIds = new Set(imp.map((a) => a.id));
  const g = g100 ? [...generateGrid100(cap).filter((a) => !impIds.has(a.id)), ...suite, ...realMain, ...imp] : generateGrid(Number(arg("wallets", "10")), ADAPTER_IDS, Number(arg("capital", "150")));
  saveAccounts(g);
  console.log(`wrote ${g.length} paper accounts across ${g100 ? GRID100_VENUES.length + (suite.length ? RWA_SUITE_VENUES.length : 0) : ADAPTER_IDS.length} venues to ${file}`);
}
