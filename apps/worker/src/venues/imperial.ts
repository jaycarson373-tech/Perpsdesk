import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Imperial (imperial.trade, Solana) via its public REST API. Verified live 2026-12-10.
 *   base: https://api.imperial.trade/api/v1 (the web app uses api.imperial.space, same backend)
 * - GET /armada/markets: symbol, markPrice, imperialFundingRate1hPct (the rate Imperial actually charges, in PERCENT
 *   per hour; null = no rate in force), openInterest (BASE units, longs + shorts), volume24hUsd (Imperial's own),
 *   maxLeverage (net of fees), minQuoteAmount ($10), minBaseAmount, priceDecimals, reduceOnly.
 *   dailyQuoteTokenVolume / fundingRate1hPct belong to the reference venue, not Imperial; ignored.
 * - GET /armada/orderbook?asset=BTC&depth=N: aggregated levels {price,size}; depth max 200.
 * Funding accrues every second on ENTRY notional and settles when the position changes; there is no settlement time
 * and no public per-market funding history. Fee 1 bp on open and 1 bp on close (no maker/taker split).
 * Orders are matched off-chain against the Lighter + Hyperliquid books, so "maker" does not exist here.
 * Trading needs a wallet-signed JWT; not wired (paper only).
 */
const BASE = process.env.IMPERIAL_API ?? "https://api.imperial.trade/api/v1";

interface ImperialMarket {
  symbol: string;
  marketId: number;
  markPrice: number | null;
  indexPrice?: number | null;
  imperialFundingRate1hPct: number | null;
  /** The reference venue's rate. Where Imperial has no rate of its own yet, it charges close to this once OI builds. */
  fundingRate1hPct?: number | null;
  openInterest?: number | null;
  volume24hUsd?: number | null;
  maxLeverage?: number;
  minQuoteAmount?: number;
  minBaseAmount?: number;
  priceDecimals?: number;
  reduceOnly?: boolean;
}
interface ImperialBook { bids: { price: number; size: number }[]; asks: { price: number; size: number }[]; mid?: number }

export function imperialSnapshot(m: ImperialMarket, venue: string, now: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(m.symbol);
  const raw = n(m.markPrice);
  if (!(raw > 0)) return undefined;
  const px = raw / scale; // per 1 coin ("1000BONK" quotes per 1000)
  return {
    venue,
    symbol,
    markPx: px,
    midPx: px,
    // No Imperial rate in force (no OI yet) is NOT 0%: once we hold a position it charges close to the reference rate.
    fundingHourly: n(m.imperialFundingRate1hPct ?? m.fundingRate1hPct ?? 0) / 100,
    fundingIntervalHours: 1, // continuous accrual, quoted per hour
    marketOpen: !m.reduceOnly,
    openInterestUsd: m.openInterest == null ? undefined : n(m.openInterest) * raw,
    volume24hUsd: m.volume24hUsd == null ? undefined : n(m.volume24hUsd),
    ts: now,
  };
}

export function createImperial(id = "imperial"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; minOrderUsd: number; minBase: number; maxLeverage: number; hasFunding: boolean } | undefined;
} {
  const bySym = new Map<string, ImperialMarket>();
  const load = async () => {
    const ms = await getJson<ImperialMarket[]>(`${BASE}/armada/markets`);
    for (const m of ms) bySym.set(normalizeSymbol(m.symbol).symbol, m);
    return ms;
  };
  return {
    id,
    async fetchMarkets() {
      const ms = await load();
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const m of ms) {
        const s = imperialSnapshot(m, id, now);
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      if (!bySym.size) await load();
      const raw = bySym.get(symbol)?.symbol ?? symbol;
      const { scale } = normalizeSymbol(raw);
      const r = await getJson<ImperialBook>(`${BASE}/armada/orderbook?asset=${encodeURIComponent(raw)}&depth=50`);
      const lv = (xs: { price: number; size: number }[]) =>
        xs.map((l): [number, number] => [n(l.price) / scale, n(l.size) * scale]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(r.bids ?? []), asks: lv(r.asks ?? []), ts: Date.now() } satisfies OrderBook;
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      return {
        tick: 10 ** -(m.priceDecimals ?? 2) / normalizeSymbol(m.symbol).scale, minOrderUsd: n(m.minQuoteAmount), minBase: n(m.minBaseAmount) * normalizeSymbol(m.symbol).scale,
        maxLeverage: n(m.maxLeverage), hasFunding: m.imperialFundingRate1hPct != null,
      };
    },
  };
}

export const imperial = createImperial();
