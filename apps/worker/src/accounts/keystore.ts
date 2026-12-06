import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG } from "../config.js";

/**
 * Encrypted-at-rest key storage (AES-256-GCM, scrypt-derived key).
 * Keys are only decrypted in memory by the live executor. Never logged, never sent to the dashboard,
 * never pasted into an AI chat.
 */
interface Entry { salt: string; iv: string; tag: string; ct: string }
const file = () => join(CONFIG.dataDir, "keystore.json");

function load(): Record<string, Entry> {
  return existsSync(file()) ? JSON.parse(readFileSync(file(), "utf8")) : {};
}

export function putKey(walletLabel: string, secret: string, passphrase: string) {
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = scryptSync(passphrase, salt, 32);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(secret, "utf8"), c.final()]);
  const all = load();
  all[walletLabel] = { salt: salt.toString("hex"), iv: iv.toString("hex"), tag: c.getAuthTag().toString("hex"), ct: ct.toString("hex") };
  mkdirSync(CONFIG.dataDir, { recursive: true });
  writeFileSync(file(), JSON.stringify(all, null, 2), { mode: 0o600 });
}

export function getKey(walletLabel: string, passphrase: string): string {
  const e = load()[walletLabel];
  if (!e) throw new Error(`no key stored for ${walletLabel}`);
  const key = scryptSync(passphrase, Buffer.from(e.salt, "hex"), 32);
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(e.iv, "hex"));
  d.setAuthTag(Buffer.from(e.tag, "hex"));
  return Buffer.concat([d.update(Buffer.from(e.ct, "hex")), d.final()]).toString("utf8");
}

export const hasKey = (walletLabel: string) => walletLabel in load();
