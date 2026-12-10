import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { RollingCache } from "./rolling.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * edgeX (edgex.exchange, StarkEx-based "V1" perps, USDC). Public REST, no key. Verified live 2026-12-10.
 *   https://edgex-prod-v2.edgex.exchange (EDGEX_API to override; the host the API docs' examples use). The old
 *   pro.edgex.exchange/api/v1 paths now return the web app's HTML. Docs: edgex-1.gitbook.io/edgex-documentation (API Docs V2).
 * - GET /api/v2/public/meta/getMetaData -> data.contractList[]: contractId "30000001", contractName "BTCUSDC" |
 *   "1000PEPEUSDC", enableTrade, enableDisplay (false = hidden/delisted in the app; skipped), enableOpenPosition
 *   (false = reduce-only), isStock, isFx, fundingRateIntervalMin (240 on every market today), defaultTaker/MakerFeeRate.
 * - GET /api/v2/public/funding/getLatestFundingRate?contractId=a,b,c (comma list = bulk) -> data[]: markPrice,
 *   fundingRate (FRACTION per interval, last finalized), forecastFundingRate (live estimate for the next one),
 *   fundingTime (ms, last settlement), fundingRateIntervalMin.
 * - GET /api/v2/public/cmc/getContracts (the CoinMarketCap feed; bulk, undocumented in the API docs but public) ->
 *   [{ticker_id "BTC-USDC", bid, ask, USD_volume, open_interest_usd (long + short), long_open_interest_usd}]. We use the
 *   long side so OI is one-sided like Hyperliquid's. The documented getTicker is one contract per call.
 * - GET /api/v2/public/quote/getMarketStatus?contractId= -> data.status (false = underlying market closed), stocks/FX only;
 *   one per call, refreshed a batch at a time. Until known, a stock market counts as closed.
 * - GET /api/v2/public/quote/getDepth?contractId=&level=15|200 (only those two), getFundingRatePage (newest first, <=100/page).
 * Units cross-checked against arbxyz.com/api/funding: BTC 0.005%/4h == fundingRate 0.00005. Longs pay when positive.
 * Trading = StarkEx L2 signatures + account API key; not wired (paper only).
 */
const BASE = process.env.EDGEX_API ?? "https://edgex-prod-v2.edgex.exchange";
const META_TTL_MS = 10 * 60_000;

interface Env<T> { code: string; msg?: string | null; data: T }
export interface EdgexContract {
  contractId: string; contractName: string; enableTrade?: boolean; enableDisplay?: boolean; enableOpenPosition?: boolean;
  isStock?: boolean; isFx?: boolean; fundingRateIntervalMin?: string; tickSize?: string; stepSize?: string; minOrderSize?: string;
}
export interface EdgexFunding {
  contractId: string; markPrice?: string; oraclePrice?: string; fundingRate?: string; forecastFundingRate?: string;
  fundingTime?: string; fundingRateIntervalMin?: string;
}
export interface EdgexCmc { ticker_id: string; bid?: number | null; ask?: number | null; USD_volume?: number | null; open_interest_usd?: number | null; long_open_interest_usd?: number | null }

const ok = <T>(r: Env<T>, what: string): T => {
  if (r.code !== "SUCCESS") throw new Error(`edgex ${what}: ${r.code} ${r.msg ?? ""}`);
  return r.data;
};

export function edgexSnapshot(c: EdgexContract, f: EdgexFunding, venue: string, now: number,
  cmc?: EdgexCmc, marketStatus?: boolean): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(c.contractName);
  const raw = n(f.markPrice ?? f.oraclePrice);
  if (!(raw > 0)) return undefined;
  const intervalH = (n(f.fundingRateIntervalMin ?? c.fundingRateIntervalMin) || 240) / 60;
  const r = n(f.fundingRate);
  const next = n(f.forecastFundingRate);
  const last = n(f.fundingTime);
  const bid = n(cmc?.bid), ask = n(cmc?.ask);
  const oi = n(cmc?.long_open_interest_usd ?? (cmc?.open_interest_usd != null ? cmc.open_interest_usd / 2 : undefined));
  const sessionOpen = c.isStock || c.isFx ? marketStatus === true : true;
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: bid > 0 && ask > 0 ? (bid + ask) / 2 / scale : raw / scale,
    fundingHourly: Number.isFinite(r) ? r / intervalH : 0,
    nextFundingHourly: Number.isFinite(next) ? next / intervalH : undefined,
    fundingIntervalHours: intervalH,
    nextFundingTs: last > 0 ? last + intervalH * 3_600_000 : undefined,
    marketOpen: c.enableTrade !== false && c.enableOpenPosition !== false && sessionOpen,
    openInterestUsd: Number.isFinite(oi) ? oi : undefined,
    volume24hUsd: Number.isFinite(n(cmc?.USD_volume)) ? n(cmc?.USD_volume) : undefined,
    ts: now,
  };
}

