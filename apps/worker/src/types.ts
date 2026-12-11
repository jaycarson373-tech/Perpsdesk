export type VenueId = string; // "hyperliquid" | "pacifica" | "lighter" | ...

/** One perp market on one venue, normalized. Funding is always a per-HOUR rate (0.0001 = 0.01%/h). */
export interface MarketSnapshot {
  venue: VenueId;
  symbol: string; // normalized base ticker, e.g. "BTC"
  markPx: number;
  midPx: number;
  fundingHourly: number; // + = longs pay shorts. ALWAYS normalized to 1h — use toHourly() in adapters.
  fundingIntervalHours: number; // venue's settlement interval (1, 4, 8...) — raw rate = fundingHourly * this
  nextFundingTs?: number;
  nextFundingHourly?: number;
  /** false for stock/RWA perps outside market hours (funding and prices behave differently). */
  marketOpen?: boolean;
  /** Set only by venues that label it (Ondo tags, Popdex assetClass): "rwa" = stock / ETF / index / commodity / FX. */
  assetClass?: "crypto" | "rwa";
  openInterestUsd?: number;
  volume24hUsd?: number;
  ts: number;
}

export type Level = [price: number, size: number];

export interface OrderBook {
  venue: VenueId;
  symbol: string;
  bids: Level[]; // best first
  asks: Level[]; // best first
  ts: number;
}

export type Side = "buy" | "sell";

export interface OrderIntent {
  idempotencyKey: string;
  accountId: string;
  venue: VenueId;
  symbol: string;
  side: Side;
  sizeBase: number;
  type: "market" | "limit";
  limitPx?: number;
  reduceOnly?: boolean;
  strategy: StrategyFamily;
  reason: string;
}

export interface Fill {
  idempotencyKey: string;
  accountId: string;
  venue: VenueId;
  symbol: string;
  side: Side;
  sizeBase: number;
  px: number;
  feeUsd: number;
  maker: boolean;
  ts: number;
}

export type StrategyFamily = "funding_arb" | "spread_arb" | "market_making" | "fsvo" | "hedged_volume";

export interface VenueAdapter {
  id: VenueId;
  fetchMarkets(): Promise<MarketSnapshot[]>;
  fetchBook(symbol: string): Promise<OrderBook>;
  /** Optional: past funding as per-HOUR rates, oldest first. Used to seed realized-funding ranking on boot. */
  fetchFundingHistory?(symbol: string, hours: number): Promise<{ ts: number; hourly: number }[]>;
}
