import { CONFIG, VENUES } from "../config.js";
import type { MarketSnapshot, OrderBook } from "../types.js";
import { underlyingOpen } from "./sessions.js";

export interface SpreadArbOpportunity {
  symbol: string;
  buyVenue: string; // lowest ask
  sellVenue: string; // highest bid
  buyPx: number;
  sellPx: number;
  grossBps: number; // touch to touch: sell venue's bid over buy venue's ask
  /** The gap between these two venues' mids that is NORMAL for this pair (rolling median), sell minus buy. */
  normalBps?: number;
  /** grossBps minus the normal gap: the part that can actually revert. */
  excessBps: number;
  feeBps: number; // taker, both legs, open AND close
  exitBps: number; // half spreads crossed again on the way out
  netBps: number;
  maxSizeBase: number; // top-of-book size available on both sides
  pointsEligible: boolean;
  mode: "profit" | "points" | null;
  flags: string[];
}

/**
 * Rolling mid-to-mid gap per venue pair. Many "spreads" are structural: two venues on different oracles or funding
 * regimes sit a steady 20-200 bps apart (NATGAS, pre-IPO marks, thin listings). Trading that as an arb pays the spread
 * twice and never converges. So we only trade the EXCESS over the pair's own recent normal, and close when it's back.
 */
export class BasisHistory {
  private s = new Map<string, { ts: number; bps: number }[]>();
  constructor(private windowMs = 2 * 3_600_000) {}
  /** Stored per unordered venue pair as (later-named venue's mid over earlier-named venue's mid), in bps. */
  private key(symbol: string, a: string, b: string): [string, boolean] {
    return a < b ? [`${symbol}:${a}:${b}`, false] : [`${symbol}:${b}:${a}`, true];
  }
  record(books: OrderBook[], now = Date.now()) {
    const mid = (b: OrderBook) => (b.bids[0] && b.asks[0] ? (b.bids[0][0] + b.asks[0][0]) / 2 : undefined);
    const bySym = new Map<string, OrderBook[]>();
    for (const b of books) (bySym.get(b.symbol) ?? bySym.set(b.symbol, []).get(b.symbol)!).push(b);
    for (const [symbol, bs] of bySym) {
      for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
        const x = bs[i], y = bs[j];
        if (x.venue === y.venue) continue;
        const [first, second] = x.venue < y.venue ? [x, y] : [y, x];
        const m1 = mid(first), m2 = mid(second);
        if (!m1 || !m2) continue;
        const [k] = this.key(symbol, first.venue, second.venue);
        const arr = this.s.get(k) ?? this.s.set(k, []).get(k)!;
        arr.push({ ts: now, bps: ((m2 - m1) / m1) * 1e4 });
        while (arr.length && now - arr[0].ts > this.windowMs) arr.shift();
      }
    }
  }
  /** Median mid gap of `sell` over `buy` in bps, or undefined with fewer than `minSamples` in the window. */
  normal(symbol: string, buy: string, sell: string, minSamples = 30): number | undefined {
    const [k, flipped] = this.key(symbol, buy, sell);
    const arr = this.s.get(k);
    if (!arr || arr.length < minSamples) return undefined;
    const xs = arr.map((x) => x.bps).sort((a, b) => a - b);
    const med = xs[Math.floor(xs.length / 2)];
    // stored as later-name over earlier-name; buy < sell by name means stored = sell over buy
    return flipped ? -med : med;
  }
}

export interface SpreadScanOptions { basis?: BasisHistory; markets?: MarketSnapshot[]; now?: number }

const RWA_VENUES = new Set(["tradexyz", "ondo", "qfex", "entropy"]);

/** Cross-venue price gaps: buy where the ask is lowest, sell where the bid is highest. */
export function scanSpreadArb(books: OrderBook[], opts: SpreadScanOptions = {}): SpreadArbOpportunity[] {
  const now = opts.now ?? Date.now();
  const bySymbol = new Map<string, OrderBook[]>();
  for (const b of books) (bySymbol.get(b.symbol) ?? bySymbol.set(b.symbol, []).get(b.symbol)!).push(b);
  const mk = new Map((opts.markets ?? []).map((m) => [`${m.venue}:${m.symbol}`, m]));
  const rwa = new Set((opts.markets ?? []).filter((m) => m.assetClass === "rwa" || (RWA_VENUES.has(m.venue) && m.assetClass !== "crypto")).map((m) => m.symbol));
  const F = CONFIG.fundingArb;
  const half = (b: OrderBook) => (((b.asks[0][0] - b.bids[0][0]) / ((b.asks[0][0] + b.bids[0][0]) / 2)) * 1e4) / 2;

  const out: SpreadArbOpportunity[] = [];
  for (const [symbol, bs] of bySymbol) {
    for (const buy of bs) {
      for (const sell of bs) {
        if (buy.venue === sell.venue || !buy.asks[0] || !sell.bids[0] || !buy.bids[0] || !sell.asks[0]) continue;
        const [askPx, askSz] = buy.asks[0];
        const [bidPx, bidSz] = sell.bids[0];
        const grossBps = ((bidPx - askPx) / askPx) * 1e4;
        if (grossBps <= 0) continue;
        const exitBps = half(buy) + half(sell);
        const feeBps = 2 * ((VENUES[buy.venue]?.takerFee ?? 0.0005) + (VENUES[sell.venue]?.takerFee ?? 0.0005)) * 1e4;
        const normalBps = opts.basis?.normal(symbol, buy.venue, sell.venue);
        // With a history but too few samples we can't tell a dislocation from a structural gap: treat it all as normal.
        const excessBps = normalBps !== undefined ? grossBps - normalBps : opts.basis ? 0 : grossBps;
        const netBps = excessBps - feeBps - exitBps;

        const flags: string[] = [];
        if (opts.basis && normalBps === undefined) flags.push("no basis history yet");
        if (opts.markets) {
          const mb = mk.get(`${buy.venue}:${symbol}`), ms = mk.get(`${sell.venue}:${symbol}`);
          const oi = Math.min(mb?.openInterestUsd ?? 0, ms?.openInterestUsd ?? 0);
          if (oi < F.minLegOiUsd) flags.push(`thin OI ($${Math.round(oi / 1000)}k)`);
          const vols = [mb?.volume24hUsd, ms?.volume24hUsd].filter((x): x is number => x !== undefined);
          if (vols.length && Math.min(...vols) < F.minVolume24hUsd) flags.push("low volume");
          if (mb?.marketOpen === false || ms?.marketOpen === false) flags.push("market closed");
          else if (!underlyingOpen(symbol, rwa, now)) flags.push("underlying closed");
        }
        if (grossBps > F.maxPriceGapPct * 1e4) flags.push("price gap (different contracts?)");

        const pointsEligible = CONFIG.points.farmVenues.includes(buy.venue) || CONFIG.points.farmVenues.includes(sell.venue);
        const mode = flags.length ? null : netBps >= CONFIG.spreadArb.minNetBps ? "profit" : pointsEligible && netBps >= -CONFIG.points.maxCostBps ? "points" : null;
        out.push({ symbol, buyVenue: buy.venue, sellVenue: sell.venue, buyPx: askPx, sellPx: bidPx, grossBps, normalBps, excessBps, feeBps, exitBps, netBps, maxSizeBase: Math.min(askSz, bidSz), pointsEligible, mode, flags });
      }
    }
  }
  return out.sort((a, b) => b.netBps - a.netBps);
}

export const actionableSpreadArb = (opps: SpreadArbOpportunity[]) =>
  [...opps.filter((o) => o.mode === "profit"), ...opps.filter((o) => o.mode === "points")];
