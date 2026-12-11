import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { CONFIG, VENUES } from "../config.js";
import { MODES } from "../settings/schema.js";
import { FSVO_PICKS, type FsvoPick } from "./fsvoPicks.js";

export const Account = z.object({
  id: z.string(), // e.g. "w03-pacifica"
  wallet: z.string(), // wallet label, e.g. "w03" — never a key
  address: z.string().optional(), // public address
  venue: z.string(),
  strategy: z.enum(["funding_arb", "spread_arb", "market_making", "fsvo", "hedged_volume"]),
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
    /** fsvo (grid100): per-account indicator settings. Set = this account computes its own signal (fsvo/specSignals.ts). */
    colour: z.enum(["dot", "line"]).optional(),
    fsvoLength: z.number().int().positive().optional(),
    harmonics: z.number().int().positive().optional(),
    /** fsvo: a new direction must hold this many closed bars before acting. */
    confirm: z.number().int().positive().optional(),
    /** fsvo: shorts mean flat. */
    longOnly: z.boolean().optional(),
    /** funding_arb: this account only takes pairs at or above this net APR (0.2 = 20%). */
    minNetApr: z.number().optional(),
    /** funding_arb: exit once the spread has been against us this many hours (and the pair no longer qualifies). */
    exitAfterHours: z.number().positive().optional(),
    /** spread_arb: this account only takes gaps at or above this many bps net (negative = points mode, pays to farm). */
    minNetBps: z.number().optional(),
    /** spread_arb: close after this many minutes even if the gap hasn't converged. */
    maxHoldMin: z.number().positive().optional(),
    /** hedged_volume: "maker-taker" = one leg rests post-only, the other hedges at market on fill; "taker" = both at market. */
    hvStyle: z.enum(["taker", "maker-taker"]).optional(),
    /** hedged_volume: hold each hedged pair this many minutes, then close and go again. */
    holdMin: z.number().positive().optional(),
    /** hedged_volume: only trade pairs whose estimated cost is at or under this many $ per $1M of volume. */
    maxCostPer1m: z.number().optional(),
    /** Hedged-volume accounts only pair with same-wallet accounts in the same group (e.g. the REAL main + its Lighter hedge). */
    hvGroup: z.string().optional(),
    /** hedged_volume: "timer" = hold holdMin then roll; "basis" = only enter when the venue gap is stretched by minEdgeBps
     * over its normal, close when it's back to normal (holdMin is then the max hold). The Atoma model. */
    hvEntry: z.enum(["timer", "basis"]).optional(),
    minEdgeBps: z.number().optional(),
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
  // The cap is wallets per venue (venues allow up to N wallets per person); sub-accounts of a wallet share its slot.
  const used = new Map<string, Set<string>>();
  return accts.map((a) => {
    const v = VENUES[a.venue];
    if (!a.enabled) return { ...a, active: false, blockedReason: "disabled" };
    if (a.mode === "off") return { ...a, active: false, blockedReason: "mode: off" };
    if (!v) return { ...a, active: false, blockedReason: "unknown venue" };
    if (adapters && !adapters.has(a.venue)) return { ...a, active: false, blockedReason: "no adapter yet (manual)" };
    if (!v.enabled) return { ...a, active: false, blockedReason: adapters ? "venue switched off in Settings" : "no adapter yet (manual)" };
    const ws = used.get(a.venue) ?? used.set(a.venue, new Set()).get(a.venue)!;
    if (!ws.has(a.wallet) && ws.size + 1 > v.maxAccountsConfirmed)
      return { ...a, active: false, blockedReason: `over venue cap (${v.maxAccountsConfirmed}): that many wallets max; raise it in Settings > Venues` };
    ws.add(a.wallet);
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
  if (a.strategy === "fsvo" && v.colour)
    return `fsvo ${v.timeframe}${v.htf ? ` while ${v.htf}` : ""} ${v.colour} L${v.fsvoLength ?? 14}/H${v.harmonics ?? 4}${v.stopPct ? ` stop${v.stopPct}%` : ""}${(v.confirm ?? 1) > 1 ? ` confirm${v.confirm}` : ""}${v.longOnly ? " long-only" : ""}`;
  if (a.strategy === "funding_arb" && v.minNetApr !== undefined)
    return `funding_arb ${v.entry ?? "taker"} min${Math.round(v.minNetApr * 100)}% exit${v.exitAfterHours ?? 6}h lev${v.leverage}`;
  if (a.strategy === "hedged_volume" && v.hvEntry === "basis") return `hedged_volume basis ${v.hvStyle ?? "taker"} edge${v.minEdgeBps ?? 2}bp maxhold${v.holdMin ?? 240}m`;
  if (a.strategy === "hedged_volume") return `hedged_volume ${v.hvStyle ?? "maker-taker"} hold${v.holdMin ?? 60}m max$${v.maxCostPer1m ?? 30}/1M`;
  if (a.strategy === "spread_arb" && v.minNetBps !== undefined) return `spread_arb min${v.minNetBps}bp hold${v.maxHoldMin ?? 60}m`;
  if (a.strategy === "fsvo") return `fsvo ${v.timeframe ?? "confluence"} ${v.orderStyle}${v.htf ? ` +${v.htf} filter` : ""}${v.stopPct ? ` stop${v.stopPct}%` : ""}`;
  if (a.strategy === "market_making" && v.mmModel === "as")
    return `mm as g${v.gamma ?? 1} v${v.volMult ?? 1.5}${v.toxicity === false ? "" : " tox"}${v.halfSpreadBps ? ` floor${v.halfSpreadBps}` : ""}`;
  if (a.strategy === "funding_arb") return `funding_arb ${v.entry ?? "taker"}`;
  if (a.strategy === "market_making") return `mm ${v.halfSpreadBps ?? "default"}bp${v.skewBps !== undefined ? ` skew${v.skewBps}` : ""}${v.biasBps !== undefined ? ` bias${v.biasBps}` : ""}`;
  return a.strategy;
}

/** Which product suite an account belongs to (dashboard / ledger grouping). */
export const RWA_SUITE_VENUES = ["lighterrh", "qfex", "entropy", "tradexyz"];
export function suiteOf(a: { strategy: string; venue: string; variant?: { hvGroup?: string } }): string {
  if (a.variant?.hvGroup === REAL_MAIN_GROUP) return "REAL main (hedged volume)";
  if (a.variant?.hvGroup === IMPERIAL_GROUP) return "Imperial held-OI suite";
  if (a.strategy === "market_making") return "MM suite (Vesper-style)";
  if (a.strategy === "funding_arb") return "Funding suite (Atoma-style)";
  if (a.strategy === "hedged_volume") return RWA_SUITE_VENUES.includes(a.venue) || a.venue === "lighter" ? "RWA / Robinhood suite (hedged volume)" : "Hedged volume suite";
  if (a.strategy === "spread_arb") return "Spread arb";
  if (a.strategy === "fsvo") return "FSVO";
  return a.strategy;
}

/** 10 hedged-volume setups, one per wallet (all of a wallet's suite accounts share it, so a pair's setup is unambiguous). */
export const HV_VARIANTS: Partial<Account["variant"]>[] = [
  // Basis entry, market orders both legs, hedged on Lighter (what Atoma runs: it earns when the gap converges).
  { hvEntry: "basis", hvStyle: "taker", minEdgeBps: 2, holdMin: 240, maxCostPer1m: 60 },
  { hvEntry: "basis", hvStyle: "taker", minEdgeBps: 4, holdMin: 480, maxCostPer1m: 60 },
  { hvEntry: "basis", hvStyle: "taker", minEdgeBps: 1, holdMin: 60, maxCostPer1m: 60 },
  { hvEntry: "basis", hvStyle: "maker-taker", minEdgeBps: 2, holdMin: 240, maxCostPer1m: 60 },
  // Timer: hold, roll, repeat (max volume per $; costs more).
  { hvEntry: "timer", hvStyle: "maker-taker", holdMin: 60, maxCostPer1m: 25 },
  { hvEntry: "timer", hvStyle: "maker-taker", holdMin: 15, maxCostPer1m: 25 },
  { hvEntry: "timer", hvStyle: "maker-taker", holdMin: 240, maxCostPer1m: 25 },
  { hvEntry: "timer", hvStyle: "taker", holdMin: 60, maxCostPer1m: 60 },
  { hvEntry: "timer", hvStyle: "taker", holdMin: 15, maxCostPer1m: 100 },
  { hvEntry: "timer", hvStyle: "maker-taker", holdMin: 30, maxCostPer1m: 15 },
];

/**
 * The RWA / Robinhood suite (Atoma's pairs): 10 wallets x Lighter RH, QFEX, Entropy, trade.xyz + a Lighter sub-account
 * as the 0-fee hedge leg, all hedged volume (50 accounts).
 * Each wallet pairs its own accounts (QFEX vs Lighter RH, trade.xyz vs Lighter RH, Entropy vs Lighter RH, ...) on the
 * cheapest coin per $1M, long one venue and short the other, so price risk cancels and two of Jay's accounts never
 * hold opposite sides on the same venue.
 */
export function generateRwaSuite(capitalUsd = 200, wallets = 10, venues = RWA_SUITE_VENUES, lighterHedge = true): Account[] {
  const out: Account[] = [];
  for (let w = 1; w <= wallets; w++) {
    const wallet = `w${String(w).padStart(2, "0")}`;
    const v = HV_VARIANTS[(w - 1) % HV_VARIANTS.length];
    const variant = { orderStyle: "limit" as const, leverage: 2, sizeUsd: 100, ...v };
    for (const venue of venues) out.push({ id: `${wallet}-${venue}`, wallet, venue, strategy: "hedged_volume", variant, capitalUsd, enabled: true });
    // The hedge leg everyone uses: main Lighter, 0 / 0 fees. A sub-account of the wallet's Lighter account (the grid100
    // Lighter account keeps its own strategy), so it shares the wallet's venue slot.
    if (lighterHedge) out.push({ id: `${wallet}-lighter-hv`, wallet, venue: "lighter", strategy: "hedged_volume", variant, capitalUsd, enabled: true });
  }
  return out;
}

export const REAL_MAIN_GROUP = "real-main";

/**
 * REAL: one main account for now. REAL rests the maker leg (0 maker fee), Lighter takes the hedge (0 / 0), so the cost
 * is mostly Lighter's spread. Lives on wallet w01 next to the grid100 REAL account (same wallet, so the same venue slot);
 * its Lighter hedge is a sub-account. hvGroup keeps the pair to itself.
 */
export function generateRealMain(capitalUsd = 200, wallet = "w01"): Account[] {
  const variant = { orderStyle: "limit" as const, leverage: 2, sizeUsd: 100, hvEntry: "timer" as const, hvStyle: "maker-taker" as const, holdMin: 60, maxCostPer1m: 30, hvGroup: REAL_MAIN_GROUP };
  return [
    { id: `${wallet}-real-main`, wallet, venue: "real", strategy: "hedged_volume", variant, capitalUsd, enabled: true },
    { id: `${wallet}-lighter-real`, wallet, venue: "lighter", strategy: "hedged_volume", variant, capitalUsd, enabled: true },
  ];
}

export const IMPERIAL_GROUP = "imperial-oi";

/**
 * Imperial held-OI suite, from the public points leaderboard study (npm run points:imperial):
 *  - eligible volume is capped at 250x average OI per week, i.e. 35.7x per day;
 *  - size closed within 10 minutes earns nothing (open or close);
 *  - so hold a hedged position nearly all the time and roll it no faster than the cap pays for.
 * Rolling back-to-back with hold H gives 2 x 1440 / H x leg of Imperial volume a day against ~1 x leg of OI, so H >= 81 min
 * stays inside the cap. The 30-min arm deliberately runs over the cap: the points lab reads the cap off it.
 * Hedge leg: Lighter (0 / 0) on a sub-account. Replaces the grid100 Imperial account on wallets w01-w05; w06-w10 keep
 * funding / spread arb on Imperial as the comparison group.
 */
export const IMPERIAL_HV_VARIANTS: Partial<Account["variant"]>[] = [
  { hvEntry: "timer", hvStyle: "taker", holdMin: 90, maxCostPer1m: 120 },
  { hvEntry: "timer", hvStyle: "taker", holdMin: 120, maxCostPer1m: 120 },
  { hvEntry: "timer", hvStyle: "taker", holdMin: 240, maxCostPer1m: 120 },
  { hvEntry: "basis", hvStyle: "taker", minEdgeBps: 2, holdMin: 240, maxCostPer1m: 120 },
  { hvEntry: "timer", hvStyle: "taker", holdMin: 30, maxCostPer1m: 120 },
];

export function generateImperialSuite(capitalUsd = 200, wallets = IMPERIAL_HV_VARIANTS.length): Account[] {
  const out: Account[] = [];
  for (let w = 1; w <= wallets; w++) {
    const wallet = `w${String(w).padStart(2, "0")}`;
    const variant = { orderStyle: "market" as const, leverage: 3, sizeUsd: 100, ...IMPERIAL_HV_VARIANTS[(w - 1) % IMPERIAL_HV_VARIANTS.length], hvGroup: IMPERIAL_GROUP };
    out.push({ id: `${wallet}-imperial`, wallet, venue: "imperial", strategy: "hedged_volume", variant, capitalUsd, enabled: true });
    out.push({ id: `${wallet}-lighter-imp`, wallet, venue: "lighter", strategy: "hedged_volume", variant, capitalUsd, enabled: true });
  }
  return out;
}

/** Jay's priority venues with adapters (Variational has none yet): one account per wallet on each. */
export const GRID100_VENUES = ["imperial", "real", "pacifica", "txflow", "lighter", "hyperliquid", "nado", "risex", "popdex", "extended"];

/** 21 funding-arb setups: entry style x minimum net APR x how long we sit through a flipped spread, plus leverage. */
const FA100: Partial<Account["variant"]>[] = [
  ...(["maker", "taker"] as const).flatMap((entry) => [0.1, 0.2, 0.4, 0.8].flatMap((minNetApr) => [6, 24].map((exitAfterHours) => ({ entry, minNetApr, exitAfterHours, leverage: 3 })))),
  { entry: "maker", minNetApr: 0.2, exitAfterHours: 12, leverage: 2 },
  { entry: "maker", minNetApr: 0.2, exitAfterHours: 12, leverage: 5 },
  { entry: "taker", minNetApr: 0.2, exitAfterHours: 12, leverage: 2 },
  { entry: "taker", minNetApr: 0.2, exitAfterHours: 12, leverage: 5 },
  { entry: "maker", minNetApr: 0.05, exitAfterHours: 48, leverage: 3 },
];
/** 11 spread-arb setups: minimum net gap (negative = points mode) x max hold. */
const SA100: Partial<Account["variant"]>[] = [
  ...[-5, 0, 3, 6, 10].flatMap((minNetBps) => [30, 120].map((maxHoldMin) => ({ minNetBps, maxHoldMin }))),
  { minNetBps: 15, maxHoldMin: 240 },
];
/** 18 market makers: the 12 from run v4 plus 6 wider / slower "as" setups. */
const MM100 = [
  ...MM_COMBOS,
  ...[1, 2].flatMap((gamma) => [3, 4, 6].map((volMult) => ({ mmModel: "as" as const, gamma, volMult, toxicity: true, halfSpreadBps: 8, biasBps: 0 }))),
];

/**
 * The 100-account desk: 10 wallets x 10 venues, one account per wallet per venue, every account a different setup.
 * Per venue: 5 FSVO, 2 funding arb, 1 spread arb, 2 market makers (Imperial has no maker side: 5 FSVO, 3 FA, 2 SA).
 * Totals: 50 FSVO (fsvoPicks.ts), 21 funding arb, 11 spread arb, 18 market making.
 */
export function generateGrid100(capitalUsd = 200, venues = GRID100_VENUES, picks: FsvoPick[] = FSVO_PICKS): Account[] {
  const out: Account[] = [];
  let nf = 0, na = 0, ns = 0, nm = 0;
  for (const [vi, venue] of venues.entries()) {
    const plan = NO_MAKER.has(venue)
      ? ["fsvo", "fsvo", "fsvo", "fsvo", "fsvo", "funding_arb", "funding_arb", "funding_arb", "spread_arb", "spread_arb"]
      : ["fsvo", "fsvo", "fsvo", "fsvo", "fsvo", "funding_arb", "funding_arb", "spread_arb", "market_making", "market_making"];
    for (let w = 1; w <= 10; w++) {
      const wallet = `w${String(w).padStart(2, "0")}`;
      // Rotate so each wallet gets a mix of strategies across its 10 venues.
      const strategy = plan[(w - 1 + vi) % 10] as Account["strategy"];
      let variant: Account["variant"];
      if (strategy === "fsvo") {
        const p = picks[nf++ % picks.length];
        variant = { timeframe: p.tf, htf: p.htf, colour: p.colour, fsvoLength: p.length, harmonics: p.harmonics, stopPct: p.stopPct, confirm: p.confirm,
          longOnly: p.longOnly, orderStyle: "limit", leverage: 2, sizeUsd: 100, note: `${p.why}; backtest ${(p.bt.testMaker * 100).toFixed(1)}%/30d maker` };
      } else if (strategy === "funding_arb") variant = { orderStyle: "market", sizeUsd: 100, leverage: 3, ...FA100[na++ % FA100.length] };
      else if (strategy === "spread_arb") variant = { orderStyle: "market", sizeUsd: 100, leverage: 2, ...SA100[ns++ % SA100.length] };
      else variant = { orderStyle: "limit", leverage: 3, sizeUsd: 60, ...MM100[nm++ % MM100.length] };
      out.push({ id: `${wallet}-${venue}`, wallet, venue, strategy, variant, capitalUsd, enabled: true });
    }
  }
  return out;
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
