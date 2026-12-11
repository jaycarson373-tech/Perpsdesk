import type { VenueId } from "./types.js";

const bool = (v: string | undefined, d = false) => (v === undefined ? d : v === "true" || v === "1");
const num = (v: string | undefined, d: number) => (v === undefined || v === "" ? d : Number(v));

/** Per-venue settings. Fees are fractions (0.0004 = 4 bps). */
export interface VenueConfig {
  id: VenueId;
  enabled: boolean;
  takerFee: number;
  makerFee: number;
  /**
   * Max accounts we run on this venue. Jay confirmed up to 10 wallets per person per venue (docs/BUILD_PLAN.md),
   * so the default is 10. Lower it per venue in Settings if a venue's rules say otherwise.
   */
  maxAccountsConfirmed: number;
  /** One of the live gates (see settings/apply.ts effectiveMode). Only ever set from Settings with a typed confirmation. */
  liveEnabled?: boolean;
}

export const VENUES: Record<VenueId, VenueConfig> = {
  hyperliquid: { id: "hyperliquid", enabled: true, takerFee: 0.00045, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_HYPERLIQUID, 10) },
  // trade.xyz = HIP-3 dex "xyz" on Hyperliquid (stocks, commodities, FX). 2x core fees, cut 90% in growth mode: 0.009% taker
  // / 0.003% maker. Verified 2026-12-10 via meta(dex:"xyz") growthMode + perpdexlist; adapter lists growth-mode markets only.
  tradexyz: { id: "tradexyz", enabled: true, takerFee: 0.00009, makerFee: 0.00003, maxAccountsConfirmed: num(process.env.MAX_ACCTS_TRADEXYZ, 10) },
  pacifica: { id: "pacifica", enabled: true, takerFee: 0.0004, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_PACIFICA, 10) },
  // Lighter fees verified live: taker_fee/maker_fee "0.0000" in /orderBookDetails. Pacifica verified: 0.0004 / 0.00015.
  lighter: { id: "lighter", enabled: true, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_LIGHTER, 10) },
  // Verified 2026-12-07: Paradex API-order fees from /v1/markets fee_config. Extended + Backpack fees are NOT published by API — verify.
  extended: { id: "extended", enabled: true, takerFee: 0.00025, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_EXTENDED, 10) },
  paradex: { id: "paradex", enabled: true, takerFee: 0.0002, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_PARADEX, 10) },
  backpack: { id: "backpack", enabled: true, takerFee: 0.0005, makerFee: 0.0002, maxAccountsConfirmed: num(process.env.MAX_ACCTS_BACKPACK, 10) },
  // No public API wired yet — tracked for points, traded manually until adapters exist.
  variational: { id: "variational", enabled: false, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_VARIATIONAL, 10) },
  // REAL mainnet beta, verified 2026-12-10 (docs + /markets fees): maker 0%, taker 0.019%. Adapter: venues/real.ts.
  real: { id: "real", enabled: true, takerFee: 0.00019, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_REAL, 10) },
  // RISEx (RISE chain), docs.risechain.com fees, tier 1 (<$5M 14d): taker 3 bps, maker 1 bp. Adapter: venues/risex.ts.
  risex: { id: "risex", enabled: true, takerFee: 0.0003, makerFee: 0.0001, maxAccountsConfirmed: num(process.env.MAX_ACCTS_RISEX, 10) },
  // TxFlow (own L1), feeTierInfo VIP0 verified 2026-12-10: maker 1.5 bps, taker 4.5 bps, no rebate. Adapter: venues/txflow.ts.
  txflow: { id: "txflow", enabled: true, takerFee: 0.00045, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_TXFLOW, 10) },
  // Phoenix perps (Solana), per-market fees verified 2026-12-10: taker 3.5 bps, maker 0.5 bps (FX 1/10). Adapter: venues/phoenix.ts.
  phoenix: { id: "phoenix", enabled: true, takerFee: 0.00035, makerFee: 0.00005, maxAccountsConfirmed: num(process.env.MAX_ACCTS_PHOENIX, 10) },
  // Arcus (dYdX x Robinhood, Robinhood Chain), /v1/feetiers verified 2026-12-10: base maker 1.5 bps, taker 4.5 bps. Adapter: venues/arcus.ts.
  arcus: { id: "arcus", enabled: true, takerFee: 0.00045, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_ARCUS, 10) },
  // Aster Pro perps, docs.asterdexcorp.com/trading/perpetuals/fees-and-specs/fees (read 2026-12-10): "Crypto - General" taker
  // 0.04%, maker 0 (VIP tiers lower the taker). RWA pairs 1.25 bps taker, "Group B" pairs 0.1% taker. Adapter: venues/aster.ts.
  aster: { id: "aster", enabled: true, takerFee: 0.0004, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_ASTER, 10) },
  // edgeX, verified 2026-12-10 via /api/v2/public/meta/getMetaData defaultTakerFeeRate 0.00045 / defaultMakerFeeRate 0.0004
  // on every contract, and /api/v2/public/vip/config/list (no-tier rows = those x (1 - staking discount)). Third-party
  // reviews quoting 0.038% taker / 0.012% maker are out of date. Adapter: venues/edgex.ts.
  edgex: { id: "edgex", enabled: true, takerFee: 0.00045, makerFee: 0.0004, maxAccountsConfirmed: num(process.env.MAX_ACCTS_EDGEX, 10) },
  // GRVT Level 1 (30d volume < $1M), help.grvt.io "How does Grvt's Fee Model work?" (read 2026-12-10): perps taker 0.045%,
  // maker -0.0001% (rebate). Adapter: venues/grvt.ts.
  grvt: { id: "grvt", enabled: true, takerFee: 0.00045, makerFee: -0.000001, maxAccountsConfirmed: num(process.env.MAX_ACCTS_GRVT, 10) },
  // Imperial (Solana), verified 2026-12-10 (docs + live quote feeBps 1.0): 1 bp per side, no maker/taker split. Adapter: venues/imperial.ts.
  imperial: { id: "imperial", enabled: true, takerFee: 0.0001, makerFee: 0.0001, maxAccountsConfirmed: num(process.env.MAX_ACCTS_IMPERIAL, 10) },
  // Lighter RH (Lighter on Robinhood Chain), verified 2026-12-10: Standard tier 0% / 0% (docs.lighter.xyz/developers/robinhood-chain/overview)
  // and taker_fee/maker_fee "0.0000" on every market in /orderBookDetails. Adapter: venues/lighter.ts createLighter().
  lighterrh: { id: "lighterrh", enabled: true, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_LIGHTERRH, 10) },
  // Ondo Perps, verified 2026-12-10: base tier (<$3M 14d) maker 0.02% / taker 0.05% (docs.ondoperps.xyz/fees) = makerFee/takerFee on
  // every market in /v1/perps/contracts. The 0.035% taker often quoted is Tier 3 ($75M+ 14d). Adapter: venues/ondo.ts.
  ondo: { id: "ondo", enabled: true, takerFee: 0.0005, makerFee: 0.0002, maxAccountsConfirmed: num(process.env.MAX_ACCTS_ONDO, 10) },
  // Nado (Ink), verified 2026-12-10: entry tier taker 3.5 bps / maker 1 bp (docs.nado.xyz/core/fees-and-rebates) = taker_fee_rate_x18 /
  // maker_fee_rate_x18 in gateway symbols (FX perps 0.7 / 0.2 bps). Adapter: venues/nado.ts.
  nado: { id: "nado", enabled: true, takerFee: 0.00035, makerFee: 0.0001, maxAccountsConfirmed: num(process.env.MAX_ACCTS_NADO, 10) },
  // Popdex: UNVERIFIED. No public docs or fee endpoint (fees only reach the app over the authed account socket). Taker 0.032% as
  // reported; maker unknown, set equal to taker to stay conservative. Adapter: venues/popdex.ts.
  popdex: { id: "popdex", enabled: true, takerFee: 0.00032, makerFee: 0.00032, maxAccountsConfirmed: num(process.env.MAX_ACCTS_POPDEX, 10) },
  // QFEX, checked 2026-12-11 (docs.qfex.com/qfex/fees.md): promo tier for life on 21 products for any account that has
  // deposited = 0 maker / 1.5 bp taker on equities (0.6 bp indices). The adapter lists only those 21 by default.
  qfex: { id: "qfex", enabled: true, takerFee: 0.00015, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_QFEX, 10) },
  // Entropy, HIP-3 dex "io": docs say growth mode 0.3 bp maker / 0.9 bp taker; Atoma's live preset lists 0.86 / 0.7 bp.
  // We use the higher of each so cost estimates stay conservative.
  entropy: { id: "entropy", enabled: true, takerFee: 0.00009, makerFee: 0.00007, maxAccountsConfirmed: num(process.env.MAX_ACCTS_ENTROPY, 10) },
};

