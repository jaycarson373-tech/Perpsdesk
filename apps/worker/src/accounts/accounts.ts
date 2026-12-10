import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CONFIG, VENUES } from "../config.js";
import { MODES } from "../settings/schema.js";

export const Account = z.object({
  id: z.string(), // e.g. "w03-pacifica"
  wallet: z.string(), // wallet label, e.g. "w03" — never a key
  address: z.string().optional(), // public address
  venue: z.string(),
  strategy: z.enum(["funding_arb", "spread_arb", "market_making", "fsvo"]),
  variant: z.object({
    timeframe: z.string().optional(), // fsvo: "1m".."4h" | "confluence"
    orderStyle: z.enum(["market", "limit"]).default("market"),
    leverage: z.number().default(3),
    sizeUsd: z.number().default(50),
    /** market_making: per-account half spread, so the paper grid can test several against each other. */
    halfSpreadBps: z.number().positive().optional(),
    note: z.string().optional(),
  }),
  capitalUsd: z.number().default(100),
  enabled: z.boolean().default(true),
  /** Mode ladder position. Usually set per account from Settings (overrides), not here. */
  mode: z.enum(MODES).optional(),
});
export type Account = z.infer<typeof Account>;

export interface AccountStatus extends Account { active: boolean; blockedReason?: string }

const file = () => join(CONFIG.dataDir, "accounts.json");

export function loadAccounts(): Account[] {
  if (!existsSync(file())) return [];
  return z.array(Account).parse(JSON.parse(readFileSync(file(), "utf8")));
}

export function saveAccounts(accts: Account[]) {
  mkdirSync(CONFIG.dataDir, { recursive: true });
  writeFileSync(file(), JSON.stringify(accts, null, 2));
}

/**
 * Applies per-venue caps. Accounts beyond a venue's limit stay registered
 * (so points tracking still works) but are not traded by the bot.
 * `adapters` = venues the desk can actually fetch; omit to only check the venue's enabled flag.
 */
export function resolveActive(accts: Account[], adapters?: Set<string>): AccountStatus[] {
  const used = new Map<string, number>();
  return accts.map((a) => {
    const v = VENUES[a.venue];
    if (!a.enabled) return { ...a, active: false, blockedReason: "disabled" };
    if (a.mode === "off") return { ...a, active: false, blockedReason: "mode: off" };
    if (!v) return { ...a, active: false, blockedReason: "unknown venue" };
    if (adapters && !adapters.has(a.venue)) return { ...a, active: false, blockedReason: "no adapter yet (manual)" };
    if (!v.enabled) return { ...a, active: false, blockedReason: adapters ? "venue switched off in Settings" : "no adapter yet (manual)" };
    const n = (used.get(a.venue) ?? 0) + 1;
    if (n > v.maxAccountsConfirmed)
      return { ...a, active: false, blockedReason: `over venue cap (${v.maxAccountsConfirmed}); raise it in Settings > Venues` };
    used.set(a.venue, n);
    return { ...a, active: true };
  });
}

/** Venues where every fill is taker-style (Imperial matches against the Lighter + Hyperliquid books). */
const NO_MAKER = new Set(["imperial"]);
/** Half spreads the grid's market makers are split across. The REAL tape study had 2-5bp losing to adverse selection. */
const MM_SPREADS = [5, 12, 25];
const FSVO_VARIANTS = ["1m", "3m", "5m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "confluence"];

/**
 * Builds the wallets x venues grid. ~40% FSVO (cycling timeframes, alternating market/limit),
 * the rest split across funding arb, spread arb and market making.
 */
export function generateGrid(wallets: number, venues: string[], capitalUsd = 100): Account[] {
  const out: Account[] = [];
  let i = 0;
  for (let w = 1; w <= wallets; w++) {
    const wallet = `w${String(w).padStart(2, "0")}`;
    for (const [vi, venue] of venues.entries()) {
      // Rotate per venue so every venue runs every strategy (10 wallets -> 4 FSVO, 3 FA, 1 SA, 2 MM per venue).
      const slot = (w - 1 + vi) % 10;
      const picked = slot < 4 ? "fsvo" : slot < 7 ? "funding_arb" : slot < 8 ? "spread_arb" : "market_making";
      // No maker side on these venues (fills are priced off other books), so quoting there is meaningless.
      const strategy = picked === "market_making" && NO_MAKER.has(venue) ? "spread_arb" : picked;
      const variant: Account["variant"] =
        strategy === "fsvo"
          ? { timeframe: FSVO_VARIANTS[Math.floor(i / 10 * 4 + slot) % FSVO_VARIANTS.length], orderStyle: w % 2 ? "market" : "limit", leverage: 2 + (w % 3), sizeUsd: 50 }
          : strategy === "market_making"
            ? { orderStyle: "limit", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10, halfSpreadBps: MM_SPREADS[(slot - 8 + vi) % MM_SPREADS.length] }
            : { orderStyle: "market", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10 };
      out.push({ id: `${wallet}-${venue}`, wallet, venue, strategy, variant, capitalUsd, enabled: true });
      i++;
    }
  }
  return out;
}
