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
   * Max accounts we run on this venue. Defaults to 1 on purpose:
   * raise it ONLY after confirming the venue's multi-account / sybil rules in writing.
   */
  maxAccountsConfirmed: number;
}

export const VENUES: Record<VenueId, VenueConfig> = {
  hyperliquid: { id: "hyperliquid", enabled: true, takerFee: 0.00045, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_HYPERLIQUID, 1) },
  pacifica: { id: "pacifica", enabled: true, takerFee: 0.0004, makerFee: 0.00015, maxAccountsConfirmed: num(process.env.MAX_ACCTS_PACIFICA, 1) },
  // Lighter fees verified live: taker_fee/maker_fee "0.0000" in /orderBookDetails. Pacifica verified: 0.0004 / 0.00015.
  lighter: { id: "lighter", enabled: true, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_LIGHTER, 1) },
  // Verified 2026-12-07: Paradex API-order fees from /v1/markets fee_config. Extended + Backpack fees are NOT published by API — verify.
  extended: { id: "extended", enabled: true, takerFee: 0.00025, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_EXTENDED, 1) },
  paradex: { id: "paradex", enabled: true, takerFee: 0.0002, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_PARADEX, 1) },
  backpack: { id: "backpack", enabled: true, takerFee: 0.0005, makerFee: 0.0002, maxAccountsConfirmed: num(process.env.MAX_ACCTS_BACKPACK, 1) },
  // No public API wired yet — tracked for points, traded manually until adapters exist.
  variational: { id: "variational", enabled: false, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_VARIATIONAL, 1) },
  real: { id: "real", enabled: false, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_REAL, 1) },
  imperial: { id: "imperial", enabled: false, takerFee: 0, makerFee: 0, maxAccountsConfirmed: num(process.env.MAX_ACCTS_IMPERIAL, 1) },
};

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
    minNetApr: num(process.env.FA_MIN_NET_APR, 0.15),
    /** Hours we assume we hold the position when amortizing entry/exit fees. */
    holdHours: num(process.env.FA_HOLD_HOURS, 72),
  },

  spreadArb: {
    minNetBps: num(process.env.SA_MIN_NET_BPS, 3),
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
  },
};

export type Timeframe = (typeof CONFIG.fsvo.timeframes)[number];
