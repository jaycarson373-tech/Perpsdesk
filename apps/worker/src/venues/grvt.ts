import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { n, postJson } from "./http.js";
import { RollingCache } from "./rolling.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * GRVT (grvt.io, ZK chain, USDT). Public market-data REST, all POST + JSON, no key. Verified live 2026-12-10.
 *   https://market-data.grvt.io (GRVT_MARKET_DATA to override). api-docs.grvt.io answers 403 from here; units below are
 *   from help.grvt.io ("Funding Rate Mechanism"), the docs' funding-rate schema ("expressed in percentage points") and
 *   a cross-check against arbxyz.com/api/funding.
 * - /full/v1/instruments {kind:["PERPETUAL"], is_active:true, limit} -> result[]: instrument "BTC_USDT_Perp" |
 *   "KPEPE_USDT_Perp" (x1000), base, quote, status ACTIVE, funding_interval_hours (1/4/8 per market), tick_size, min_size.
 * - /full/v1/ticker {instrument} -> result: mark_price, mid_price, funding_rate (PERCENT per that market's interval:
 *   8h baseline 0.01, 4h baseline 0.005; funding_rate_8h_curr is the same number despite its name), next_funding_time
 *   (ns), open_interest (BASE, one side), buy/sell_volume_24h_q (USD; total = sum), status. One market per call, so
 *   tickers are refreshed 40 at a time (all of them on the first call) and each snapshot carries its ticker's time.
 *   TradFi perps trade 24/7 here (EWMA marks off-hours); `session` reads REGULAR at all hours, so it is ignored.
 * - /full/v1/book {instrument, depth 10|50|100...}; /full/v1/funding {instrument, start_time ns, limit} -> result[]
 *   newest first, {funding_rate (% per interval), funding_time ns, funding_interval_hours}.
 * Positive funding = longs pay shorts. Trading = API key + EIP-712 signed orders; not wired (paper only).
 */
const BASE = process.env.GRVT_MARKET_DATA ?? "https://market-data.grvt.io";
const META_TTL_MS = 10 * 60_000;
const NS = 1e6; // ns -> ms

export interface GrvtInstrument { instrument: string; base: string; quote: string; kind: string; status?: string; funding_interval_hours?: number; tick_size?: string; min_size?: string }
export interface GrvtTicker {
  event_time?: string; instrument: string; mark_price?: string; mid_price?: string; funding_rate?: string;
  next_funding_time?: string; open_interest?: string; buy_volume_24h_q?: string; sell_volume_24h_q?: string; status?: string;
}

export function grvtSnapshot(i: GrvtInstrument, t: GrvtTicker, venue: string, now: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(i.base);
  const raw = n(t.mark_price);
  if (!(raw > 0)) return undefined;
  const intervalH = n(i.funding_interval_hours) > 0 ? n(i.funding_interval_hours) : 8;
  const pct = n(t.funding_rate);
  const mid = n(t.mid_price);
  const oi = n(t.open_interest);
  const vol = n(t.buy_volume_24h_q) + n(t.sell_volume_24h_q);
  const next = n(t.next_funding_time) / NS;
  const ts = n(t.event_time) / NS;
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: mid > 0 ? mid / scale : raw / scale,
    fundingHourly: Number.isFinite(pct) ? pct / 100 / intervalH : 0,
    fundingIntervalHours: intervalH,
    nextFundingTs: next > 0 ? next : undefined,
    marketOpen: (t.status ?? i.status) === "ACTIVE",
    openInterestUsd: Number.isFinite(oi) ? oi * raw : undefined,
    volume24hUsd: Number.isFinite(vol) ? vol : undefined,
    ts: ts > 0 ? ts : now,
  };
}

export function createGrvt(base = BASE, id = "grvt"): VenueAdapter {
  let meta: { at: number; bySym: Map<string, GrvtInstrument> } | undefined;
  const tickers = new RollingCache<GrvtTicker>(
    async (inst) => (await postJson<{ result: GrvtTicker }>(`${base}/full/v1/ticker`, { instrument: inst })).result,
    { perCall: 40, concurrency: 8, ttlMs: 0 },
  );
  const loadMeta = async () => {
    if (meta && Date.now() - meta.at < META_TTL_MS) return meta;
    const r = await postJson<{ result: GrvtInstrument[] }>(`${base}/full/v1/instruments`, { kind: ["PERPETUAL"], is_active: true, limit: 1000 });
    const bySym = new Map<string, GrvtInstrument>();
    for (const i of r.result ?? []) {
      if (i.kind !== "PERPETUAL" || i.quote !== "USDT" || (i.status && i.status !== "ACTIVE")) continue;
      const sym = normalizeSymbol(i.base).symbol;
      if (!bySym.has(sym)) bySym.set(sym, i);
    }
    meta = { at: Date.now(), bySym };
    return meta;
  };
  const inst = async (symbol: string) => {
    const i = (await loadMeta()).bySym.get(symbol);
    if (!i) throw new Error(`grvt: unknown symbol ${symbol}`);
    return i;
  };
  return {
    id,
    async fetchMarkets() {
      const is = [...(await loadMeta()).bySym.values()];
      const names = is.map((i) => i.instrument);
      await tickers.refresh(names, tickers.size ? undefined : names.length);
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const i of is) {
        const t = tickers.get(i.instrument);
        const s = t && grvtSnapshot(i, t, id, now);
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const i = await inst(symbol);
      const k = normalizeSymbol(i.base).scale;
      const r = await postJson<{ result: { event_time?: string; bids?: { price: string; size: string }[]; asks?: { price: string; size: string }[] } }>(
        `${base}/full/v1/book`, { instrument: i.instrument, depth: 50 });
      const lv = (xs: { price: string; size: string }[] = []) => xs.map((l): [number, number] => [n(l.price) / k, n(l.size) * k]).filter(([p, s]) => p > 0 && s > 0);
      const ts = n(r.result?.event_time) / NS;
      return { venue: id, symbol, bids: lv(r.result?.bids), asks: lv(r.result?.asks), ts: ts > 0 ? ts : Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const i = await inst(symbol);
      const startNs = `${Math.round(Date.now() - Math.max(hours, 1) * 3_600_000)}000000`; // ms -> ns as a string (exceeds 2^53)
      const r = await postJson<{ result?: { funding_rate: string; funding_time: string; funding_interval_hours?: number }[] }>(
        `${base}/full/v1/funding`, { instrument: i.instrument, start_time: startNs, limit: 1000 });
      return (r.result ?? []).map((x) => ({
        ts: n(x.funding_time) / NS,
        hourly: n(x.funding_rate) / 100 / (n(x.funding_interval_hours) > 0 ? n(x.funding_interval_hours) : n(i.funding_interval_hours) || 8),
      })).filter((x) => Number.isFinite(x.hourly) && x.ts > 0).sort((a, b) => a.ts - b.ts);
    },
  };
}

export const grvt = createGrvt();
