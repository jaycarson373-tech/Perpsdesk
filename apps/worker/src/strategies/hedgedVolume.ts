import { VENUES } from "../config.js";
import type { MarketSnapshot } from "../types.js";
import type { ExecCost } from "./execCost.js";
import { underlyingOpen } from "./sessions.js";

/**
 * Hedged volume (the Atoma model): long a coin on venue A and short the same coin on venue B at equal size,
 * hold a while, close both, repeat. Price risk cancels; what's left is the bill for the volume:
 *   fees on 4 fills + half-spreads crossed on taker fills - funding collected while held.
 * Desk volume per round trip = 4 x leg notional (each leg opens and closes), so
 *   cost per $1M = (round-trip cost per $1 of leg) / 4 x 1e6.
 * We rank every venue pair x coin by that number. Negative = the venues pay us for the volume.
 *
 * Two execution styles:
 *   taker      both legs cross the spread (fast, certain, pays spread + taker fee twice per leg)
 *   maker-taker one leg rests post-only at the touch, the other hedges with a taker order on fill
 *               (maker fee on that leg, no spread; the hedge pays taker). Imperial has no post-only for us.
 * Opposite sides are always on DIFFERENT venues, so two of Jay's accounts never trade against each other.
 */

export type HvStyle = "taker" | "maker-taker";

export interface HedgedVolumeOpp {
  symbol: string;
  longVenue: string; // the venue with the lower funding (we receive or pay less)
  shortVenue: string;
  style: HvStyle;
  makerLeg?: "long" | "short";
  /** Per $1 of one leg, one full round trip (open + close both legs), in bps. */
  feeBps: number;
  spreadBps: number;
  fundingBps: number; // collected over holdHours (+ = we earn)
  netCostBps: number; // fee + spread - funding
  costPer1m: number; // $ per $1M of desk volume
  volumePerRoundTripPerLegUsd: number; // 4
  holdHours: number;
  basisBps: number; // short venue mark over long venue mark
  minDepthUsd: number;
  minVolume24hUsd: number;
  rwa: boolean;
  flags: string[];
  ok: boolean;
  /** Set by the engine: how far the short venue's premium over the long venue is above its normal (bps). Positive =
   * stretched in our favour; we earn it back when the gap reverts. */
  excessBps?: number;
}

export interface HvOptions {
  costs: Map<string, ExecCost>; // `${venue}:${symbol}` at the leg size
  holdHours?: number;
  legUsd?: number;
  venues?: ReadonlySet<string>; // only pair these venues (the desk's accounts)
  noMaker?: ReadonlySet<string>;
  maxPriceGap?: number;
  minVolume24hUsd?: number;
  /** Also price the funding-unfavoured direction (basis entries pick the direction from the venue gap, not funding). */
  bothDirections?: boolean;
  now?: number;
}

// Venues whose untagged listings are RWA (same rule as funding/spread arb). Lighter RH lists crypto too, so it is not here.
const RWA_VENUES = new Set(["tradexyz", "ondo", "qfex", "entropy"]);

