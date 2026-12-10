import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { RollingCache } from "./rolling.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Aster (asterdex.com, "Pro" orderbook perps). Binance-futures-style public REST, no key. Verified live 2026-12-10.
 *   https://fapi.asterdex.com (ASTER_API to override). Docs: docs.asterdexcorp.com (docs.asterdex.com redirects there).
 * - GET /fapi/v1/exchangeInfo -> symbols[]: symbol "BTCUSDT" | "1000PEPEUSDT" | "BTCUSD1" | "BTCU", baseAsset, quoteAsset
 *   (USDT, USD1, USDC, U), status TRADING | SETTLING (being delisted) | PENDING_TRADING, contractType PERPETUAL.
 * - GET /fapi/v1/premiumIndex -> [{symbol, markPrice, lastFundingRate (FRACTION per funding interval), nextFundingTime ms}].
 * - GET /fapi/v1/fundingInfo -> [{symbol, fundingIntervalHours (1/2/4/8, per market; Aster changes it without notice
 *   when a market hits its cap), fundingFeeCap, fundingFeeFloor}]. Missing = default 8h.
 * - GET /fapi/v1/ticker/24hr -> [{symbol, quoteVolume (USD)}]. No OI in it.
 * - GET /fapi/v1/openInterest?symbol= -> {openInterest (BASE contracts, one side)}: one market per call, so OI is
 *   refreshed a batch at a time (RollingCache), most-traded first; a market has no OI until its first refresh.
 * - GET /fapi/v1/depth?symbol=&limit=50, GET /fapi/v1/fundingRate?symbol=&startTime=&limit= (oldest first, per interval).
 * Rate limit 2400 weight/min per IP (exchangeInfo.rateLimits). Positive funding = longs pay shorts.
 * Units cross-checked 2026-12-10 against arbxyz.com/api/funding (BTC 0.008164%/8h == lastFundingRate 0.00008164).
 * Trading = API key + signer; not wired (paper only).
 */
const BASE = process.env.ASTER_API ?? "https://fapi.asterdex.com";
const META_TTL_MS = 10 * 60_000;
const TICKER_TTL_MS = 30_000;
/** One market per normalized base: USDT first, then the stablecoin-quoted duplicates. */
const QUOTE_RANK: Record<string, number> = { USDT: 0, USDC: 1, USD1: 2, U: 3 };

export interface AsterSymbolInfo { symbol: string; baseAsset: string; quoteAsset: string; status: string; contractType: string }
export interface AsterPremium { symbol: string; markPrice: string; lastFundingRate: string; nextFundingTime: number }
interface AsterFundingInfo { symbol: string; fundingIntervalHours: number }
interface AsterTicker { symbol: string; quoteVolume: string }

/** Live USD-ish perps, one per normalized base (best quote wins). */
export function asterMarkets(symbols: AsterSymbolInfo[]): Map<string, AsterSymbolInfo> {
  const out = new Map<string, AsterSymbolInfo>();
  for (const s of symbols) {
    if (s.status !== "TRADING" || s.contractType !== "PERPETUAL" || !(s.quoteAsset in QUOTE_RANK)) continue;
    const sym = normalizeSymbol(s.baseAsset).symbol;
    const cur = out.get(sym);
    if (!cur || QUOTE_RANK[s.quoteAsset] < QUOTE_RANK[cur.quoteAsset]) out.set(sym, s);
  }
  return out;
}

export function asterSnapshot(s: AsterSymbolInfo, p: AsterPremium, intervalH: number, venue: string, now: number,
  oiBase?: number, quoteVolume?: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(s.baseAsset);
  const raw = n(p.markPrice);
  if (!(raw > 0)) return undefined;
  const r = n(p.lastFundingRate);
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: raw / scale,
    fundingHourly: Number.isFinite(r) ? r / intervalH : 0,
    fundingIntervalHours: intervalH,
    nextFundingTs: p.nextFundingTime > 0 ? p.nextFundingTime : undefined,
    marketOpen: s.status === "TRADING",
    openInterestUsd: oiBase !== undefined && Number.isFinite(oiBase) ? oiBase * raw : undefined,
    volume24hUsd: quoteVolume !== undefined && Number.isFinite(quoteVolume) ? quoteVolume : undefined,
    ts: now,
  };
}

