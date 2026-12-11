import { CONFIG } from "../config.js";
import type { Level, OrderBook } from "../types.js";

/**
 * Market maker.
 *
 * "fixed": the original quoter. Mid +/- a fixed half spread, a linear inventory lean, an FSVZO bias.
 *
 * "as": how a coded MM actually quotes (Avellaneda-Stoikov style, adapted for perp DEX books):
 *   - fair value = microprice (top-of-book size weighted), not the plain mid: it leans toward the side about to give way
 *   - half spread = max(floor, maker fee + edge, volMult x sigma over the quote horizon): wide when the tape is fast,
 *     tight when it is calm, never below what the fee costs
 *   - reservation price = fair - inventory x gamma x sigma: the inventory lean scales with volatility
 *   - toxicity guard: when the mid has run hard over the last few ticks, the side that would add inventory against
 *     the run is pulled (that is the side informed flow picks off)
 *   - fill fade: a side that just got filled is widened for a few ticks (repeat fills on one side = we are behind)
 *   - unload: past 70% of max inventory the reducing side joins the touch to get out
 *   - adding side shrinks as inventory grows; hard stop at max inventory
 */
export type MMModel = "fixed" | "as";

export interface MMParams {
  halfSpreadBps: number;
  inventorySkewBps: number; // fixed: shift per 100% of max inventory
  fsvoBiasBps: number; // shift per unit of FSVO confluence (-1..1)
  quoteSizeBase: number;
  maxInventoryBase: number;
  model?: MMModel;
  /** as: maker fee in bps; the half spread never goes below fee + 1bp. */
  makerFeeBps?: number;
  /** as: inventory lean, in sigmas over the horizon, at 100% of max inventory. */
  gamma?: number;
  /** as: half spread in sigmas over the horizon. */
  volMult?: number;
  /** as: pull the side being run over. */
  toxicity?: boolean;
  /** as: ticks we expect a quote to rest before a fill (sets the sigma horizon). */
  horizonTicks?: number;
}

export interface Quotes {
  bidPx: number;
  askPx: number;
  bidSize: number;
  askSize: number;
  fairPx: number;
  /** Why a side is off or the spread is what it is (for logs and the dashboard). */
  note?: string;
}

export const defaultMMParams = (quoteSizeBase: number, maxInventoryBase: number): MMParams => ({
  halfSpreadBps: CONFIG.marketMaking.halfSpreadBps,
  inventorySkewBps: CONFIG.marketMaking.inventorySkewBps,
  fsvoBiasBps: CONFIG.marketMaking.fsvoBiasBps,
  quoteSizeBase,
  maxInventoryBase,
});

export const microprice = (book: OrderBook) => {
  const b = book.bids[0], a = book.asks[0];
  if (!b || !a) return undefined;
  const [bp, bs] = b, [ap, as] = a;
  return bs + as > 0 ? (bp * as + ap * bs) / (bs + as) : (bp + ap) / 2;
};

/** Per venue+symbol tape state: EWMA volatility of mid returns per tick, recent mids for the toxicity check, last fill. */
export class MMState {
  private mids: number[] = [];
  private varBps2 = 0;
  private n = 0;
  lastFill: { side: "buy" | "sell"; tick: number } | null = null;
  constructor(private lambda = 0.94, private keep = 30) {}

  update(book: OrderBook) {
    const bid = book.bids[0]?.[0], ask = book.asks[0]?.[0];
    if (!bid || !ask) return;
    const mid = (bid + ask) / 2;
    const prev = this.mids[this.mids.length - 1];
    if (prev) {
      const r = ((mid - prev) / prev) * 1e4;
      this.varBps2 = this.n ? this.lambda * this.varBps2 + (1 - this.lambda) * r * r : r * r;
      this.n++;
    }
    this.mids.push(mid);
    if (this.mids.length > this.keep) this.mids.shift();
  }

  /** Per-tick volatility in bps, or undefined until there are enough samples to trust it. */
  sigmaBps(minSamples = 5) {
    return this.n >= minSamples ? Math.sqrt(this.varBps2) : undefined;
  }

  /** Mid move over the last `ticks` ticks, in bps. */
  driftBps(ticks: number) {
    const m = this.mids;
    if (m.length < 2) return 0;
    const from = m[Math.max(0, m.length - 1 - ticks)];
    return ((m[m.length - 1] - from) / from) * 1e4;
  }
}

/**
 * Quotes for one book. `state` and `tick` are only used by the "as" model; without them it uses the floor spread
 * and skips the toxicity / fade logic.
 */
