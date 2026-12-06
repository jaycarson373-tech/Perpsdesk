import { CONFIG, VENUES } from "../config.js";
import type { OrderBook } from "../types.js";

export interface SpreadArbOpportunity {
  symbol: string;
  buyVenue: string; // lowest ask
  sellVenue: string; // highest bid
  buyPx: number;
  sellPx: number;
  grossBps: number;
  feeBps: number;
  netBps: number;
  maxSizeBase: number; // top-of-book size available on both sides
}

/** Cross-venue price gaps: buy where the ask is lowest, sell where the bid is highest. */
export function scanSpreadArb(books: OrderBook[]): SpreadArbOpportunity[] {
  const bySymbol = new Map<string, OrderBook[]>();
  for (const b of books) (bySymbol.get(b.symbol) ?? bySymbol.set(b.symbol, []).get(b.symbol)!).push(b);

  const out: SpreadArbOpportunity[] = [];
  for (const [symbol, bs] of bySymbol) {
    for (const buy of bs) {
      for (const sell of bs) {
        if (buy.venue === sell.venue || !buy.asks[0] || !sell.bids[0]) continue;
        const [askPx, askSz] = buy.asks[0];
        const [bidPx, bidSz] = sell.bids[0];
        const grossBps = ((bidPx - askPx) / askPx) * 1e4;
        const feeBps = ((VENUES[buy.venue]?.takerFee ?? 0.0005) + (VENUES[sell.venue]?.takerFee ?? 0.0005)) * 1e4;
        const netBps = grossBps - feeBps;
        if (grossBps <= 0) continue;
        out.push({ symbol, buyVenue: buy.venue, sellVenue: sell.venue, buyPx: askPx, sellPx: bidPx, grossBps, feeBps, netBps, maxSizeBase: Math.min(askSz, bidSz) });
      }
    }
  }
  return out.sort((a, b) => b.netBps - a.netBps);
}

export const actionableSpreadArb = (opps: SpreadArbOpportunity[]) => opps.filter((o) => o.netBps >= CONFIG.spreadArb.minNetBps);
