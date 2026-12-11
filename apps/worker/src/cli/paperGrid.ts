/**
 * Creates the paper-run account grid in DATA_DIR (10 wallets x every venue with an adapter), unless one exists.
 *   DATA_DIR=... npx tsx src/cli/paperGrid.ts [--capital 150] [--wallets 10] [--force]
 * Paper only: accounts are labels (w01..w10), never keys.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../config.js";
import { generateGrid, saveAccounts } from "../accounts/accounts.js";
import { ADAPTER_IDS } from "../venues/index.js";

const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const file = join(CONFIG.dataDir, "accounts.json");
if (existsSync(file) && !argv.includes("--force")) {
  console.log(`${file} exists; keeping it (pass --force to regenerate)`);
} else {
  const g = generateGrid(Number(arg("wallets", "10")), ADAPTER_IDS, Number(arg("capital", "150")));
  saveAccounts(g);
  console.log(`wrote ${g.length} paper accounts across ${ADAPTER_IDS.length} venues to ${file}`);
}
