import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Ondo Perps (ondoperps.xyz; stocks, ETFs, indices, commodities, FX and ~18 crypto perps). Verified live 2026-12-10 against
 * the OpenAPI spec at docs.ondoperps.xyz/api-reference/rest-spec.json. Base https://api.ondoperps.xyz, keyless reads:
 * - GET /v1/perps/contracts -> {success, result:[{market "BTC-USD.P", baseCurrency "BTC", disabled, isClosed (off-hours),
 *   reduceOnly, fundingRate (last settled, FRACTION per 1h), nextFundingRate (forecast), nextFundingRateTimestamp (ISO),
 *   openInterest (BASE, one side), usdVolume (24h USD), lastPrice, bid, ask, indexPrice, makerFee, takerFee, tags}]}.
 *   No mark price here.
 * - GET /v1/perps/mark_prices -> {result:{"BTC-USD.P":{markPrice, oraclePrice, inPriceDiscovery, ...}}}.
 * - GET /v1/perps/depth?market=BTC-USD.P&depth=N (max 100) -> {result:{asks:[[px, sizeBase]], bids}} (strings, best first).
 * - GET /v1/perps/funding_rate_history?market&startTime(ms)&limit -> {result:[{time ISO, fundingRate}]} newest first.
 * Funding settles hourly (docs.ondoperps.xyz/funding-rates); positive = longs pay shorts. Equity perps run at 0.5x the
 * crypto rate (baseline 0.0000063/h vs 0.0000125/h). /v1/perps/fee_tiers answers 403 forbidden_country from here.
 * Trading needs a SIWE JWT or an API key; not wired (paper only).
 */
const BASE = process.env.ONDO_API ?? "https://api.ondoperps.xyz";

interface OndoContract {
  market: string;
  baseCurrency: string;
  disabled?: boolean;
  isClosed?: boolean;
  reduceOnly?: boolean;
  fundingRate?: string;
  nextFundingRate?: string;
  nextFundingRateTimestamp?: string;
  openInterest?: string;
  usdVolume?: string;
  tags?: string[] | null; // "Crypto" | "Stock" | "ETF" | "Index" | "Commodity" | "FX" | "Pre-IPO"
}
interface OndoMark { markPrice?: string }
type Wrapped<T> = { success?: boolean; result: T };

export function ondoSnapshot(c: OndoContract, mark: OndoMark | undefined, venue: string, now: number): MarketSnapshot | undefined {
  if (c.disabled) return undefined; // delisted or not launched (lastPrice 0, no book)
  const { symbol, scale } = normalizeSymbol(c.baseCurrency);
  const raw = n(mark?.markPrice);
  if (!(raw > 0)) return undefined;
  const px = raw / scale;
  const next = n(c.nextFundingRate);
  const nextTs = Date.parse(c.nextFundingRateTimestamp ?? "");
  const oi = n(c.openInterest);
  return {
    venue,
    symbol,
    markPx: px,
    midPx: px,
    fundingHourly: Number.isFinite(n(c.fundingRate)) ? n(c.fundingRate) : 0,
    nextFundingHourly: Number.isFinite(next) ? next : undefined,
    fundingIntervalHours: 1,
    nextFundingTs: Number.isFinite(nextTs) ? nextTs : undefined,
    marketOpen: !c.isClosed && !c.reduceOnly,
    assetClass: c.tags?.length ? (c.tags.includes("Crypto") ? "crypto" : "rwa") : undefined,
    openInterestUsd: Number.isFinite(oi) ? oi * raw : undefined,
    volume24hUsd: Number.isFinite(n(c.usdVolume)) ? n(c.usdVolume) : undefined,
    ts: now,
  };
}

export function createOndo(id = "ondo"): VenueAdapter {
  const bySym = new Map<string, { market: string; scale: number }>();
  const raw = async (symbol: string) => {
    if (!bySym.size) await adapter.fetchMarkets();
    const m = bySym.get(symbol);
    if (!m) throw new Error(`${id}: unknown symbol ${symbol}`);
    return m;
  };
  const adapter: VenueAdapter = {
    id,
    async fetchMarkets() {
      const [cs, marks] = await Promise.all([
        getJson<Wrapped<OndoContract[]>>(`${BASE}/v1/perps/contracts`),
        getJson<Wrapped<Record<string, OndoMark>>>(`${BASE}/v1/perps/mark_prices`),
      ]);
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      bySym.clear();
      for (const c of cs.result ?? []) {
        const s = ondoSnapshot(c, marks.result?.[c.market], id, now);
        if (!s || bySym.has(s.symbol)) continue;
        bySym.set(s.symbol, { market: c.market, scale: normalizeSymbol(c.baseCurrency).scale });
        out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const { market, scale } = await raw(symbol);
      const b = await getJson<Wrapped<{ bids?: [string, string][]; asks?: [string, string][] }>>(
        `${BASE}/v1/perps/depth?market=${encodeURIComponent(market)}&depth=50`);
      const lv = (xs: [string, string][] = []) => xs.map(([p, s]): [number, number] => [n(p) / scale, n(s) * scale]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.result?.bids), asks: lv(b.result?.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const { market } = await raw(symbol);
      const h = Math.max(Math.ceil(hours), 1);
      const r = await getJson<Wrapped<{ time: string; fundingRate: string }[]>>(
        `${BASE}/v1/perps/funding_rate_history?market=${encodeURIComponent(market)}&startTime=${Date.now() - h * 3_600_000}&limit=${Math.min(h + 2, 1000)}`);
      return (r.result ?? []).map((x) => ({ ts: Date.parse(x.time), hourly: n(x.fundingRate) }))
        .filter((x) => Number.isFinite(x.ts) && Number.isFinite(x.hourly)).sort((a, b) => a.ts - b.ts);
    },
  };
  return adapter;
}

export const ondo = createOndo();