export function createEdgex(base = BASE, id = "edgex"): VenueAdapter {
  const pub = `${base}/api/v2/public`;
  let meta: { at: number; bySym: Map<string, EdgexContract> } | undefined;
  const status = new RollingCache<boolean>(
    async (cid) => ok(await getJson<Env<{ status: boolean }>>(`${pub}/quote/getMarketStatus?contractId=${cid}`), "marketStatus").status === true,
    { perCall: 12, concurrency: 4, ttlMs: 60_000 },
  );
  const loadMeta = async () => {
    if (meta && Date.now() - meta.at < META_TTL_MS) return meta;
    const d = ok(await getJson<Env<{ contractList: EdgexContract[] }>>(`${pub}/meta/getMetaData`, undefined, 15_000), "meta");
    const bySym = new Map<string, EdgexContract>();
    for (const c of d.contractList ?? []) {
      if (c.enableDisplay === false || c.enableTrade === false) continue;
      const sym = normalizeSymbol(c.contractName).symbol;
      if (!bySym.has(sym)) bySym.set(sym, c);
    }
    meta = { at: Date.now(), bySym };
    return meta;
  };
  const contract = async (symbol: string) => {
    const c = (await loadMeta()).bySym.get(symbol);
    if (!c) throw new Error(`edgex: unknown symbol ${symbol}`);
    return c;
  };
  return {
    id,
    async fetchMarkets() {
      const cs = [...(await loadMeta()).bySym.values()];
      const chunks: string[][] = [];
      for (let i = 0; i < cs.length; i += 100) chunks.push(cs.slice(i, i + 100).map((c) => c.contractId));
      const [fr, cmc] = await Promise.all([
        Promise.all(chunks.map(async (ids) => ok(await getJson<Env<EdgexFunding[]>>(`${pub}/funding/getLatestFundingRate?contractId=${ids.join(",")}`), "funding"))),
        getJson<EdgexCmc[]>(`${pub}/cmc/getContracts`).catch((): EdgexCmc[] => []),
        status.refresh(cs.filter((c) => c.isStock || c.isFx).map((c) => c.contractId)),
      ]);
      const fBy = new Map(fr.flat().map((f) => [f.contractId, f]));
      const cmcBy = new Map(cmc.map((x) => [normalizeSymbol(x.ticker_id).symbol, x]));
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const c of cs) {
        const f = fBy.get(c.contractId);
        if (!f) continue;
        const s = edgexSnapshot(c, f, id, now, cmcBy.get(normalizeSymbol(c.contractName).symbol), status.get(c.contractId));
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const c = await contract(symbol);
      const k = normalizeSymbol(c.contractName).scale;
      const d = ok(await getJson<Env<{ bids?: { price: string; size: string }[]; asks?: { price: string; size: string }[] }[]>>(
        `${pub}/quote/getDepth?contractId=${c.contractId}&level=200`), "depth")[0] ?? {};
      const lv = (xs: { price: string; size: string }[] = []) =>
        xs.slice(0, 50).map((l): [number, number] => [n(l.price) / k, n(l.size) * k]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(d.bids), asks: lv(d.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const c = await contract(symbol);
      const begin = Date.now() - Math.max(hours, 1) * 3_600_000;
      const rows: EdgexFunding[] = [];
      let offset = "";
      for (let page = 0; page < 3; page++) { // 168h of hourly settlements is 2 pages; 4h markets need 1
        const d = ok(await getJson<Env<{ dataList?: EdgexFunding[]; nextPageOffsetData?: string }>>(
          `${pub}/funding/getFundingRatePage?contractId=${c.contractId}&size=100&filterSettlementFundingRate=true&filterBeginTimeInclusive=${begin}` +
          (offset ? `&offsetData=${encodeURIComponent(offset)}` : "")), "fundingHistory");
        rows.push(...(d.dataList ?? []));
        offset = d.nextPageOffsetData ?? "";
        if (!offset || (d.dataList ?? []).length < 100) break;
      }
      return rows.map((x) => ({ ts: n(x.fundingTime), hourly: n(x.fundingRate) / ((n(x.fundingRateIntervalMin) || 240) / 60) }))
        .filter((x) => Number.isFinite(x.hourly) && x.ts > 0).sort((a, b) => a.ts - b.ts);
    },
  };
}

export const edgex = createEdgex();
