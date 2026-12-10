import { z } from "zod";

/**
 * The desk's typed config. Everything a strategy reads at runtime lives here, is edited on the dashboard's
 * Settings page, and is applied to the running desk without a restart (see settings/apply.ts).
 * Env vars only seed the defaults on first boot.
 */

export const MODES = ["off", "paper", "testnet", "live"] as const;
export type Mode = (typeof MODES)[number];
export const STRATEGY_IDS = ["funding_arb", "spread_arb", "market_making", "fsvo"] as const;
export const FSVO_VARIANTS = ["1m", "3m", "5m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "confluence"] as const;

const usd = (max: number) => z.number().finite().min(0).max(max);
const frac = (min: number, max: number) => z.number().finite().min(min).max(max);
const symbols = z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,15}$/, "symbols are tickers like BTC")).max(40);

export const VenueSettings = z.object({
  /** Fetch data and trade (paper) on this venue. */
  enabled: z.boolean(),
  /** Venue allowed to place live orders. One of five gates; see the mode ladder. Never set by a preset. */
  liveEnabled: z.boolean().default(false),
  /** Max accounts the desk runs on this venue. Jay confirmed up to 10 wallets per person per venue. */
  maxAccounts: z.number().int().min(0).max(10),
  takerFee: frac(-0.001, 0.01),
  makerFee: frac(-0.001, 0.01),
});
export type VenueSettings = z.infer<typeof VenueSettings>;

export const AccountOverride = z
  .object({
    mode: z.enum(MODES).optional(),
    enabled: z.boolean().optional(),
    strategy: z.enum(STRATEGY_IDS).optional(),
    sizeUsd: usd(100_000).optional(),
    leverage: z.number().finite().min(1).max(50).optional(),
    timeframe: z.enum(FSVO_VARIANTS).optional(),
    orderStyle: z.enum(["market", "limit"]).optional(),
    note: z.string().max(200).optional(),
  })
  .strict();
export type AccountOverride = z.infer<typeof AccountOverride>;

export const DeskSettings = z
  .object({
    risk: z.object({
      maxNotionalPerAccountUsd: usd(1_000_000),
      maxLeverage: z.number().finite().min(1).max(50),
      dailyLossLimitUsd: usd(1_000_000),
      weeklyFeeBudgetUsd: usd(1_000_000),
    }),
    fundingArb: z.object({
      minNetApr: frac(-1, 10),
      holdHours: z.number().finite().min(1).max(24 * 60),
      legNotionalUsd: usd(1_000_000),
      /** Cross-venue mark gap above this is treated as two different contracts (e.g. a redenominated token), never paired. */
      maxPriceGapPct: frac(0.001, 0.5),
      maxPairs: z.number().int().min(0).max(100),
      /** on = each pair is sized from the accounts' current equity, so profits compound into bigger legs. */
      compound: z.enum(["on", "off"]).default("on"),
      /** Share of the smaller account's equity (x leverage) put into each leg when compounding. */
      allocPct: frac(0.05, 1).default(0.9),
      /** Never be more than this share of either venue's open interest in that market. */
      maxOiSharePct: frac(0.001, 1).default(0.02),
      /** Skip markets that traded less than this in 24h (where the venue reports volume). */
      minVolume24hUsd: usd(1_000_000_000).default(100_000),
      /** Each leg needs this much open interest for a profit trade. */
      minLegOiUsd: usd(1_000_000_000).default(250_000),
      /** Profit trades need our own funding history on both legs for this many of the last 24h. */
      minHistoryHours: z.number().finite().min(0).max(24).default(12),
      /** Without that history, rank on this share of the snapshot. */
      noHistoryHaircut: frac(0, 1).default(0.4),
      /** Costs must be earned back within this many hours. */
      maxBreakevenHours: z.number().finite().min(1).max(24 * 30).default(24),
      /** Close only after the funding spread has been against us this long (and the pair no longer qualifies). Stops churn on noise. */
      exitAfterHours: z.number().finite().min(0).max(24 * 14).default(2),
    }),
    spreadArb: z.object({
      minNetBps: z.number().finite().min(-50).max(500),
      closeAtBps: z.number().finite().min(-50).max(500),
      maxHoldMinutes: z.number().finite().min(1).max(7 * 24 * 60),
    }),
    marketMaking: z.object({
      halfSpreadBps: z.number().finite().min(0.1).max(500),
      inventorySkewBps: z.number().finite().min(0).max(500),
      fsvoBiasBps: z.number().finite().min(0).max(500),
    }),
    points: z.object({
      farmVenues: z.array(z.string()).max(30),
      maxCostApr: frac(0, 5),
      maxCostBps: z.number().finite().min(0).max(100),
      rotateHours: z.number().finite().min(0).max(24 * 30),
    }),
    fsvo: z.object({
      symbols: symbols.min(1),
      staleBars: z.number().int().min(1).max(50),
      source: z.enum(["code", "webhook", "both"]).default("code"),
      colour: z.enum(["dot", "line"]).default("dot"),
    }),
    desk: z.object({
      maxBookSymbols: z.number().int().min(1).max(40),
    }),
    optimizer: z.object({
      pointValueUsd: usd(1_000_000),
      everyDays: z.number().int().min(1).max(60),
      autoApply: z.enum(["off", "on"]),
    }).default({ pointValueUsd: 0, everyDays: 7, autoApply: "off" }),
    venues: z.record(VenueSettings),
    accounts: z.record(AccountOverride).default({}),
  })
  .strict();
