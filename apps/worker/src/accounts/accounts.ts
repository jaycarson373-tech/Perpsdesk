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
    /** market_making: lean quotes against inventory by up to this many bps (overrides the global setting). */
    skewBps: z.number().min(0).optional(),
    /** market_making: shift quotes toward the FSVZO trend by up to this many bps at full confluence. */
    biasBps: z.number().min(0).optional(),
    /** market_making: "fixed" = mid +/- fixed spread; "as" = vol-scaled spread, microprice, inventory lean in sigmas. */
    mmModel: z.enum(["fixed", "as"]).optional(),
    /** market_making "as": inventory lean in sigmas at max inventory. */
    gamma: z.number().min(0).optional(),
    /** market_making "as": half spread in sigmas over the quote horizon. */
    volMult: z.number().positive().optional(),
    /** market_making "as": pull the side being run over by a fast move. */
    toxicity: z.boolean().optional(),
    /** fsvo: trailing stop, % from the best price since entry. After a stop, wait for the signal to change. */
    stopPct: z.number().positive().optional(),
    /** funding_arb: "maker" = rest post-only on the higher-fee leg and hedge on fill; "taker" = both legs at market. */
    entry: z.enum(["maker", "taker"]).optional(),
    /** fsvo: only hold a position while this higher timeframe's signal agrees; flat otherwise. */
    htf: z.string().optional(),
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
const MM_SPREADS = [12, 25];
/** 1m / 3m lost the most in run v3 (chopped up, fees on every flip); 45m / 3h / 4h never traded in 12h. */
const FSVO_VARIANTS = ["5m", "15m", "30m", "1h", "2h", "confluence"];
const TF_ORDER = ["1m", "3m", "5m", "15m", "30m", "45m", "1h", "2h", "3h", "4h"];

/**
 * Every distinct FSVO setup the grid tests: timeframe x higher-timeframe trend filter x trailing stop. Limit orders only
 * (cheaper fills; market vs limit was a wash in run v3 once the 3m outlier is excluded).
 */
export const FSVO_COMBOS: { timeframe: string; orderStyle: "market" | "limit"; htf?: string; stopPct?: number }[] = FSVO_VARIANTS.flatMap((timeframe) =>
  [undefined, "1h", "4h"]
    .filter((htf) => htf === undefined || (timeframe !== "confluence" && TF_ORDER.indexOf(htf) > TF_ORDER.indexOf(timeframe)))
    .flatMap((htf) => [undefined, 1.5].map((stopPct) => ({ timeframe, orderStyle: "limit" as const, htf, stopPct }))));

/**
 * Market-making setups. Two fixed-spread baselines (the best of the last run: 12bp and 25bp, skew 20, no bias) against
 * the vol-scaled "as" quoter across inventory lean (gamma), spread in sigmas (volMult) and the toxicity guard.
 * 5bp fixed and the trend bias both lost money in run v3 and are dropped.
 */
export const MM_COMBOS: { mmModel: "fixed" | "as"; halfSpreadBps?: number; skewBps?: number; biasBps?: number; gamma?: number; volMult?: number; toxicity?: boolean }[] = [
  ...MM_SPREADS.map((halfSpreadBps) => ({ mmModel: "fixed" as const, halfSpreadBps, skewBps: 20, biasBps: 0 })),
  ...[0.5, 2].flatMap((gamma) => [1, 2].flatMap((volMult) => [true, false].map((toxicity) => ({ mmModel: "as" as const, gamma, volMult, toxicity, biasBps: 0 })))),
  { mmModel: "as", gamma: 1, volMult: 1.5, toxicity: true, halfSpreadBps: 5, biasBps: 0 },
  { mmModel: "as", gamma: 1, volMult: 3, toxicity: true, biasBps: 0 },
];

/** Short label for scorecards: what makes this account's setup different. */
export function variantLabel(a: { strategy: string; variant: Partial<Account["variant"]> }): string {
  const v = a.variant;
  if (a.strategy === "fsvo") return `fsvo ${v.timeframe ?? "confluence"} ${v.orderStyle}${v.htf ? ` +${v.htf} filter` : ""}${v.stopPct ? ` stop${v.stopPct}%` : ""}`;
  if (a.strategy === "market_making" && v.mmModel === "as")
    return `mm as g${v.gamma ?? 1} v${v.volMult ?? 1.5}${v.toxicity === false ? "" : " tox"}${v.halfSpreadBps ? ` floor${v.halfSpreadBps}` : ""}`;
  if (a.strategy === "funding_arb") return `funding_arb ${v.entry ?? "taker"}`;
  if (a.strategy === "market_making") return `mm ${v.halfSpreadBps ?? "default"}bp${v.skewBps !== undefined ? ` skew${v.skewBps}` : ""}${v.biasBps !== undefined ? ` bias${v.biasBps}` : ""}`;
  return a.strategy;
}

/**
 * Builds the wallets x venues grid. ~40% FSVO (cycling timeframes, alternating market/limit),
 * the rest split across funding arb, spread arb and market making.
 */
export function generateGrid(wallets: number, venues: string[], capitalUsd = 100): Account[] {
  const out: Account[] = [];
  let i = 0, nf = 0, nm = 0;
  for (let w = 1; w <= wallets; w++) {
    const wallet = `w${String(w).padStart(2, "0")}`;
    for (const [vi, venue] of venues.entries()) {
      // Rotate per venue so every venue runs every strategy (10 wallets -> 4 FSVO, 3 FA, 1 SA, 2 MM per venue).
      const slot = (w - 1 + vi) % 10;
      const picked = slot < 4 ? "fsvo" : slot < 7 ? "funding_arb" : slot < 8 ? "spread_arb" : "market_making";
      // No maker side on these venues (fills are priced off other books), so quoting there is meaningless.
      const strategy = picked === "market_making" && NO_MAKER.has(venue) ? "spread_arb" : picked;
      const variant: Account["variant"] =
        // Each FSVO / MM account takes the next distinct setup, so the grid covers every combination before repeating.
        strategy === "fsvo"
          ? { ...FSVO_COMBOS[nf++ % FSVO_COMBOS.length], leverage: 2 + (w % 3), sizeUsd: 50 }
          : strategy === "market_making"
            ? { orderStyle: "limit", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10, ...MM_COMBOS[nm++ % MM_COMBOS.length] }
            : strategy === "funding_arb"
              // Half the funding-arb accounts enter maker-first (post-only leg, hedge on fill), half at market.
              ? { orderStyle: "market", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10, entry: w % 2 ? "maker" : "taker" }
              : { orderStyle: "market", leverage: 2 + (i % 4), sizeUsd: 40 + (i % 5) * 10 };
      out.push({ id: `${wallet}-${venue}`, wallet, venue, strategy, variant, capitalUsd, enabled: true });
      i++;
    }
  }
  return out;
}
