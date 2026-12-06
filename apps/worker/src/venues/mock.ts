import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";

/** Deterministic-ish random walk so the whole desk runs without network access. */
const SYMBOLS: Record<string, number> = { BTC: 95000, ETH: 3400, SOL: 190, HYPE: 32, WIF: 1.8, XPL: 1.1 };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function createMockVenue(id: string, seed: number, priceSkewBps = 0): VenueAdapter {
  const r = rng(seed);
  const px = new Map(Object.entries(SYMBOLS).map(([s, p]) => [s, p * (1 + priceSkewBps / 1e4)]));
  const funding = new Map(Object.keys(SYMBOLS).map((s) => [s, (r() - 0.45) * 0.0002]));
  // Mixed settlement intervals, like real venues (1h DEXs vs 4h/8h CEX-style).
  const interval = new Map(Object.keys(SYMBOLS).map((s) => [s, [1, 1, 4, 8][Math.floor(r() * 4)]]));

  const step = () => {
    for (const [s, p] of px) px.set(s, p * (1 + (r() - 0.5) * 0.002));
    for (const [s, f] of funding) funding.set(s, Math.max(-0.001, Math.min(0.001, f + (r() - 0.5) * 0.00002)));
  };

  return {
    id,
    async fetchMarkets() {
      step();
      const ts = Date.now();
      return [...px].map(([symbol, p]): MarketSnapshot => ({
        venue: id,
        symbol,
        markPx: p,
        midPx: p,
        fundingHourly: funding.get(symbol)!,
        fundingIntervalHours: interval.get(symbol)!,
        nextFundingTs: Math.ceil(ts / (interval.get(symbol)! * 3_600_000)) * interval.get(symbol)! * 3_600_000,
        openInterestUsd: 1e6 + r() * 5e7,
        volume24hUsd: 1e6 + r() * 2e8,
        ts,
      }));
    },
    async fetchBook(symbol) {
      const mid = px.get(symbol);
      if (!mid) throw new Error(`mock ${id}: unknown ${symbol}`);
      const tick = mid * 0.00005;
      const half = mid * (0.00005 + r() * 0.0002);
      const bids = Array.from({ length: 10 }, (_, i) => [mid - half - i * tick, 0.5 + r() * 5] as [number, number]);
      const asks = Array.from({ length: 10 }, (_, i) => [mid + half + i * tick, 0.5 + r() * 5] as [number, number]);
      return { venue: id, symbol, bids, asks, ts: Date.now() } satisfies OrderBook;
    },
  };
}