export type DeskSettings = z.infer<typeof DeskSettings>;

/** What the Settings page renders. The worker owns this list so the dashboard never needs a copy of the schema. */
export interface FieldDesc {
  path: string; // dotted path into DeskSettings
  section: string;
  label: string;
  kind: "number" | "list" | "venues" | "select";
  /** Choices for kind "select". */
  options?: string[];
  /** Display scale: value shown = stored * scale (e.g. 100 for percents). */
  scale?: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  help?: string;
}

export const FIELDS: FieldDesc[] = [
  { section: "Risk", path: "risk.maxNotionalPerAccountUsd", label: "Max notional per account", kind: "number", unit: "$", min: 0, step: 10 },
  { section: "Risk", path: "risk.maxLeverage", label: "Max leverage", kind: "number", unit: "x", min: 1, max: 50, step: 0.5, help: "Account leverage above this is clamped." },
  { section: "Risk", path: "risk.dailyLossLimitUsd", label: "Daily loss limit per account", kind: "number", unit: "$", min: 0, step: 5 },
  { section: "Risk", path: "risk.weeklyFeeBudgetUsd", label: "Desk weekly fee budget", kind: "number", unit: "$", min: 0, step: 5, help: "New positions stop once the desk has paid this much in fees this week." },

  { section: "Funding arb", path: "fundingArb.minNetApr", label: "Min net APR (profit trades)", kind: "number", scale: 100, unit: "%", step: 1, help: "After taker fees, spread and slippage, open and close, both legs." },
  { section: "Funding arb", path: "fundingArb.holdHours", label: "Hold horizon", kind: "number", unit: "h", min: 1, step: 1, help: "Fees are amortised over this many hours when computing net APR." },
  { section: "Funding arb", path: "fundingArb.legNotionalUsd", label: "Leg size for cost estimate", kind: "number", unit: "$", min: 0, step: 10, help: "Book slippage is measured at this size." },
  { section: "Funding arb", path: "fundingArb.maxPriceGapPct", label: "Max cross-venue price gap", kind: "number", scale: 100, unit: "%", step: 0.1, help: "Bigger gaps usually mean two different contracts (redenominated token, different underlying). Never paired." },
  { section: "Funding arb", path: "fundingArb.maxPairs", label: "Max open pairs", kind: "number", min: 0, step: 1 },
  { section: "Funding arb", path: "fundingArb.compound", label: "Compound", kind: "select", options: ["on", "off"], help: "on = legs sized from current equity x leverage x allocation, so profits roll into bigger positions. off = fixed per-account size." },
  { section: "Funding arb", path: "fundingArb.allocPct", label: "Allocation per leg", kind: "number", scale: 100, unit: "%", step: 5, help: "Share of the smaller account's equity used per leg (times leverage). Leave headroom for margin moves." },
  { section: "Funding arb", path: "fundingArb.maxOiSharePct", label: "Max share of open interest", kind: "number", scale: 100, unit: "%", step: 0.5, help: "Never hold more than this share of a market's OI on either venue: thin markets can't be exited cleanly." },
  { section: "Funding arb", path: "fundingArb.minVolume24hUsd", label: "Min 24h volume", kind: "number", unit: "$", min: 0, step: 5000 },
  { section: "Funding arb", path: "fundingArb.minLegOiUsd", label: "Min open interest per leg", kind: "number", unit: "$", min: 0, step: 50000, help: "Profit trades only. The big APRs on scanner sites are almost all on thin markets that spike and can't be exited." },
  { section: "Funding arb", path: "fundingArb.minHistoryHours", label: "Funding history needed", kind: "number", unit: "h", min: 0, max: 24, step: 1, help: "Profit trades need this many of the last 24h observed on both legs, so we rank on what actually paid, not one hour's spike." },
  { section: "Funding arb", path: "fundingArb.noHistoryHaircut", label: "Rank without history at", kind: "number", scale: 100, unit: "% of snapshot", step: 5 },
  { section: "Funding arb", path: "fundingArb.maxBreakevenHours", label: "Max breakeven", kind: "number", unit: "h", min: 1, step: 1, help: "Fees and spread must be paid back by funding within this long. Most spikes fade inside a day." },
  { section: "Funding arb", path: "fundingArb.exitAfterHours", label: "Exit after spread negative for", kind: "number", unit: "h", min: 0, step: 0.5, help: "Funding is noisy hour to hour. Only close once the spread has been against us this long and the pair no longer qualifies." },

  { section: "Spread arb", path: "spreadArb.minNetBps", label: "Min net spread to open", kind: "number", unit: "bps", step: 0.5 },
  { section: "Spread arb", path: "spreadArb.closeAtBps", label: "Close when spread is at or below", kind: "number", unit: "bps", step: 0.5 },
  { section: "Spread arb", path: "spreadArb.maxHoldMinutes", label: "Close after", kind: "number", unit: "min", min: 1, step: 5 },

  { section: "Market making", path: "marketMaking.halfSpreadBps", label: "Half spread", kind: "number", unit: "bps", min: 0.1, step: 0.5 },
  { section: "Market making", path: "marketMaking.inventorySkewBps", label: "Inventory skew at max inventory", kind: "number", unit: "bps", min: 0, step: 0.5 },
  { section: "Market making", path: "marketMaking.fsvoBiasBps", label: "FSVZO confluence bias", kind: "number", unit: "bps", min: 0, step: 0.5, help: "Quotes shift toward the trend by this much at full confluence." },

  { section: "Points", path: "points.farmVenues", label: "Farmed venues", kind: "venues", help: "Hedged trades with one leg on these venues are allowed at a small expected cost." },
  { section: "Points", path: "points.maxCostApr", label: "Max cost for funding-arb points trades", kind: "number", scale: 100, unit: "% APR", min: 0, step: 1 },
  { section: "Points", path: "points.maxCostBps", label: "Max cost for spread-arb points trades", kind: "number", unit: "bps", min: 0, step: 0.5 },
  { section: "Points", path: "points.rotateHours", label: "Rotate funding pairs every", kind: "number", unit: "h", min: 0, step: 1, help: "0 = never. Closing and reopening generates volume." },

  { section: "FSVZO", path: "fsvo.symbols", label: "Symbols", kind: "list", help: "Comma-separated. Also the symbols market makers quote." },
  { section: "FSVZO", path: "fsvo.staleBars", label: "Signal goes stale after", kind: "number", unit: "bars", min: 1, step: 1 },
  { section: "FSVZO", path: "fsvo.source", label: "Signal source", kind: "select", options: ["code", "webhook", "both"], help: "code = built-in FSVZO on Hyperliquid candles (no TradingView plan needed). webhook = TradingView alerts." },
  { section: "FSVZO", path: "fsvo.colour", label: "Colour rule", kind: "select", options: ["dot", "line"], help: "dot = perpbot states (overbought/oversold flip the colour). line = rising long, falling short, like the chart line." },

  { section: "Optimiser", path: "optimizer.pointValueUsd", label: "Value of one point", kind: "number", unit: "$", min: 0, step: 0.01, help: "Lets points count toward each account's score. 0 = rank on PnL only." },
  { section: "Optimiser", path: "optimizer.everyDays", label: "Run the planner every", kind: "number", unit: "days", min: 1, max: 60, step: 1 },
  { section: "Optimiser", path: "optimizer.autoApply", label: "Auto-apply proposals", kind: "select", options: ["off", "on"], help: "off = proposals wait on the Optimiser page for you to approve. Changes stay inside the risk limits." },
  { section: "Desk", path: "desk.maxBookSymbols", label: "Order books fetched per venue per tick", kind: "number", min: 1, max: 40, step: 1, help: "More books = better cost estimates, more API calls." },
];
