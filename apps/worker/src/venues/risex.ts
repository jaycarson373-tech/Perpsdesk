import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * RISEx (rise.trade, RISE chain) via its public REST API. Ported from perpbot/venues/risex.py, re-verified live 2026-12-10.
 *   mainnet https://api.rise.trade (chain 4153)   testnet https://api.testnet.rise.trade (free USDC faucet)
 * - GET /v1/markets -> {data:{markets:[...]}}: config.name "BTC/USDC", mark_price, current_funding_rate (fraction per
 *   HOUR; funding_rate_8h = x8), funding_interval in NANOseconds, next_funding_time (ns), open_interest (BASE units),
 *   quote_volume_24h (USD), config.step_size / step_price / min_order_size / max_leverage, active, reduce_only, unlocked.
 *   Deprecated duplicates are named "DOGE/USDC [deprecated-...]" and are skipped.
 * - GET /v1/orderbook?market_id=1&limit=N -> {data:{bids:[{price,quantity,order_count}],asks:[...]}} (levels, base size).
 * - GET /v1/markets/id/{id}/funding-rate-history?limit=N -> {data:{records:[{funding_rate,end_time(ns),...}]}} newest first.
 * Positive funding = longs pay shorts. Trading needs a registered signer key (EIP-712 permits); not wired (paper only).
 */
export type RisexEnv = "mainnet" | "testnet";
const BASES: Record<RisexEnv, string> = {
  mainnet: process.env.RISEX_API_MAINNET ?? "https://api.rise.trade",
  testnet: process.env.RISEX_API_TESTNET ?? "https://api.testnet.rise.trade",
};
const NS = 1e6; // ns -> ms

interface RisexMarket {
  market_id: string;
  config?: { name?: string; step_size?: string; step_price?: string; min_order_size?: string; max_leverage?: string; unlocked?: boolean };
  display_name?: string;
  quote_asset_symbol?: string;
  mark_price?: string;
  last_price?: string;
  current_funding_rate?: string;
  funding_rate_8h?: string;
  funding_interval?: string;
  next_funding_time?: string;
  open_interest?: string;
  quote_volume_24h?: string;
  active?: boolean;
  reduce_only?: boolean;
}
type Wrapped<T> = { data: T } | T;
const unwrap = <T>(b: Wrapped<T>): T => (b && typeof b === "object" && "data" in (b as object) ? (b as { data: T }).data : (b as T));

/** "BTC/USDC" -> "BTC"; deprecated or non-USDC markets -> undefined. */
export function risexSymbol(m: RisexMarket): string | undefined {
  const name = String(m.config?.name ?? m.display_name ?? "");
  const [base, quote] = name.split("/");
  if (!base || quote !== "USDC") return undefined; // "USDC [deprecated-...]" fails this too
  return normalizeSymbol(base.trim()).symbol;
}
const risexScale = (m: RisexMarket) => normalizeSymbol(String(m.config?.name ?? m.display_name ?? "").split("/")[0].trim()).scale;

/** Per-HOUR fraction. funding_rate_8h is the 8h-equivalent, so /8; else current_funding_rate. */
export function risexFundingHourly(m: RisexMarket): number {
  const r8 = n(m.funding_rate_8h);
  if (Number.isFinite(r8)) return r8 / 8;
  const c = n(m.current_funding_rate);
  return Number.isFinite(c) ? c : 0;
}

export function createRisex(env: RisexEnv = (process.env.RISEX_ENV as RisexEnv) || "mainnet", id = "risex"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; lot: number; minOrderBase: number; maxLeverage: number } | undefined;
} {
  const base = BASES[env];
  const bySym = new Map<string, RisexMarket>();
  const load = async () => {
    const r = unwrap(await getJson<Wrapped<{ markets: RisexMarket[] }>>(`${base}/v1/markets`));
    const out: RisexMarket[] = [];
    bySym.clear();
    for (const m of r.markets ?? []) {
      const sym = risexSymbol(m);
      if (!sym || bySym.has(sym)) continue; // keep the first live market per asset
      bySym.set(sym, m);
      out.push(m);
    }
    return out;
  };
  const ensure = async () => { if (!bySym.size) await load(); };
  return {
    id,
    async fetchMarkets() {
      const ms = await load();
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const m of ms) {
        const raw = n(m.mark_price ?? m.last_price);
        if (!(raw > 0)) continue;
        const px = raw / risexScale(m);
        const intervalH = n(m.funding_interval) / NS / 3_600_000 || 1;
        const next = n(m.next_funding_time) / NS;
        out.push({
          venue: id,
          symbol: risexSymbol(m)!,
          markPx: px,
          midPx: px,
          fundingHourly: risexFundingHourly(m),
          fundingIntervalHours: intervalH,
          nextFundingTs: next > 0 ? next : undefined,
          marketOpen: Boolean(m.active) && m.config?.unlocked !== false && !m.reduce_only,
          openInterestUsd: Number.isFinite(n(m.open_interest)) ? n(m.open_interest) * raw : undefined,
          volume24hUsd: Number.isFinite(n(m.quote_volume_24h)) ? n(m.quote_volume_24h) : undefined,
          ts: now,
        });
      }
      return out;
    },
    async fetchBook(symbol) {
      await ensure();
      const m = bySym.get(symbol);
      if (!m) throw new Error(`risex: unknown symbol ${symbol}`);
      const b = unwrap(await getJson<Wrapped<{ bids?: { price: string; quantity: string }[]; asks?: { price: string; quantity: string }[] }>>(
        `${base}/v1/orderbook?market_id=${m.market_id}&limit=50`));
      const k = risexScale(m);
      const lv = (xs: { price: string; quantity: string }[] = []) =>
        xs.map((l): [number, number] => [n(l.price) / k, n(l.quantity) * k]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      await ensure();
      const m = bySym.get(symbol);
      if (!m) return [];
      const r = unwrap(await getJson<Wrapped<{ records?: { funding_rate: string; end_time: string }[] }>>(
        `${base}/v1/markets/id/${m.market_id}/funding-rate-history?limit=${Math.min(Math.max(Math.ceil(hours), 1), 500)}`));
      return (r.records ?? []).map((x) => ({ ts: n(x.end_time) / NS, hourly: n(x.funding_rate) }))
        .filter((x) => Number.isFinite(x.hourly)).sort((a, b) => a.ts - b.ts);
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      const k = risexScale(m);
      return { tick: n(m.config?.step_price) / k, lot: n(m.config?.step_size) * k, minOrderBase: n(m.config?.min_order_size) * k, maxLeverage: n(m.config?.max_leverage) };
    },
  };
}

export const risex = createRisex();
