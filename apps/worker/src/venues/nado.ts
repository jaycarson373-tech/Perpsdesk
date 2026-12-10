import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n, postJson } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Nado (nado.xyz; Vertex team, Ink L2, USDT0 collateral). Verified live 2026-12-10 against docs.nado.xyz.
 * Unified host https://api.prod.nado.xyz (legacy gateway.prod.nado.xyz / archive.prod.nado.xyz). The gateway refuses
 * requests without Accept-Encoding gzip/br/deflate (Node's fetch sends it).
 * - GET /gateway/v1/query?type=symbols -> {data:{symbols:{"BTC-PERP":{type "perp"|"spot", product_id, trading_status
 *   "live"|"reduce_only"|"post_only"|"not_tradable", taker_fee_rate_x18, maker_fee_rate_x18, ...}}}}.
 * - GET /archive/v2/contracts?edge=false -> {"BTC-PERP_USDT0":{product_id, base_currency "BTC-PERP" | "kPEPE-PERP" (x1000),
 *   mark_price, funding_rate (predicted 24-HOUR rate: /24 for hourly, per the docs), funding_interval_minutes (60),
 *   next_funding_rate_timestamp (s), open_interest (BASE, BOTH sides), long_open_interest (= half), quote_volume (24h USDT0)}}.
 * - GET /gateway/v2/orderbook?ticker_id=BTC-PERP_USDT0&depth=N -> {bids:[[px, sizeBase]], asks, timestamp(ms)} best first.
 * - POST /archive/v1 {funding_rate_history:{product_id, start_time(s), limit<=1000}} -> {funding_rates:[{timestamp(s),
 *   funding_rate_x18}]} oldest first; realized HOURLY rate x 1e18.
 * Positive = longs pay shorts. Trading = EIP-712 signed executes (linked signer); not wired (paper only).
 */
const BASE = process.env.NADO_API ?? "https://api.prod.nado.xyz";
const X18 = 1e18;

interface NadoSymbol { type: string; product_id: number; symbol: string; trading_status: string }
interface NadoContract {
  product_id: number;
  ticker_id: string;
  base_currency: string;
  mark_price?: number;
  funding_rate?: number;
  funding_interval_minutes?: number;
  next_funding_rate_timestamp?: number;
  open_interest?: number;
  long_open_interest?: number;
  quote_volume?: number;
}

export function nadoSnapshot(c: NadoContract, status: string | undefined, venue: string, now: number): MarketSnapshot | undefined {
  if (status === undefined || status === "not_tradable") return undefined; // unlisted or delisted
  const { symbol, scale } = normalizeSymbol(c.base_currency);
  const raw = n(c.mark_price);
  if (!(raw > 0)) return undefined;
  const r24 = n(c.funding_rate);
  const longOi = Number.isFinite(n(c.long_open_interest)) ? n(c.long_open_interest) : n(c.open_interest) / 2;
  const next = n(c.next_funding_rate_timestamp);
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: raw / scale,
    fundingHourly: Number.isFinite(r24) ? r24 / 24 : 0,
    fundingIntervalHours: n(c.funding_interval_minutes) / 60 || 1,
    nextFundingTs: next > 0 ? next * 1000 : undefined,
    marketOpen: status === "live", // reduce_only and post_only cannot take
    openInterestUsd: Number.isFinite(longOi) ? longOi * raw : undefined,
    volume24hUsd: Number.isFinite(n(c.quote_volume)) ? n(c.quote_volume) : undefined,
    ts: now,
  };
}

export function createNado(id = "nado"): VenueAdapter {
  const bySym = new Map<string, { ticker: string; productId: number; scale: number }>();
  const raw = async (symbol: string) => {
    if (!bySym.size) await adapter.fetchMarkets();
    const m = bySym.get(symbol);
    if (!m) throw new Error(`${id}: unknown symbol ${symbol}`);
    return m;
  };
  const adapter: VenueAdapter = {
    id,
    async fetchMarkets() {
      const [syms, cs] = await Promise.all([
        getJson<{ data?: { symbols?: Record<string, NadoSymbol> } }>(`${BASE}/gateway/v1/query?type=symbols`),
        getJson<Record<string, NadoContract>>(`${BASE}/archive/v2/contracts?edge=false`),
      ]);
      const status = new Map<number, string>();
      for (const s of Object.values(syms.data?.symbols ?? {})) if (s.type === "perp") status.set(s.product_id, s.trading_status);
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      bySym.clear();
      for (const c of Object.values(cs)) {
        const s = nadoSnapshot(c, status.get(c.product_id), id, now);
        if (!s || bySym.has(s.symbol)) continue;
        bySym.set(s.symbol, { ticker: c.ticker_id, productId: c.product_id, scale: normalizeSymbol(c.base_currency).scale });
        out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const { ticker, scale } = await raw(symbol);
      const b = await getJson<{ bids?: [number, number][]; asks?: [number, number][]; timestamp?: number }>(
        `${BASE}/gateway/v2/orderbook?ticker_id=${encodeURIComponent(ticker)}&depth=50`);
      const lv = (xs: [number, number][] = []) => xs.map(([p, s]): [number, number] => [n(p) / scale, n(s) * scale]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: b.timestamp ?? Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const { productId } = await raw(symbol);
      const h = Math.max(Math.ceil(hours), 1);
      const r = await postJson<{ funding_rates?: { timestamp: string | number; funding_rate_x18: string }[] }>(`${BASE}/archive/v1`, {
        funding_rate_history: { product_id: productId, start_time: Math.floor(Date.now() / 1000) - h * 3600, limit: Math.min(h + 1, 1000) },
      });
      return (r.funding_rates ?? []).map((x) => ({ ts: n(x.timestamp) * 1000, hourly: n(x.funding_rate_x18) / X18 }))
        .filter((x) => Number.isFinite(x.ts) && Number.isFinite(x.hourly)).sort((a, b) => a.ts - b.ts);
    },
  };
  return adapter;
}

export const nado = createNado();
