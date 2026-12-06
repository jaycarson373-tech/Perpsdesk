import type { Level, OrderBook } from "../types.js";

export interface ExecCost {
  halfSpreadFrac: number; // (ask-bid)/2 / mid
  buySlipFrac: number; // avg fill vs best ask for the target notional
  sellSlipFrac: number; // best bid vs avg fill
  depthUsd: number; // notional available within the top levels on the thinner side
  fillable: boolean; // the book can absorb the target notional
}

/** Walks levels until `notionalUsd` is filled. Returns average price and whether it fully filled. */
export function walk(levels: Level[], notionalUsd: number): { avgPx: number; complete: boolean } {
  let remaining = notionalUsd, base = 0, quote = 0;
  for (const [px, sz] of levels) {
    const takeQuote = Math.min(remaining, px * sz);
    quote += takeQuote; base += takeQuote / px; remaining -= takeQuote;
    if (remaining <= 1e-9) break;
  }
  return { avgPx: base ? quote / base : NaN, complete: remaining <= 1e-9 };
}

export function execCost(book: OrderBook, notionalUsd: number): ExecCost | null {
  const bid = book.bids[0]?.[0], ask = book.asks[0]?.[0];
  if (!bid || !ask || ask <= bid) return null;
  const mid = (bid + ask) / 2;
  const b = walk(book.asks, notionalUsd), s = walk(book.bids, notionalUsd);
  const depth = (lv: Level[]) => lv.reduce((t, [p, z]) => t + p * z, 0);
  return {
    halfSpreadFrac: (ask - bid) / 2 / mid,
    buySlipFrac: Number.isFinite(b.avgPx) ? (b.avgPx - ask) / ask : 0,
    sellSlipFrac: Number.isFinite(s.avgPx) ? (bid - s.avgPx) / bid : 0,
    depthUsd: Math.min(depth(book.asks), depth(book.bids)),
    fillable: b.complete && s.complete,
  };
}
