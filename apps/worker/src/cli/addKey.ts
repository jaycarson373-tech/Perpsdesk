import { createInterface } from "node:readline/promises";
import { putKey } from "../accounts/keystore.js";

// Usage: npm run keys:add -- w03
// Prompts for the key and passphrase locally; nothing is echoed or logged.
const label = process.argv[2];
if (!label) { console.error("usage: keys:add <walletLabel>"); process.exit(1); }

const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const out = process.stdout.write.bind(process.stdout);
const ask = async (q: string) => {
  out(q);
  (process.stdout as unknown as { write: () => boolean }).write = () => true; // mute echo
  const a = await rl.question("");
  process.stdout.write = out;
  out("\n");
  return a.trim();
};
const secret = await ask(`Private key for ${label}: `);
const pass = await ask("Keystore passphrase: ");
putKey(label, secret, pass);
rl.close();
console.log(`Stored encrypted key for ${label}.`);