export function scanHedgedVolume(markets: MarketSnapshot[], o: HvOptions): HedgedVolumeOpp[] {
  const hold = o.holdHours ?? 1;
  const leg = o.legUsd ?? 150;
  const now = o.now ?? Date.now();
  const noMaker = o.noMaker ?? new Set(["imperial"]);
  const rwaSet = new Set(markets.filter((m) => m.assetClass === "rwa" || (RWA_VENUES.has(m.venue) && m.assetClass !== "crypto")).map((m) => m.symbol));
  const bySym = new Map<string, MarketSnapshot[]>();
  for (const m of markets) if (!o.venues || o.venues.has(m.venue)) (bySym.get(m.symbol) ?? bySym.set(m.symbol, []).get(m.symbol)!).push(m);

  const out: HedgedVolumeOpp[] = [];
  for (const [symbol, ms] of bySym) {
    for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) for (const flip of o.bothDirections ? [false, true] : [false]) {
      const [lo0, hi0] = ms[i].fundingHourly <= ms[j].fundingHourly ? [ms[i], ms[j]] : [ms[j], ms[i]];
      const [lo, hi] = flip ? [hi0, lo0] : [lo0, hi0]; // lo = the long venue, hi = the short venue
      if (lo.venue === hi.venue) continue;
      const cl = o.costs.get(`${lo.venue}:${symbol}`), ch = o.costs.get(`${hi.venue}:${symbol}`);
      const flags: string[] = [];
      if (!cl || !ch) flags.push("no book");
      const gap = Math.abs(hi.markPx - lo.markPx) / Math.min(hi.markPx, lo.markPx);
      if (gap > (o.maxPriceGap ?? 0.02)) flags.push(`price gap ${(gap * 100).toFixed(1)}% (different contracts?)`);
      const rwa = rwaSet.has(symbol);
      if (lo.marketOpen === false || hi.marketOpen === false || (rwa && !underlyingOpen(symbol, rwaSet, now))) flags.push("underlying closed");
      const vols = [lo.volume24hUsd, hi.volume24hUsd].filter((v): v is number => v !== undefined);
      const minVol = vols.length ? Math.min(...vols) : 0;
      if (minVol < (o.minVolume24hUsd ?? 250_000)) flags.push(`low volume ($${Math.round(minVol / 1e3)}k/24h)`);
      const depth = Math.min(cl?.depthUsd ?? 0, ch?.depthUsd ?? 0);
      if (cl && ch && (!cl.fillable || !ch.fillable)) flags.push("thin book at size");
      if (!cl || !ch) continue;

      const fee = (v: string, maker: boolean) => (maker ? VENUES[v as keyof typeof VENUES]?.makerFee : VENUES[v as keyof typeof VENUES]?.takerFee) ?? 0.0005;
      const takerSpread = (c: ExecCost, side: "buy" | "sell") => c.halfSpreadFrac + (side === "buy" ? c.buySlipFrac : c.sellSlipFrac);
      // Funding: short collects hi.fundingHourly, long pays lo.fundingHourly. Per $1 of each leg.
      const fundingFrac = (hi.fundingHourly - lo.fundingHourly) * hold;
      const styles: { style: HvStyle; makerLeg?: "long" | "short"; feeFrac: number; spreadFrac: number }[] = [
        { style: "taker", feeFrac: 2 * (fee(lo.venue, false) + fee(hi.venue, false)), spreadFrac: takerSpread(cl, "buy") + takerSpread(cl, "sell") + takerSpread(ch, "sell") + takerSpread(ch, "buy") },
      ];
      if (!noMaker.has(lo.venue)) styles.push({ style: "maker-taker", makerLeg: "long", feeFrac: 2 * (fee(lo.venue, true) + fee(hi.venue, false)), spreadFrac: takerSpread(ch, "sell") + takerSpread(ch, "buy") });
      if (!noMaker.has(hi.venue)) styles.push({ style: "maker-taker", makerLeg: "short", feeFrac: 2 * (fee(lo.venue, false) + fee(hi.venue, true)), spreadFrac: takerSpread(cl, "buy") + takerSpread(cl, "sell") });
      for (const s of styles) {
        const net = s.feeFrac + s.spreadFrac - fundingFrac;
        out.push({
          symbol, longVenue: lo.venue, shortVenue: hi.venue, style: s.style, makerLeg: s.makerLeg,
          feeBps: s.feeFrac * 1e4, spreadBps: s.spreadFrac * 1e4, fundingBps: fundingFrac * 1e4, netCostBps: net * 1e4,
          costPer1m: (net / 4) * 1e6, volumePerRoundTripPerLegUsd: 4, holdHours: hold,
          basisBps: ((hi.markPx - lo.markPx) / lo.markPx) * 1e4, minDepthUsd: depth, minVolume24hUsd: minVol, rwa, flags,
          ok: flags.length === 0 && depth >= leg,
        });
      }
    }
  }
  return out.sort((a, b) => Number(b.ok) - Number(a.ok) || a.costPer1m - b.costPer1m);
}

/** Cheapest tradeable style per (symbol, venue pair). */
export function bestPerPair(opps: HedgedVolumeOpp[]): HedgedVolumeOpp[] {
  const seen = new Set<string>();
  return opps.filter((x) => { const k = `${x.symbol}:${x.longVenue}:${x.shortVenue}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
