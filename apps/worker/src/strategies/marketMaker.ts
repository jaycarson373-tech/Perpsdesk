import { CONFIG } from "../config.js";
import type { OrderBook } from "../types.js";

export interface MMParams {
  halfSpreadBps: number;
  inventorySkewBps: number; // shift per 100% of max inventory
  fsvoBiasBps: number; // shift per unit of FSVO confluence (-1..1)
  quoteSizeBase: number;
  maxInventoryBase: number;
}

export interface Quotes {
  bidPx: number;
  askPx: number;
  bidSize: number;
  askSize: number;
  fairPx: number;
}

export const defaultMMParams = (quoteSizeBase: number, maxInventoryBase: number): MMParams => ({
  halfSpreadBps: CONFIG.marketMaking.halfSpreadBps,
  inventorySkewBps: CONFIG.marketMaking.inventorySkewBps,
  fsvoBiasBps: CONFIG.marketMaking.fsvoBiasBps,
  quoteSizeBase,
  maxInventoryBase,
});

/**
 * Inventory-aware quoting. Long inventory -> quotes shift down (sell more eagerly);
 * bullish FSVO confluence -> quotes shift up. Never quotes through the touch.
 */
export function computeQuotes(book: OrderBook, inventoryBase: number, p: MMParams, fsvoScore = 0): Quotes | null {
  const bestBid = book.bids[0]?.[0];
  const bestAsk = book.asks[0]?.[0];
  if (!bestBid || !bestAsk) return null;
  const mid = (bestBid + bestAsk) / 2;

  const invRatio = Math.max(-1, Math.min(1, inventoryBase / p.maxInventoryBase));
  const shiftBps = -invRatio * p.inventorySkewBps + fsvoScore * p.fsvoBiasBps;
  const fair = mid * (1 + shiftBps / 1e4);

  let bidPx = fair * (1 - p.halfSpreadBps / 1e4);
  let askPx = fair * (1 + p.halfSpreadBps / 1e4);
  // Post-only: stay on our side of the book.
  bidPx = Math.min(bidPx, bestAsk * (1 - 1e-6));
  askPx = Math.max(askPx, bestBid * (1 + 1e-6));

  // Stop adding to a side once inventory is maxed.
  const bidSize = inventoryBase >= p.maxInventoryBase ? 0 : p.quoteSizeBase;
  const askSize = inventoryBase <= -p.maxInventoryBase ? 0 : p.quoteSizeBase;
  return { bidPx, askPx, bidSize, askSize, fairPx: fair };
}

/** Paper fills: a resting quote fills if the next book trades through it. */
export function simulateFills(q: Quotes, next: OrderBook): { side: "buy" | "sell"; px: number; size: number }[] {
  const fills: { side: "buy" | "sell"; px: number; size: number }[] = [];
  const nextAsk = next.asks[0]?.[0];
  const nextBid = next.bids[0]?.[0];
  if (q.bidSize > 0 && nextAsk !== undefined && nextAsk <= q.bidPx) fills.push({ side: "buy", px: q.bidPx, size: q.bidSize });
  if (q.askSize > 0 && nextBid !== undefined && nextBid >= q.askPx) fills.push({ side: "sell", px: q.askPx, size: q.askSize });
  return fills;
}