/** Minutes a position must stay open before a voluntary close, per venue (Imperial: minHoldSecs 600 or the volume earns no points). */
export const VENUE_MIN_HOLD_MIN: Record<string, number> = { imperial: 10 };
export const minHoldMs = (...venues: string[]) => Math.max(0, ...venues.map((v) => VENUE_MIN_HOLD_MIN[v] ?? 0)) * 60_000;

export const CONFIG = {
  /** Mock market data generator (for local dev / sandbox). */
  mock: bool(process.env.MOCK, true),
  /** Master switch. Default false: every order goes to the paper executor. */
  liveTrading: bool(process.env.LIVE_TRADING, false),
  /** Second gate: even with LIVE_TRADING=true, live orders need DRY_RUN=false. */
  dryRun: bool(process.env.DRY_RUN, true),
  loopMs: num(process.env.LOOP_MS, 5000),
  port: num(process.env.PORT, 8787),
  dataDir: process.env.DATA_DIR ?? "./data",
  tradingViewSecret: process.env.TV_WEBHOOK_SECRET ?? "change-me",
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,

  risk: {
    maxNotionalPerAccountUsd: num(process.env.MAX_NOTIONAL_PER_ACCOUNT, 500),
    maxLeverage: num(process.env.MAX_LEVERAGE, 5),
    dailyLossLimitUsd: num(process.env.DAILY_LOSS_LIMIT, 100),
    weeklyFeeBudgetUsd: num(process.env.WEEKLY_FEE_BUDGET, 100),
  },

  /**
   * Points mode: hedged trades are allowed at a small expected cost when one leg sits on a venue we're farming.
   * Farming = volume + OI on that venue; the hedge on the other venue keeps us market-neutral.
   */
  points: {
    farmVenues: (process.env.FARM_VENUES ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    /** Max acceptable expected cost for a points trade, as APR on notional (0.10 = pay up to 10%/yr to farm). */
    maxCostApr: num(process.env.POINTS_MAX_COST_APR, 0.1),
    /** Max acceptable cost for a points spread-arb round trip, in bps. */
    maxCostBps: num(process.env.POINTS_MAX_COST_BPS, 3),
    /** Close and reopen hedged funding pairs after this many hours to generate volume (0 = never). */
    rotateHours: num(process.env.POINTS_ROTATE_HOURS, 0),
  },

  fundingArb: {
    /** Minimum net APR after fees to flag an opportunity. */
    minNetApr: num(process.env.FA_MIN_NET_APR, 0.1),
    /** Hours we assume we hold the position when amortizing entry/exit fees. */
    holdHours: num(process.env.FA_HOLD_HOURS, 72),
    /** Leg size used to measure book slippage when ranking. */
    legNotionalUsd: num(process.env.FA_LEG_NOTIONAL_USD, 150),
    /** Cross-venue mark gap above this = different contracts, never paired. */
    maxPriceGapPct: num(process.env.FA_MAX_PRICE_GAP, 0.02),
    maxPairs: num(process.env.FA_MAX_PAIRS, 10),
    compound: (process.env.FA_COMPOUND === "off" ? "off" : "on") as "on" | "off",
    allocPct: num(process.env.FA_ALLOC_PCT, 0.9),
    maxOiSharePct: num(process.env.FA_MAX_OI_SHARE, 0.02),
    minVolume24hUsd: num(process.env.FA_MIN_VOL_24H, 100_000),
    /** Each leg needs this much open interest for a profit trade: thin markets spike and can't be exited. */
    minLegOiUsd: num(process.env.FA_MIN_LEG_OI, 250_000),
    /** Profit trades need our own funding history on both legs for at least this many of the last 24h. */
    minHistoryHours: num(process.env.FA_MIN_HISTORY_H, 6),
    /** Without that history, rank on this share of the snapshot (spikes fade). */
    noHistoryHaircut: num(process.env.FA_NO_HISTORY_HAIRCUT, 0.4),
    /** Fees + spread must be earned back within this many hours. */
    maxBreakevenHours: num(process.env.FA_MAX_BREAKEVEN_H, 48),
    // Backtest 2026-12-10 (7d, 13 venues): 6h beat 2h; 0h (exit on first negative hour) lost 52% APR to churn.
    exitAfterHours: num(process.env.FA_EXIT_AFTER_HOURS, 6),
  },

  /** Hedged volume (strategies/hedgedVolume.ts): long one venue, short another, hold, close, repeat. */
  hedgedVolume: {
    /** Coins checked per tick (listed on 2+ hedged-volume venues, most liquid first); each costs one book per venue. */
    maxSymbols: num(process.env.HV_MAX_SYMBOLS, 8),
    /** A resting maker leg that hasn't filled after this many minutes is cancelled (open) or crossed (close). */
    pendingTimeoutMin: num(process.env.HV_PENDING_TIMEOUT_MIN, 10),
    minVolume24hUsd: num(process.env.HV_MIN_VOL_24H, 250_000),
  },
  spreadArb: {
    minNetBps: num(process.env.SA_MIN_NET_BPS, 3),
    closeAtBps: num(process.env.SA_CLOSE_AT_BPS, 1),
    maxHoldMinutes: num(process.env.SA_MAX_HOLD_MIN, 60),
  },

  marketMaking: {
    halfSpreadBps: num(process.env.MM_HALF_SPREAD_BPS, 4),
    inventorySkewBps: num(process.env.MM_SKEW_BPS, 6),
    fsvoBiasBps: num(process.env.MM_FSVO_BIAS_BPS, 3),
  },

  fsvo: {
    timeframes: ["1m", "3m", "5m", "15m", "30m", "45m", "1h", "2h", "3h", "4h"] as const,
    /** Signals older than this many bars of their own timeframe are treated as stale. */
    staleBars: 3,
    /** Ten coins (all on every grid100 venue; DOGE missing on REAL) so each venue's 5 FSVO accounts and 2 market makers each get their own. */
    symbols: (process.env.FSVO_SYMBOLS ?? "BTC,ETH,SOL,HYPE,XRP,BNB,ENA,ZEC,NEAR,DOGE").split(",").map((x) => x.trim().toUpperCase()).filter(Boolean),
    /** Where signals come from: the built-in FSVZO on Hyperliquid candles, TradingView webhooks, or both. */
    source: (process.env.FSVO_SOURCE ?? "code") as FsvoSource,
    /** "dot": perpbot's state colours (overbought counts as red). "line": rising = long, falling = short. */
    colour: (process.env.FSVO_COLOUR ?? "dot") as FsvoColour,
  },

  desk: {
    maxBookSymbols: num(process.env.MAX_BOOK_SYMBOLS, 10),
  },

  /** Weekly optimiser (optimizer/optimizer.ts). Point value lets points count toward the score; 0 = PnL only. */
  optimizer: {
    pointValueUsd: num(process.env.OPT_POINT_VALUE_USD, 0),
    everyDays: num(process.env.OPTIMIZE_EVERY_DAYS, 7),
    autoApply: (bool(process.env.AUTO_OPTIMIZE, false) ? "on" : "off") as "on" | "off",
  },
};

export type Timeframe = (typeof CONFIG.fsvo.timeframes)[number];
export type FsvoSource = "code" | "webhook" | "both";
export type FsvoColour = "dot" | "line";
