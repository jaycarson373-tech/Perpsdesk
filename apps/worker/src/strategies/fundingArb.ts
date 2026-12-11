import { CONFIG, VENUES } from "../config.js";
import type { MarketSnapshot } from "../types.js";
import type { ExecCost } from "./execCost.js";
import type { FundingHistory } from "./fundingHistory.js";
import { underlyingOpen } from "./sessions.js";

/**
 * Venues whose unlabelled markets are real-world assets. Ondo also lists ~18 crypto perps (BTC, ETH, SOL, HYPE...),
 * which it labels, so a snapshot's own assetClass wins over the venue default.
 */
const RWA_VENUES = new Set(["tradexyz", "ondo", "qfex", "entropy"]);

export interface FundingArbOpportunity {
  symbol: string;
  shortVenue: string; // venue with the HIGHER funding: we short there and get paid
  longVenue: string; // venue with the LOWER funding: we long there
  shortFundingHourly: number;
  longFundingHourly: number;
  shortIntervalHours: number;
  longIntervalHours: number;
  nextFundingTs?: number; // earliest next settlement across the two legs
  spreadHourly: number; // snapshot, interval-normalized
  realized24hHourly?: number; // what this pair actually paid over the last 24h
  realized7dHourly?: number;
  /** Hours of the last 24h we observed funding on BOTH legs (our own samples + venue history). */
  historyHours: number;
  rankHourly: number; // the spread used for ranking (conservative: min of snapshot and realized 24h when known)
  grossApr: number; // rankHourly annualized
  feeCostFrac: number; // taker fees, open + close, both legs
  execCostFrac: number; // bid/ask + slippage at size, open + close, both legs (0 when books unknown)
  netApr: number;
  breakevenHours: number;
  basisBps: number; // short-leg price premium over long leg; + helps, - hurts on entry
  minOiUsd: number;
  fillable: boolean;
  /** One leg is on a venue we're farming (CONFIG.points.farmVenues). */
  pointsEligible: boolean;
  /** Why it's actionable: "profit", "points", or null. */
  mode: "profit" | "points" | null;
  flags: string[];
}

export interface ScanOptions {
  holdHours?: number;
  history?: FundingHistory;
  costs?: Map<string, ExecCost>; // key `${venue}:${symbol}`
  now?: number;
}

const HOURS_PER_YEAR = 24 * 365;
const DAY = 24 * 3_600_000;

/**
 * Ranks every cross-venue funding spread. Rates are compared per HOUR, never raw:
 * a 4h venue at -0.20% and a 1h venue at -0.05% are the same rate (-0.05%/h), not a 0.15% spread.
 */
