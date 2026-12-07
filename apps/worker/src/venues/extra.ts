import type { Level, MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { SymbolMap } from "./symbols.js";

// All three verified against live responses on 2026-12-07 (see test/venues.live-fixtures.test.ts).

/* ---------------- Extended (Starknet) ----------------
 * GET /api/v1/info/markets -> {status, data:[{name:"SOL-USD", active, isOffHours, marketStats:{markPrice, bidPrice, askPrice,
 *   fundingRate (HOURLY), openInterest (USD), dailyVolume (USD), nextFundingRate (= next funding TIMESTAMP)}}]}
 * GET /api/v1/info/markets/{name}/orderbook -> {status, data:{market, bid:[{price,qty}], ask:[{price,qty}]}} best first
 */
const EXT = process.env.EXTENDED_API ?? "https://api.starknet.extended.exchange/api/v1";
const extSyms = new SymbolMap();
interface ExtMarket { name: string; active?: boolean; isOffHours?: boolean; marketStats?: { markPrice: string; bidPrice?: string; askPrice?: string; fundingRate: string; openInterest?: string; dailyVolume?: string; nextFundingRate?: number } }

export const extended: VenueAdapter = {
  id: "extended",
  async fetchMarkets() {
    const r = await getJson<{ status: string; data: ExtMarket[] }>(`${EXT}/info/markets`);
    if (!Array.isArray(r?.data)) throw new Error("extended: unexpected markets shape");
    const ts = Date.now();
    return r.data.filter((m) => m.active !== false && m.marketStats).map((m): MarketSnapshot => {
      const { symbol, scale } = extSyms.add(m.name);
      const s = m.marketStats!;
      const mark = n(s.markPrice) / scale, bid = n(s.bidPrice) / scale, ask = n(s.askPrice) / scale;
      return {
        venue: "extended", symbol, markPx: mark, midPx: Number.isFinite(bid + ask) ? (bid + ask) / 2 : mark,
        fundingHourly: n(s.fundingRate), fundingIntervalHours: 1, nextFundingTs: s.nextFundingRate,
        openInterestUsd: n(s.openInterest), volume24hUsd: n(s.dailyVolume), marketOpen: m.isOffHours === true ? false : undefined, ts,
      };
    });
  },
  async fetchBook(symbol) {
    const { raw, scale } = extSyms.get(symbol);
    const r = await getJson<{ status?: string; data?: { bid?: { price: string; qty: string }[]; ask?: { price: string; qty: string }[] } }>(`${EXT}/info/markets/${encodeURIComponent(raw)}/orderbook`);
    // Seen live 2026-12-07 for CL: a market listed in /info/markets with no orderbook payload.
    if (!r?.data || !Array.isArray(r.data.bid) || !Array.isArray(r.data.ask)) throw new Error(`extended: no orderbook for ${raw} (status ${r?.status ?? "?"})`);
    const map = (lv: { price: string; qty: string }[]): Level[] => lv.map((l) => [n(l.price) / scale, n(l.qty) * scale]);
    return { venue: "extended", symbol, bids: map(r.data.bid), asks: map(r.data.ask), ts: Date.now() } satisfies OrderBook;
  },
};

/* ---------------- Paradex ----------------
 * GET /v1/markets/summary?market=ALL -> {results:[{symbol:"SOL-USD-PERP", mark_price, bid, ask, funding_rate, funding_interval_minutes (480),
 *   open_interest (base units), volume_24h}]}  funding_rate is per funding_interval_minutes (8h).
 * GET /v1/orderbook/{symbol}?depth=20 -> {bids:[[px,sz]], asks:[[px,sz]]} best first
 */
const PDX = process.env.PARADEX_API ?? "https://api.prod.paradex.trade/v1";
const pdxSyms = new SymbolMap();
interface PdxSummary { symbol: string; mark_price: string; bid?: string; ask?: string; funding_rate: string; funding_interval_minutes?: number; open_interest?: string; volume_24h?: string }

export const paradex: VenueAdapter = {
  id: "paradex",
  async fetchMarkets() {
    const r = await getJson<{ results: PdxSummary[] }>(`${PDX}/markets/summary?market=ALL`);
    if (!Array.isArray(r?.results)) throw new Error("paradex: unexpected summary shape");
    const ts = Date.now();
    return r.results.filter((m) => m.symbol.endsWith("-PERP") && m.funding_rate !== undefined).map((m): MarketSnapshot => {
      const { symbol, scale } = pdxSyms.add(m.symbol);
      const intervalH = (m.funding_interval_minutes || 480) / 60;
      const mark = n(m.mark_price) / scale, bid = n(m.bid) / scale, ask = n(m.ask) / scale;
      return {
        venue: "paradex", symbol, markPx: mark, midPx: Number.isFinite(bid + ask) ? (bid + ask) / 2 : mark,
        fundingHourly: n(m.funding_rate) / intervalH, fundingIntervalHours: intervalH,
        openInterestUsd: n(m.open_interest) * scale * mark, volume24hUsd: undefined /* unit unclear; omitted */, ts,
      };
    });
  },
  async fetchBook(symbol) {
    const { raw, scale } = pdxSyms.get(symbol);
    const r = await getJson<{ bids: [string, string][]; asks: [string, string][] }>(`${PDX}/orderbook/${encodeURIComponent(raw)}?depth=20`);
    const map = (lv: [string, string][]): Level[] => lv.map(([p, s]) => [n(p) / scale, n(s) * scale]);
    return { venue: "paradex", symbol, bids: map(r.bids), asks: map(r.asks), ts: Date.now() } satisfies OrderBook;
  },
};

/* ---------------- Backpack ----------------
 * GET /api/v1/markPrices -> [{symbol:"SOL_USDC_PERP", markPrice, indexPrice, fundingRate (HOURLY; market fundingInterval=3600000), nextFundingTimestamp}]
 * GET /api/v1/depth?symbol= -> {bids:[[px,sz]] ASCENDING (best LAST), asks:[[px,sz]] ascending (best first)}
 */
const BPX = process.env.BACKPACK_API ?? "https://api.backpack.exchange/api/v1";
const bpxSyms = new SymbolMap();

export const backpack: VenueAdapter = {
  id: "backpack",
  async fetchMarkets() {
    const r = await getJson<{ symbol: string; markPrice: string; fundingRate?: string; nextFundingTimestamp?: number }[]>(`${BPX}/markPrices`);
    if (!Array.isArray(r)) throw new Error("backpack: unexpected markPrices shape");
    const ts = Date.now();
    return r.filter((m) => m.symbol.endsWith("_PERP") && m.fundingRate !== undefined).map((m): MarketSnapshot => {
      const { symbol, scale } = bpxSyms.add(m.symbol);
      const mark = n(m.markPrice) / scale;
      return { venue: "backpack", symbol, markPx: mark, midPx: mark, fundingHourly: n(m.fundingRate), fundingIntervalHours: 1, nextFundingTs: m.nextFundingTimestamp, ts };
    });
  },
  async fetchFundingHistory(symbol, hours) {
    // Verified live: [{symbol, fundingRate (hourly), intervalEndTimestamp: "2026-12-07T03:00:00" (UTC, no Z)}], newest first
    const r = await getJson<{ fundingRate: string; intervalEndTimestamp: string }[]>(`${BPX}/fundingRates?symbol=${encodeURIComponent(bpxSyms.get(symbol).raw)}&limit=${Math.min(hours, 1000)}`);
    return r.map((x) => ({ ts: Date.parse(x.intervalEndTimestamp + "Z"), hourly: n(x.fundingRate) })).reverse();
  },
  async fetchBook(symbol) {
    const { raw, scale } = bpxSyms.get(symbol);
    const r = await getJson<{ bids: [string, string][]; asks: [string, string][] }>(`${BPX}/depth?symbol=${encodeURIComponent(raw)}`);
    const map = (lv: [string, string][]): Level[] => lv.map(([p, s]) => [n(p) / scale, n(s) * scale]);
    const bids = map(r.bids).sort((a, b) => b[0] - a[0]); // API returns bids ascending
    const asks = map(r.asks).sort((a, b) => a[0] - b[0]);
    return { venue: "backpack", symbol, bids, asks, ts: Date.now() } satisfies OrderBook;
  },
};