export function computeQuotes(book: OrderBook, inventoryBase: number, p: MMParams, fsvoScore = 0, state?: MMState, tick = 0): Quotes | null {
  const bestBid = book.bids[0]?.[0];
  const bestAsk = book.asks[0]?.[0];
  if (!bestBid || !bestAsk) return null;
  const mid = (bestBid + bestAsk) / 2;
  const q = Math.max(-1, Math.min(1, inventoryBase / p.maxInventoryBase));
  const notes: string[] = [];
  const as = p.model === "as";

  let fair: number, half: number;
  if (!as) {
    fair = mid * (1 + (-q * p.inventorySkewBps + fsvoScore * p.fsvoBiasBps) / 1e4);
    half = p.halfSpreadBps;
  } else {
    const sigTick = state?.sigmaBps();
    const sigT = sigTick !== undefined ? sigTick * Math.sqrt(p.horizonTicks ?? 12) : p.halfSpreadBps;
    half = Math.max(p.halfSpreadBps, (p.makerFeeBps ?? 2) + 1, (p.volMult ?? 1.5) * sigT);
    const shift = -q * (p.gamma ?? 1) * Math.max(sigT, half) + fsvoScore * p.fsvoBiasBps;
    fair = (microprice(book) ?? mid) * (1 + shift / 1e4);
    notes.push(`half ${half.toFixed(1)}bp, sigma ${sigT.toFixed(1)}bp`);
  }

  let bidPx = fair * (1 - half / 1e4);
  let askPx = fair * (1 + half / 1e4);
  let bidSize = p.quoteSizeBase, askSize = p.quoteSizeBase;

  if (as) {
    // The adding side shrinks as inventory builds.
    if (q > 0) bidSize *= Math.max(0, 1 - q);
    if (q < 0) askSize *= Math.max(0, 1 + q);
    // Fill fade: just filled on a side -> widen that side for a few ticks.
    if (state?.lastFill && tick - state.lastFill.tick <= 3) {
      if (state.lastFill.side === "buy") bidPx *= 1 - half / 1e4;
      else askPx *= 1 + half / 1e4;
    }
    // Toxicity: a fast run picks off the side that adds inventory against it.
    if (p.toxicity && state) {
      const sig = state.sigmaBps();
      const run = state.driftBps(6);
      if (sig !== undefined && Math.abs(run) > Math.max(2 * sig * Math.sqrt(6), half)) {
        if (run > 0 && q <= 0) { askSize = 0; notes.push("ask pulled: running up"); }
        if (run < 0 && q >= 0) { bidSize = 0; notes.push("bid pulled: running down"); }
      }
    }
    // Unload: heavy inventory -> reducing side joins the touch.
    if (q > 0.7) askPx = Math.min(askPx, bestAsk);
    if (q < -0.7) bidPx = Math.max(bidPx, bestBid);
  }

  // Post-only: stay on our side of the book.
  bidPx = Math.min(bidPx, bestAsk * (1 - 1e-6));
  askPx = Math.max(askPx, bestBid * (1 + 1e-6));

  // Stop adding to a side once inventory is maxed.
  if (inventoryBase >= p.maxInventoryBase) bidSize = 0;
  if (inventoryBase <= -p.maxInventoryBase) askSize = 0;
  return { bidPx, askPx, bidSize, askSize, fairPx: fair, note: notes.join("; ") || undefined };
}

/** Paper fills (simple rule): a resting quote fills if the next book trades through it. */
export function simulateFills(q: Quotes, next: OrderBook): { side: "buy" | "sell"; px: number; size: number }[] {
  const fills: { side: "buy" | "sell"; px: number; size: number }[] = [];
  const nextAsk = next.asks[0]?.[0];
  const nextBid = next.bids[0]?.[0];
  if (q.bidSize > 0 && nextAsk !== undefined && nextAsk <= q.bidPx) fills.push({ side: "buy", px: q.bidPx, size: q.bidSize });
  if (q.askSize > 0 && nextBid !== undefined && nextBid >= q.askPx) fills.push({ side: "sell", px: q.askPx, size: q.askSize });
  return fills;
}

/* ---------------- queue-position paper fills ---------------- */

/** One resting quote and the displayed size ahead of it in the queue. */
export interface RestingSide { side: "buy" | "sell"; px: number; size: number; ahead: number }

/** Displayed size at prices at least as good as `px` for that side (bids >= px, asks <= px). */
const depthAtOrBetter = (levels: Level[], side: "buy" | "sell", px: number) =>
  levels.reduce((s, [lp, ls]) => ((side === "buy" ? lp >= px : lp <= px) ? s + ls : s), 0);

/** Post (or re-post) a quote: we join the back of the queue at our price. Improving the touch = nobody ahead. */
export function postSide(book: OrderBook, side: "buy" | "sell", px: number, size: number): RestingSide {
  return { side, px, size, ahead: depthAtOrBetter(side === "buy" ? book.bids : book.asks, side, px) };
}

/**
 * Steps a resting quote from one book to the next. It fills when:
 *   - the other side trades through our price, or
 *   - the levels at or better than ours (that were there) are all gone, or
 *   - the size that left the levels at/ahead of us (half counted as trades, half as cancels) covers the queue
 *     ahead of us plus our own size.
 * More realistic than trade-through alone, which only fills a quote right before the price runs over it.
 */
export function stepSide(r: RestingSide, prev: OrderBook, next: OrderBook): { filled: boolean; r: RestingSide } {
  const buy = r.side === "buy";
  const opp = buy ? next.asks[0]?.[0] : next.bids[0]?.[0];
  if (opp !== undefined && (buy ? opp <= r.px : opp >= r.px)) return { filled: true, r };
  const prevLv = buy ? prev.bids : prev.asks, nextLv = buy ? next.bids : next.asks;
  const prevBest = prevLv[0]?.[0], nextBest = nextLv[0]?.[0];
  if (prevBest === undefined || nextBest === undefined) return { filled: false, r };
  const touchGone = buy ? prevBest >= r.px && nextBest < r.px : prevBest <= r.px && nextBest > r.px;
  if (touchGone) return { filled: true, r };
  // Reference price: ours, or the old touch if we were improving it (flow at the touch would have hit us first).
  const ref = buy ? Math.min(r.px, prevBest) : Math.max(r.px, prevBest);
  const flow = 0.5 * Math.max(0, depthAtOrBetter(prevLv, r.side, ref) - depthAtOrBetter(nextLv, r.side, ref));
  const ahead = r.ahead - flow;
  return { filled: ahead <= -r.size, r: { ...r, ahead: Math.max(ahead, -r.size) } };
}