export function scanFundingArb(markets: MarketSnapshot[], opts: ScanOptions | number = {}): FundingArbOpportunity[] {
  const o: ScanOptions = typeof opts === "number" ? { holdHours: opts } : opts;
  const holdHours = o.holdHours ?? CONFIG.fundingArb.holdHours;
  const now = o.now ?? Date.now();

  const bySymbol = new Map<string, MarketSnapshot[]>();
  for (const m of markets) {
    if (!Number.isFinite(m.fundingHourly) || !Number.isFinite(m.markPx) || m.markPx <= 0) continue; // no price = not tradable
    (bySymbol.get(m.symbol) ?? bySymbol.set(m.symbol, []).get(m.symbol)!).push(m);
  }

  const realized = (hi: MarketSnapshot, lo: MarketSnapshot, windowMs: number) => {
    if (!o.history) return undefined;
    const a = o.history.avg(hi.venue, hi.symbol, windowMs, now), b = o.history.avg(lo.venue, lo.symbol, windowMs, now);
    if (!a || !b || Math.min(a.coverage, b.coverage) < 0.5) return undefined; // not enough observed history
    return a.hourly - b.hourly;
  };

  const cover = (m: MarketSnapshot) => o.history?.avg(m.venue, m.symbol, DAY, now)?.coverage ?? 0;
  const F = CONFIG.fundingArb;
  const rwa = new Set(markets.filter((m) => m.assetClass === "rwa" || (RWA_VENUES.has(m.venue) && m.assetClass !== "crypto")).map((m) => m.symbol));

  const out: FundingArbOpportunity[] = [];
  for (const [symbol, ms] of bySymbol) {
    if (ms.length < 2) continue;
    for (const hi of ms) {
      for (const lo of ms) {
        if (hi.venue === lo.venue || hi.fundingHourly <= lo.fundingHourly) continue;
        const spreadHourly = hi.fundingHourly - lo.fundingHourly;
        const r24 = realized(hi, lo, DAY), r7 = realized(hi, lo, 7 * DAY);
        const historyHours = 24 * Math.min(cover(hi), cover(lo));
        // Rank on the worst of now / 24h / 7d realized: a pair has to have paid consistently, not just this hour.
        // With no history (TxFlow, Imperial, new listings) we can't tell a spike from carry, so haircut the snapshot.
        const realizedKnown = [r24, r7].filter((x): x is number => x !== undefined);
        const rankHourly = realizedKnown.length ? Math.min(spreadHourly, ...realizedKnown) : spreadHourly * F.noHistoryHaircut;

        const feeCostFrac = 2 * ((VENUES[hi.venue]?.takerFee ?? 0.0005) + (VENUES[lo.venue]?.takerFee ?? 0.0005));
        const ch = o.costs?.get(`${hi.venue}:${symbol}`), cl = o.costs?.get(`${lo.venue}:${symbol}`);
        // Short leg: sell to open, buy to close. Long leg: buy to open, sell to close. Each crosses half the spread both ways.
        const execCostFrac = (ch ? 2 * ch.halfSpreadFrac + ch.sellSlipFrac + ch.buySlipFrac : 0) + (cl ? 2 * cl.halfSpreadFrac + cl.buySlipFrac + cl.sellSlipFrac : 0);
        const totalCost = feeCostFrac + execCostFrac;

        const flags: string[] = [];
        if (hi.marketOpen === false || lo.marketOpen === false) flags.push("market closed");
        else if (!underlyingOpen(symbol, rwa, now)) flags.push("underlying closed (stale oracle, gap risk at the open)");
        if (r24 !== undefined && r24 < spreadHourly * 0.5) flags.push("snapshot spike (24h realized much lower)");
        if ((ch && !ch.fillable) || (cl && !cl.fillable)) flags.push("thin book at size");
        // Listed but dead (e.g. Imperial UMA: no rate in force, OI 0, volume 0). Unknown (undefined) is not dead.
        const dead = (m: MarketSnapshot) => m.openInterestUsd === 0 || m.volume24hUsd === 0;
        if (dead(hi) || dead(lo)) flags.push("dead market (no OI or no volume)");
        // Liquidity floors for profit trades. Unknown OI counts as thin: we can't size against what we can't see.
        const k = (x: number) => `$${Math.round(x / 1000)}k`;
        const legOi = Math.min(hi.openInterestUsd ?? 0, lo.openInterestUsd ?? 0);
        if (legOi < F.minLegOiUsd) flags.push(`thin OI (${k(legOi)})`);
        const vols = [hi.volume24hUsd, lo.volume24hUsd].filter((x): x is number => x !== undefined);
        if (vols.length && Math.min(...vols) < F.minVolume24hUsd) flags.push(`low volume (${k(Math.min(...vols))}/24h)`);
        if (historyHours < F.minHistoryHours) flags.push(`no funding history (${historyHours.toFixed(0)}h/24h)`);
        if (hi.fundingIntervalHours !== lo.fundingIntervalHours) flags.push(`mixed intervals ${hi.fundingIntervalHours}h/${lo.fundingIntervalHours}h`);
        // Same ticker, very different price: almost always two different contracts (redenominated token, 1000x vs 1x,
        // different underlying). Funding on those isn't comparable and the "hedge" isn't one.
        const gap = Math.abs(hi.markPx - lo.markPx) / Math.min(hi.markPx, lo.markPx);
        if (gap > CONFIG.fundingArb.maxPriceGapPct) flags.push(`price gap ${(gap * 100).toFixed(1)}% (different contracts?)`);

        const nexts = [hi.nextFundingTs, lo.nextFundingTs].filter((x): x is number => !!x);
        out.push({
          symbol,
          shortVenue: hi.venue,
          longVenue: lo.venue,
          shortFundingHourly: hi.fundingHourly,
          longFundingHourly: lo.fundingHourly,
          shortIntervalHours: hi.fundingIntervalHours,
          longIntervalHours: lo.fundingIntervalHours,
          nextFundingTs: nexts.length ? Math.min(...nexts) : undefined,
          spreadHourly,
          realized24hHourly: r24,
          realized7dHourly: r7,
          historyHours,
          rankHourly,
          grossApr: rankHourly * HOURS_PER_YEAR,
          feeCostFrac,
          execCostFrac,
          netApr: (rankHourly * holdHours - totalCost) * (HOURS_PER_YEAR / holdHours),
          breakevenHours: rankHourly > 0 ? totalCost / rankHourly : Infinity,
          basisBps: ((hi.markPx - lo.markPx) / lo.markPx) * 1e4,
          minOiUsd: Math.min(hi.openInterestUsd ?? 0, lo.openInterestUsd ?? 0),
          fillable: !flags.includes("thin book at size"),
          pointsEligible: CONFIG.points.farmVenues.includes(hi.venue) || CONFIG.points.farmVenues.includes(lo.venue),
          mode: null,
          flags,
        });
      }
    }
  }
  for (const x of out) x.mode = classify(x);
  return out.sort((a, b) => b.netApr - a.netApr);
}

function classify(o: FundingArbOpportunity): FundingArbOpportunity["mode"] {
  if (!o.fillable || o.flags.includes("market closed") || o.flags.some((f) => f.startsWith("underlying closed")) || o.flags.some((f) => f.startsWith("dead market")) || o.flags.some((f) => f.startsWith("price gap")) || o.basisBps <= -15) return null;
  const F = CONFIG.fundingArb;
  const carry = !o.flags.some((f) => f.startsWith("thin OI") || f.startsWith("low volume") || f.startsWith("no funding history") || f.startsWith("snapshot spike"))
    && (o.realized7dHourly === undefined || o.realized7dHourly > 0) // must have paid over the week, not just today
    && o.breakevenHours <= F.maxBreakevenHours;
  if (carry && o.netApr >= F.minNetApr) return "profit";
  if (o.pointsEligible && o.netApr >= -CONFIG.points.maxCostApr) return "points";
  return null;
}

/** Profit trades first, then points trades (cheapest first). */
export const actionableFundingArb = (opps: FundingArbOpportunity[]) =>
  [...opps.filter((o) => o.mode === "profit"), ...opps.filter((o) => o.mode === "points")];
