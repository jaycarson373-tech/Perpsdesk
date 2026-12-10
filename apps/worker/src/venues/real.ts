import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";

/**
 * REAL (real.xyz) via its public indexer. Verified live 2026-12-10.
 *   mainnet: https://indexer.api.real.xyz/api/v1        testnet: https://indexer.api.testnet.real.xyz/api/v1
 * - GET /markets: id, symbol ("BTC-USDT"; testnet also has HL-mirrored "BTC-USDT-HL"), price (mark, oracle based),
 *   funding config (settlement_frequency_ms = 3600000 -> hourly), order_rules (tick, lot, min_order_value),
 *   risk_engine.max_leverage, fees.maker_rates / taker_rates, trading_mode.effective_mode.
 * - GET /funding-rates/historic: funding_rate per settlement. It equals corrected_premium / window_length_factor (8),
 *   i.e. it is already the per-HOUR rate. Newest first; one unfiltered call returns the latest row for every market.
 * - GET /markets/{id}/orderbook: the resting ORDERS (not price levels). We aggregate Active, non-conditional limit
 *   orders by price into levels. Mainnet BTC: ~0.5 bp spread, ~0.9 BTC per level, mostly REAL's designated MMs.
 * Fees (mainnet beta, docs + market config): maker 0%, taker 0.019%. Min order $10 (BTC). Max leverage 40x (BTC).
 * Trading goes through a separate POST-only matching API and needs a signer; not wired (paper only).
 */
export type RealEnv = "mainnet" | "testnet";
const BASES: Record<RealEnv, string> = {
  mainnet: process.env.REAL_INDEXER_MAINNET ?? "https://indexer.api.real.xyz/api/v1",
  testnet: process.env.REAL_INDEXER_TESTNET ?? "https://indexer.api.testnet.real.xyz/api/v1",
};

interface RealMarket {
  id: string;
  symbol: string;
  price: string;
  funding?: { settlement_frequency_ms?: string };
  order_rules?: { tick_size?: string; lot_size?: string; min_order_value?: string };
  risk_engine?: { max_leverage?: string };
  trading_mode?: { effective_mode?: string };
}
interface RealOrder { price: string | null; remaining_quantity: string; side: "Buy" | "Sell"; status: string; type: string; conditional: unknown }
interface RealFunding { market_id: string; funding_rate: string; settled_at_ms: number }

/** "BTC-USDT" -> "BTC"; testnet's HL-mirrored "BTC-USDT-HL" -> "BTC-HL" (a different contract, kept apart). */
export function realSymbol(raw: string): string {
  const hl = /-HL$/i.test(raw);
  const base = raw.replace(/-HL$/i, "").replace(/[-_/]?USD[TC]?$/i, "").toUpperCase();
  return hl ? `${base}-HL` : base;
}

/** Resting orders -> price levels, best first. Pending/conditional/market orders are not on the book. */
export function realLevels(orders: RealOrder[]): { bids: [number, number][]; asks: [number, number][] } {
  const agg = { Buy: new Map<number, number>(), Sell: new Map<number, number>() };
  for (const o of orders) {
    if (o.status !== "Active" || o.type !== "Limit" || o.conditional || o.price === null) continue;
    const px = n(o.price), sz = n(o.remaining_quantity);
    if (!(px > 0) || !(sz > 0)) continue;
    agg[o.side].set(px, (agg[o.side].get(px) ?? 0) + sz);
  }
  const bids = [...agg.Buy.entries()].sort((a, b) => b[0] - a[0]);
  const asks = [...agg.Sell.entries()].sort((a, b) => a[0] - b[0]);
  return { bids, asks };
}

export function createReal(env: RealEnv = (process.env.REAL_ENV as RealEnv) || "mainnet", id = "real"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; lot: number; minOrderUsd: number; maxLeverage: number } | undefined;
} {
  const base = BASES[env];
  const bySym = new Map<string, RealMarket>();
  const ensure = async () => {
    if (bySym.size) return;
    const r = await getJson<{ data: RealMarket[] }>(`${base}/markets`);
    for (const m of r.data) bySym.set(realSymbol(m.symbol), m);
  };
  return {
    id,
    async fetchMarkets() {
      const [mk, fr] = await Promise.all([
        getJson<{ data: RealMarket[] }>(`${base}/markets`),
        getJson<{ data: RealFunding[] }>(`${base}/funding-rates/historic?p%5Bs%5D=100`),
      ]);
      const latest = new Map<string, RealFunding>();
      for (const f of fr.data) if (!latest.has(f.market_id)) latest.set(f.market_id, f);
      const now = Date.now();
      return mk.data.map((m): MarketSnapshot => {
        const symbol = realSymbol(m.symbol);
        bySym.set(symbol, m);
        const px = n(m.price);
        const intervalH = n(m.funding?.settlement_frequency_ms ?? 3600000) / 3_600_000 || 1;
        const f = latest.get(m.id);
        return {
          venue: id,
          symbol,
          markPx: px,
          midPx: px, // mark; the true book mid comes from fetchBook
          fundingHourly: f ? n(f.funding_rate) / intervalH : 0,
          fundingIntervalHours: intervalH,
          nextFundingTs: f ? f.settled_at_ms + intervalH * 3_600_000 : undefined,
          marketOpen: (m.trading_mode?.effective_mode ?? "ContinuousTrading") === "ContinuousTrading",
          ts: now,
        };
      });
    },
    async fetchBook(symbol) {
      await ensure();
      const m = bySym.get(symbol);
      if (!m) throw new Error(`real: unknown symbol ${symbol}`);
      const r = await getJson<{ data: RealOrder[] }>(`${base}/markets/${m.id}/orderbook`);
      return { venue: id, symbol, ...realLevels(r.data), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      await ensure();
      const m = bySym.get(symbol);
      if (!m) return [];
      const r = await getJson<{ data: RealFunding[] }>(
        `${base}/funding-rates/historic?f%5Bmarket_ids%5D=${m.id}&p%5Bs%5D=${Math.min(Math.max(hours, 1), 100)}`,
      );
      return r.data.map((x) => ({ ts: x.settled_at_ms, hourly: n(x.funding_rate) })).reverse();
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      return {
        tick: n(m.order_rules?.tick_size), lot: n(m.order_rules?.lot_size),
        minOrderUsd: n(m.order_rules?.min_order_value), maxLeverage: n(m.risk_engine?.max_leverage),
      };
    },
  };
}

export const real = createReal();
