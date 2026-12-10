import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

/**
 * Arcus (arcus.xyz; dYdX team x Robinhood, settles on Robinhood Chain, USDG collateral). Verified live 2026-12-10.
 *   mainnet https://api.arcus.xyz   testnet https://api.testnet.arcus.xyz   (ARCUS_ENV=testnet)
 * - GET /v1/markets -> {markets:[{marketDisplayName "BTC-USD" | "KBONK-USD" (x1000), marketId, status ONLINE|POST_ONLY|OFFLINE,
 *   markPrice, oraclePrice, fundingRate (last applied, FRACTION per 1h), nextFundingRate (forecast), nextFundingAt (unix s),
 *   openInterest (BASE, one side), volume24hNotional (USD), tickSize, stepSize, minOrderSize, minOrderNotional,
 *   initialMarginFraction (max leverage = 1/IMF), effectiveMakerFeePpm / effectiveTakerFeePpm}]}. "0" price = not received yet.
 * - GET /v1/l2OrderBook/{market}?nLevels=50 -> {bids:[[px, sizeBase]], asks} (strings).
 * - GET /v1/fundingRates?market=BTC-USD&from&to (MICROseconds) &limit<=1000 -> {fundingRates:[{fundingRate, time(us)}]} newest first.
 * Positive funding = longs pay shorts. Fees base tier: maker 1.5 bps, taker 4.5 bps; rebates only at $500M+ 30d.
 * Public per-wallet leaderboard: GET /v1/leaderboard?window=30d&sortBy=volume&address=0x.. (1e9 = $1). No points API.
 * Trading = Ed25519 API key registered by the wallet; such keys cannot withdraw. Not wired (paper only).
 */
export type ArcusEnv = "mainnet" | "testnet";
const BASES: Record<ArcusEnv, string> = {
  mainnet: process.env.ARCUS_API_MAINNET ?? "https://api.arcus.xyz",
  testnet: process.env.ARCUS_API_TESTNET ?? "https://api.testnet.arcus.xyz",
};

interface ArcusMarket {
  marketDisplayName: string;
  marketId: number;
  status: string;
  markPrice?: string;
  oraclePrice?: string;
  fundingRate?: string;
  nextFundingRate?: string;
  nextFundingAt?: number;
  openInterest?: string;
  volume24hNotional?: string;
  tickSize?: string;
  stepSize?: string;
  minOrderSize?: string;
  minOrderNotional?: string;
  initialMarginFraction?: string;
  effectiveMakerFeePpm?: number;
  effectiveTakerFeePpm?: number;
}

export function arcusSnapshot(m: ArcusMarket, venue: string, now: number): MarketSnapshot | undefined {
  const { symbol, scale } = normalizeSymbol(m.marketDisplayName);
  const raw = n(m.markPrice);
  if (!(raw > 0)) return undefined; // "0" = mark not received yet; docs say do not fall back to oracle
  const oi = n(m.openInterest);
  const next = n(m.nextFundingRate);
  return {
    venue,
    symbol,
    markPx: raw / scale,
    midPx: raw / scale,
    fundingHourly: Number.isFinite(n(m.fundingRate)) ? n(m.fundingRate) : 0,
    nextFundingHourly: Number.isFinite(next) ? next : undefined,
    fundingIntervalHours: 1,
    nextFundingTs: m.nextFundingAt ? m.nextFundingAt * 1000 : undefined,
    marketOpen: m.status === "ONLINE",
    openInterestUsd: Number.isFinite(oi) ? oi * raw : undefined,
    volume24hUsd: Number.isFinite(n(m.volume24hNotional)) ? n(m.volume24hNotional) : undefined,
    ts: now,
  };
}

export function createArcus(env: ArcusEnv = (process.env.ARCUS_ENV as ArcusEnv) || "mainnet", id = "arcus"): VenueAdapter & {
  marketInfo(symbol: string): { tick: number; lot: number; minOrderBase: number; minOrderUsd: number; maxLeverage: number; makerFee: number; takerFee: number } | undefined;
} {
  const base = BASES[env];
  const bySym = new Map<string, ArcusMarket>();
  const load = async () => {
    const r = await getJson<{ markets: ArcusMarket[] }>(`${base}/v1/markets`);
    bySym.clear();
    for (const m of r.markets ?? []) {
      // Delisted duplicates exist (OFFLINE "PEPE-USD" next to live "KPEPE-USD"); the ONLINE one wins.
      const sym = normalizeSymbol(m.marketDisplayName).symbol;
      const cur = bySym.get(sym);
      if (!cur || (cur.status !== "ONLINE" && m.status === "ONLINE")) bySym.set(sym, m);
    }
    return [...bySym.values()];
  };
  const raw = async (symbol: string) => {
    if (!bySym.size) await load();
    const m = bySym.get(symbol);
    if (!m) throw new Error(`arcus: unknown symbol ${symbol}`);
    return { name: m.marketDisplayName, k: normalizeSymbol(m.marketDisplayName).scale };
  };
  return {
    id,
    async fetchMarkets() {
      const ms = await load();
      const now = Date.now();
      const out: MarketSnapshot[] = [];
      for (const m of ms) {
        const s = arcusSnapshot(m, id, now);
        if (s) out.push(s);
      }
      return out;
    },
    async fetchBook(symbol) {
      const { name, k } = await raw(symbol);
      const b = await getJson<{ bids?: [string, string][]; asks?: [string, string][] }>(`${base}/v1/l2OrderBook/${encodeURIComponent(name)}?nLevels=50`);
      const lv = (xs: [string, string][] = []) => xs.map(([p, s]): [number, number] => [n(p) / k, n(s) * k]).filter(([p, s]) => p > 0 && s > 0);
      return { venue: id, symbol, bids: lv(b.bids), asks: lv(b.asks), ts: Date.now() } satisfies OrderBook;
    },
    async fetchFundingHistory(symbol, hours) {
      const { name } = await raw(symbol);
      const to = Date.now() * 1000;
      const from = to - Math.max(hours, 1) * 3_600_000_000;
      const r = await getJson<{ fundingRates?: { fundingRate: string; time: number }[] }>(
        `${base}/v1/fundingRates?market=${encodeURIComponent(name)}&from=${from}&to=${to}&limit=${Math.min(Math.ceil(hours) + 1, 1000)}`);
      return (r.fundingRates ?? []).map((x) => ({ ts: Math.round(x.time / 1000), hourly: n(x.fundingRate) }))
        .filter((x) => Number.isFinite(x.hourly)).sort((a, b) => a.ts - b.ts);
    },
    marketInfo(symbol) {
      const m = bySym.get(symbol);
      if (!m) return undefined;
      const k = normalizeSymbol(m.marketDisplayName).scale;
      const imf = n(m.initialMarginFraction);
      return {
        tick: n(m.tickSize) / k, lot: n(m.stepSize) * k, minOrderBase: n(m.minOrderSize) * k, minOrderUsd: n(m.minOrderNotional),
        maxLeverage: imf > 0 ? Math.round(1 / imf) : NaN, makerFee: n(m.effectiveMakerFeePpm) / 1e6, takerFee: n(m.effectiveTakerFeePpm) / 1e6,
      };
    },
  };
}

export const arcus = createArcus();
