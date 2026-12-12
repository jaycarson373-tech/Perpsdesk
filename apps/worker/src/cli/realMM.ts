/**
 * REAL live market maker (testnet by default). See src/live/realMM.ts for what it does and its guards.
 *
 *   npm run real:mm -- --key real1          # key from the encrypted keystore (npm run keys:add -- real1), asks passphrase
 *   npm run real:mm                         # key from REAL_PRIVATE_KEY / REAL_KEYSTORE+REAL_KEY_ALIAS already in env
 *   npm run real:mm -- --env ..\..\.env.real   # load settings (not necessarily the key) from a file first
 *
 * REAL_ACCOUNT_ID defaults to auto: the account is looked up from the key's address.
 *
 * Wick catcher (copy of the 0x7198 testnet bot's method, at our size): REAL_MM_MODE=wick, REAL_MM_MARKETS=ETH-USDT-HL,
 * REAL_MM_BLOCKED=, REAL_OWN_ACCOUNTS=<your other REAL account ids>. It refuses any market where one of those accounts
 * has an order, a pending stop or a position, so it can never trade against them.
 *
 * Starts as a DRY RUN unless REAL_MM_LIVE=true. Stop: Ctrl+C, or create <DATA_DIR>/REAL_KILL. Both cancel all orders.
 */
import { existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { getKey, hasKey } from "../accounts/keystore.js";
import { runRealMM } from "../live/realMM.js";

const argv = process.argv.slice(2);
const arg = (k: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };

const envFile = arg("env");
if (envFile) {
  if (!existsSync(envFile)) { console.error(`no such env file: ${envFile}`); process.exit(1); }
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const label = arg("key");
if (label) {
  if (!hasKey(label)) { console.error(`no key "${label}" in the keystore; add it with: npm run keys:add -- ${label}`); process.exit(1); }
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const out = process.stdout.write.bind(process.stdout);
  out("Keystore passphrase: ");
  (process.stdout as unknown as { write: () => boolean }).write = () => true; // mute echo
  const pass = (await rl.question("")).trim();
  process.stdout.write = out;
  out("\n");
  rl.close();
  try { process.env.REAL_PRIVATE_KEY = getKey(label, pass); } catch { console.error("wrong passphrase or damaged keystore entry"); process.exit(1); }
}

runRealMM().catch((e) => { console.error(`real:mm stopped: ${(e as Error).message}`); process.exit(1); });
