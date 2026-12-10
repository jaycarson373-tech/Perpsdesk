import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Phoenix perps (Ellipsis Labs, Solana) via its public REST API. Verified live 2026-12-10.
 *   base https://perp-api.phoenix.trade (no devnet). Symbols are bare tickers: "SOL", "BTC", "kPEPE" ("SOL-PERP" 404s).
 * - GET /v1/view/exchange/markets: symbol, marketStatus (active|postOnly|paused|closed|...), tickSize, baseLotsDecimals,
 *   takerFee/makerFee (fractions), leverageTiers[0].maxLeverage. USD tick = tickSize * 10^(baseLotsDecimals - 6).
 * - GET /v1/markets/stats/latest -> {markets:[{symbol, mark_price, oracle_price, open_interest (BASE), day_volume_usd,
 *   current_funding_rate (PERCENT per 1h), eight_hour_funding_rate (%), annualized_funding_rate (%)}]}.
 * - GET /v1/view/orderbook/{sym} -> {mid, bids:[[px, sizeBase]], asks} (CLOB + spline AMM, aggregated).
 * - GET /v1/funding/{sym}/rates?startTime&endTime (ms) -> {rates:[{timestamp (s), fundingRatePercentage (% per 1h)}]}.
 *   (Do NOT use /funding/overview fundingRate: its units differ per market.)
 * Positive funding = longs pay shorts. Fees: taker 3.5 bps, maker 0.5 bps (FX 1/10). No points program; Tailwind
 * rebates 10% of funding paid on majors. Trading = signed Solana tx (trade-only delegate possible); exchange is gated.
 */
const BASE = process.env.PHOENIX_API ?? "https://perp-api.phoenix.trade";

interface PhxMarket {
  symbol: string;
  marketStatus: string;
  tickSize?: number;
  baseLotsDecimals?: number;
  takerFee?: number;
  makerFee?: number;
  leverageTiers?: { maxLeverage: number }[];
}
interface PhxStats {
  symbol: string;
  mark_price: number;
  oracle_price?: number;
  open_interest?: number;
  day_volume_usd?: number;
  current_funding_rate?: number;
}

export function phoenixSnapshot(m: PhxMarket | undefined, s: PhxStats, venue: string, now: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(s.symbol);
  const raw = n(s.mark_price);
  if (!(raw > 0)) return undefined;
  const px = raw / scale;
  const oi = n(s.open_interest);
  const hourStart = Math.floor(now / 3_600_000) * 3_600_000;
  return {
    venue,
    symbol,
    markPx: px,
    midPx: px,
    fundingHourly: Number.isFinite(n(s.current_funding_rate)) ? n(s.current_funding_rate) / 100 : 0,
    fundingIntervalHours: 1,
    nextFundingTs: hourStart + 3_600_000, // settles on the hour
    marketOpen: (m?.marketStatus ?? "active") === "active",
    openInterestUsd: Number.isFinite(oi) ? oi * raw : undefined,
    volume24hUsd: Number.isFinite(n(s.day_volume_usd)) ? n(s.day_volume_usd) : undefined,
    ts: now,
  };
}

export const phoenixTick = (m: PhxMarket) => n(m.tickSize) * 10 ** ((m.baseLotsDecimals ?? 0) - 6);

export function createPhoenix(id = "phoenix"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; lot: number; maxLeverage: number; takerFee: number; makerFee: number } | undefined;
} {
  const bySym = new Map<string, PhxMarket>();
  let marketsAt = 0;
  const loadMarkets = async () => {
    if (bySym.size && Date.now() - marketsAt < 300_000) return;
    const ms = await getJson<PhxMarket[]>(`${BASE}/v1/view/exchange/markets`);
    bySym.clear();
    for (const m of ms) bySym.set(normalizeSymbol(m.symbol).symbol, m);
    marketsAt = Date.now();
  };
  return {
    id,
    async fetchMarkets() {
      const [, st] = await Promise.all([loadMarkets(), getJson<{ markets: PhxStats[] }>(`${BASE}/v1/markets/stats/latest`)]);
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const s of st.markets ?? []) {
        const snap = phoenixSnapshot(bySym.get(normalizeSymbol(s.symbol).symbol), s, id, now);
        if (snap) out.push(snap);
      }
      return out;
    },
    async fetchBook(symbol) {
      await loadMarkets();
      const raw = bySym.get(symbol)?.symbol ?? symbol;
      const k = normalizeSymbol(raw).scale;
      const b = await getJson<{ bids?: [number, number][]; asks?: [number, number][] }>(`${BASE}/v1/view/orderbook/${encodeURIComponent(raw)}`);
      const lv = (xs: [number, number][] = []) => xs.map(([p, s]): [number, number] => [n(p) / k, n(s) * k]).filter(([p, s]) => p > 0 && s > 0).slice(0, 50);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      await loadMarkets();
      const raw = bySym.get(symbol)?.symbol ?? symbol;
      const end = Date.now();
      const start = end - Math.max(hours, 1) * 3_600_000;
      const r = await getJson<{ rates?: { timestamp: number; fundingRatePercentage: string }[] }>(
        `${BASE}/v1/funding/${encodeURIComponent(raw)}/rates?startTime=${start}&endTime=${end}&limit=${Math.min(Math.ceil(hours) + 1, 10000)}`);
      return (r.rates ?? []).map((x) => ({ ts: x.timestamp * 1000, hourly: n(x.fundingRatePercentage) / 100 }))
        .filter((x) => Number.isFinite(x.hourly)).sort((a, b) => a.ts - b.ts);
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      const k = normalizeSymbol(m.symbol).scale;
      return {
        tick: phoenixTick(m) / k, lot: 10 ** -(m.baseLotsDecimals ?? 0) * k, maxLeverage: n(m.leverageTiers?.[0]?.maxLeverage),
        takerFee: n(m.takerFee), makerFee: n(m.makerFee),
      };
    },
  };
}

export const phoenix = createPhoenix();
