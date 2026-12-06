import { CONFIG, VENUES } from "../config.js";
import type { MarketSnapshot } from "../types.js";

export interface FundingArbOpportunity {
  symbol: string;
  shortVenue: string; // venue with the HIGHER funding: we short there and get paid
  longVenue: string; // venue with the LOWER funding: we long there
  shortFundingHourly: number;
  longFundingHourly: number;
  spreadHourly: number;
  grossApr: number;
  feeCostFrac: number; // round trip, both legs, as a fraction of notional
  netApr: number; // gross APR minus fees amortized over holdHours
  breakevenHours: number;
  basisBps: number; // short-leg price premium over long leg; + helps, - hurts on entry
  minOiUsd: number;
}

const HOURS_PER_YEAR = 24 * 365;

/** Rank every cross-venue funding spread for every symbol listed on 2+ venues. */
export function scanFundingArb(markets: MarketSnapshot[], holdHours = CONFIG.fundingArb.holdHours): FundingArbOpportunity[] {
  const bySymbol = new Map<string, MarketSnapshot[]>();
  for (const m of markets) {
    if (!Number.isFinite(m.fundingHourly) || !Number.isFinite(m.markPx)) continue;
    (bySymbol.get(m.symbol) ?? bySymbol.set(m.symbol, []).get(m.symbol)!).push(m);
  }

  const out: FundingArbOpportunity[] = [];
  for (const [symbol, ms] of bySymbol) {
    if (ms.length < 2) continue;
    for (const hi of ms) {
      for (const lo of ms) {
        if (hi.venue === lo.venue || hi.fundingHourly <= lo.fundingHourly) continue;
        const spreadHourly = hi.fundingHourly - lo.fundingHourly;
        // Taker in + taker out on both legs.
        const feeCostFrac = 2 * ((VENUES[hi.venue]?.takerFee ?? 0.0005) + (VENUES[lo.venue]?.takerFee ?? 0.0005));
        const grossApr = spreadHourly * HOURS_PER_YEAR;
        const netApr = (spreadHourly * holdHours - feeCostFrac) * (HOURS_PER_YEAR / holdHours);
        out.push({
          symbol,
          shortVenue: hi.venue,
          longVenue: lo.venue,
          shortFundingHourly: hi.fundingHourly,
          longFundingHourly: lo.fundingHourly,
          spreadHourly,
          grossApr,
          feeCostFrac,
          netApr,
          breakevenHours: feeCostFrac / spreadHourly,
          basisBps: ((hi.markPx - lo.markPx) / lo.markPx) * 1e4,
          minOiUsd: Math.min(hi.openInterestUsd ?? 0, lo.openInterestUsd ?? 0),
        });
      }
    }
  }
  return out.sort((a, b) => b.netApr - a.netApr);
}

export const actionableFundingArb = (opps: FundingArbOpportunity[]) =>
  opps.filter((o) => o.netApr >= CONFIG.fundingArb.minNetApr && o.basisBps > -15);