/** Per-hour history from per-interval rates. The interval is read from the gap to the previous settlement (Aster
 * moves markets between 8h/4h/1h), falling back to `intervalH` for the first row. Input and output oldest first. */
export function asterHistory(rows: { fundingTime: number; fundingRate: string }[], intervalH: number) {
  const xs = [...rows].sort((a, b) => a.fundingTime - b.fundingTime);
  return xs.map((x, i) => {
    const gap = i > 0 ? Math.round((x.fundingTime - xs[i - 1].fundingTime) / 3_600_000) : 0;
    const h = gap >= 1 && gap <= 8 ? gap : intervalH;
    return { ts: x.fundingTime, hourly: n(x.fundingRate) / h };
  }).filter((x) => Number.isFinite(x.hourly));
}

export function createAster(base = BASE, id = "aster"): VenueAdapter {
  let meta: { at: number; markets: Map<string, AsterSymbolInfo>; interval: Map<string, number> } | undefined;
  let tickers: { at: number; vol: Map<string, number> } | undefined;
  const oi = new RollingCache<number>(
    async (sym) => n((await getJson<{ openInterest: string }>(`${base}/fapi/v1/openInterest?symbol=${encodeURIComponent(sym)}`)).openInterest),
    { perCall: 40, concurrency: 8, ttlMs: 120_000 },
  );
  const loadMeta = async () => {
    if (meta && Date.now() - meta.at < META_TTL_MS) return meta;
    const [info, fi] = await Promise.all([
      getJson<{ symbols: AsterSymbolInfo[] }>(`${base}/fapi/v1/exchangeInfo`, undefined, 15_000),
      getJson<AsterFundingInfo[]>(`${base}/fapi/v1/fundingInfo`).catch((): AsterFundingInfo[] => []),
    ]);
    meta = { at: Date.now(), markets: asterMarkets(info.symbols ?? []), interval: new Map(fi.map((x) => [x.symbol, n(x.fundingIntervalHours)])) };
    return meta;
  };
  const intervalOf = (raw: string) => { const h = meta?.interval.get(raw); return h && h > 0 ? h : 8; };
  const loadTickers = async () => {
    if (tickers && Date.now() - tickers.at < TICKER_TTL_MS) return tickers;
    const t = await getJson<AsterTicker[]>(`${base}/fapi/v1/ticker/24hr`).catch((): AsterTicker[] => []);
    tickers = { at: Date.now(), vol: new Map(t.map((x) => [x.symbol, n(x.quoteVolume)])) };
    return tickers;
  };
  const market = async (symbol: string) => {
    const m = (await loadMeta()).markets.get(symbol);
    if (!m) throw new Error(`aster: unknown symbol ${symbol}`);
    return { raw: m.symbol, k: normalizeSymbol(m.baseAsset).scale };
  };
  return {
    id,
    async fetchMarkets() {
      const [{ markets }, prem, { vol }] = await Promise.all([loadMeta(), getJson<AsterPremium[]>(`${base}/fapi/v1/premiumIndex`), loadTickers()]);
      const live = [...markets.values()];
      // Most-traded first, so the markets worth trading get OI within the first tick or two.
      await oi.refresh(live.map((m) => m.symbol).sort((a, b) => (vol.get(b) || 0) - (vol.get(a) || 0)));
      const byRaw = new Map(prem.map((p) => [p.symbol, p]));
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const m of live) {
        const p = byRaw.get(m.symbol);
        if (!p) continue;
        const s = asterSnapshot(m, p, intervalOf(m.symbol), id, now, oi.get(m.symbol), vol.get(m.symbol));
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const { raw, k } = await market(symbol);
      const b = await getJson<{ bids?: [string, string][]; asks?: [string, string][] }>(`${base}/fapi/v1/depth?symbol=${encodeURIComponent(raw)}&limit=50`);
      const lv = (xs: [string, string][] = []) => xs.map(([p, s]): [number, number] => [n(p) / k, n(s) * k]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const { raw } = await market(symbol);
      const start = Date.now() - Math.max(hours, 1) * 3_600_000;
      const rows = await getJson<{ fundingTime: number; fundingRate: string }[]>(
        `${base}/fapi/v1/fundingRate?symbol=${encodeURIComponent(raw)}&startTime=${start}&limit=1000`);
      return asterHistory(rows, intervalOf(raw));
    },
  };
}

export const aster = createAster();
