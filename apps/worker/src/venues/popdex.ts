import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Popdex (popdex.xyz; Bitget-built DEX on its own chain, USDT collateral; ~45 crypto + ~55 RWA perps). Verified live
 * 2026-12-10. No public API docs (docs.popdex.xyz does not resolve); endpoints are the web app's own keyless reads under
 * https://app.popdex.xyz/api:
 * - GET /v1/config/symbols?category=Futures -> {code "200", data:[{symbol "BTCUSDT", baseToken "BTC" | "kPEPE" (x1000),
 *   status, assetClass "Crypto"|"Rwa", fundingInterval (HOURS), delistTime, tickSize, lotSize, minNotional, ...}]}.
 * - GET /v1/market/tickers?category=Futures&limit<=100&cursor=N -> {code, cursor, total, data:[{symbol, markPrice,
 *   fundingRate (FRACTION per funding interval = 1h), openInterest (BASE, one side), turnover24h (USD), status "Trading"}]}.
 * - GET /v1/market/orderbook?category=Futures&symbol=BTCUSDT -> {data:{asks:[[px, sizeBase]], bids}} (~100 levels, best first).
 * No public funding history found (the app reads it per account). Positive = longs pay shorts. Trading is wallet-signed;
 * not wired (paper only).
 */
const BASE = process.env.POPDEX_API ?? "https://app.popdex.xyz/api";
const CONFIG_TTL_MS = 5 * 60_000; // the app caches symbol config for 5 min too

interface PopdexSymbol { symbol: string; baseToken: string; status?: string; assetClass?: string; fundingInterval?: string; delistTime?: string | null }
interface PopdexTicker { symbol: string; markPrice?: string; fundingRate?: string; openInterest?: string; turnover24h?: string; status?: string }
interface Page<T> { code: string; msg?: string; cursor?: string; total?: string; data: T | null }

export function popdexSnapshot(t: PopdexTicker, cfg: PopdexSymbol | undefined, venue: string, now: number): MarketSnapshot | undefined {
  const status = t.status ?? cfg?.status;
  const delist = n(cfg?.delistTime);
  if (status === "Delisted" || (delist > 0 && delist <= now)) return undefined;
  const { symbol, scale } = normalizeSymbol(cfg?.baseToken ?? t.symbol);
  const raw = n(t.markPrice);
  if (!(raw > 0)) return undefined;
  const oi = n(t.openInterest);
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: raw / scale,
    fundingHourly: Number.isFinite(n(t.fundingRate)) ? n(t.fundingRate) / (n(cfg?.fundingInterval) || 1) : 0,
    fundingIntervalHours: n(cfg?.fundingInterval) || 1,
    marketOpen: status === "Trading",
    assetClass: cfg?.assetClass === "Crypto" ? "crypto" : cfg?.assetClass === "Rwa" ? "rwa" : undefined,
    openInterestUsd: Number.isFinite(oi) ? oi * raw : undefined,
    volume24hUsd: Number.isFinite(n(t.turnover24h)) ? n(t.turnover24h) : undefined,
    ts: now,
  };
}

const ok = <T>(p: Page<T>, what: string): T => {
  if (p.code !== "200" || p.data === null) throw new Error(`popdex ${what}: ${p.code} ${p.msg ?? ""}`);
  return p.data;
};

export function createPopdex(id = "popdex"): VenueAdapter {
  const bySym = new Map<string, { raw: string; scale: number }>();
  let cfg: { at: number; map: Map<string, PopdexSymbol> } | undefined;
  const config = async () => {
    if (cfg && Date.now() - cfg.at < CONFIG_TTL_MS) return cfg.map;
    const rows = ok(await getJson<Page<PopdexSymbol[]>>(`${BASE}/v1/config/symbols?category=Futures`), "symbols");
    cfg = { at: Date.now(), map: new Map(rows.map((r) => [r.symbol, r])) };
    return cfg.map;
  };
  const tickers = async () => {
    const out: PopdexTicker[] = [];
    for (let cursor = 0, pages = 0; pages < 20; pages++) {
      const p = await getJson<Page<PopdexTicker[]>>(`${BASE}/v1/market/tickers?category=Futures&limit=100${cursor ? `&cursor=${cursor}` : ""}`);
      const rows = ok(p, "tickers");
      out.push(...rows);
      const next = n(p.cursor);
      if (!rows.length || !(next > cursor) || next >= n(p.total)) break;
      cursor = next;
    }
    return out;
  };
  const raw = async (symbol: string) => {
    if (!bySym.size) await adapter.fetchMarkets();
    const m = bySym.get(symbol);
    if (!m) throw new Error(`${id}: unknown symbol ${symbol}`);
    return m;
  };
  const adapter: VenueAdapter = {
    id,
    async fetchMarkets() {
      const [map, ts] = await Promise.all([config(), tickers()]);
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      bySym.clear();
      for (const t of ts) {
        const c = map.get(t.symbol);
        const s = popdexSnapshot(t, c, id, now);
        if (!s || bySym.has(s.symbol)) continue;
        bySym.set(s.symbol, { raw: t.symbol, scale: normalizeSymbol(c?.baseToken ?? t.symbol).scale });
        out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const { raw: name, scale } = await raw(symbol);
      const b = ok(await getJson<Page<{ bids?: [string, string][]; asks?: [string, string][] }>>(
        `${BASE}/v1/market/orderbook?category=Futures&symbol=${encodeURIComponent(name)}&limit=50`), "orderbook");
      const lv = (xs: [string, string][] = []) => xs.slice(0, 50).map(([p, s]): [number, number] => [n(p) / scale, n(s) * scale]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: Date.now() } satisfies OrderBook;
    },
  };
  return adapter;
}

export const popdex = createPopdex();
