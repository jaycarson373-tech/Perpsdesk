import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { SymbolMap } from "./symbols.js";

const API = "https://api.qfex.com";

/** Products where any account that has deposited pays the lowest tier for life (docs.qfex.com/qfex/fees.md, from
 * 24 Aug 2026): 0 bps maker, 1.5 bps taker on equities, 0.6 bps on indices. Everything else starts at 5 / 10 bps,
 * so by default we list only these and one venue fee is right for all of them (QFEX_ALL=1 lists everything). */
export const QFEX_PROMO = new Set(["US500", "USA500", "SKHYNIX", "US100", "SPCX", "SNDK", "GOOGL", "NVDA", "MU", "SKHY", "INTC", "SAMSUNG", "NBIS", "CRCL", "CBRS", "META", "TSLA", "MRVL", "AAPL", "AMZN", "MSFT", "MSTR"]);

interface Contract {
  ticker_id: string; // "AAPL-USD"
  base_currency: string;
  last_price: string;
  index_price: string;
  target_volume: string; // 24h USD notional
  long_open_interest_usd: string; // one side (open_interest adds longs and shorts)
  funding_rate: string; // hourly
  funding_interval_minutes: number;
  next_funding_rate_timestamp?: number; // seconds
}

/**
 * QFEX: off-chain RWA perps (stocks, indices, commodities, FX; no crypto). Margin is USDC on Arbitrum.
 * Public REST, no auth (checked live 2026-12-11): /md/contracts, /md/orderbook/{ticker}, /funding/{ticker}.
 * Funding settles hourly and is zero outside each symbol's funding sessions. REST has no mark price, so the
 * last trade stands in (the index price is the underlying, which is stale when the cash market is closed).
 * Atoma pairs QFEX against Lighter Robinhood for its Index vault.
 */
export function createQfex(): VenueAdapter {
  const id = "qfex";
  const syms = new SymbolMap();
  return {
    id,
    async fetchMarkets() {
      const r = await getJson<{ data: Contract[] }>(`${API}/md/contracts`);
      const ts = Date.now();
      const out: MarketSnapshot[] = [];
      for (const c of r.data) {
        if (process.env.QFEX_ALL !== "1" && !QFEX_PROMO.has(c.base_currency)) continue;
        const { symbol, scale } = syms.add(c.base_currency, c.ticker_id);
        const mark = n(c.last_price) / scale;
        if (!(mark > 0)) continue;
        const hours = (c.funding_interval_minutes || 60) / 60;
        out.push({
          venue: id, symbol, markPx: mark, midPx: mark,
          fundingHourly: n(c.funding_rate) / hours, fundingIntervalHours: hours,
          nextFundingTs: c.next_funding_rate_timestamp ? c.next_funding_rate_timestamp * 1000 : undefined,
          openInterestUsd: n(c.long_open_interest_usd), volume24hUsd: n(c.target_volume), assetClass: "rwa", ts,
        });
      }
      return out;
    },
    async fetchFundingHistory(symbol, hours) {
      const to = new Date(), from = new Date(Date.now() - hours * 3_600_000);
      const r = await getJson<{ data: { windowStart: string; rate: number }[] }>(`${API}/funding/${syms.get(symbol).raw}?intervalMinutes=60&fromISO=${from.toISOString()}&toISO=${to.toISOString()}`);
      return r.data.map((x) => ({ ts: Date.parse(x.windowStart), hourly: x.rate }));
    },
    async fetchBook(symbol) {
      const { raw, scale } = syms.get(symbol);
      const b = await getJson<{ timestamp: number; bids: [string, string][]; asks: [string, string][] }>(`${API}/md/orderbook/${raw}`);
      const map = (lv: [string, string][]) => lv.filter(([, z]) => n(z) > 0).map(([p, z]) => [n(p) / scale, n(z) * scale] as [number, number]);
      return { venue: id, symbol, bids: map(b.bids), asks: map(b.asks), ts: b.timestamp } satisfies OrderBook;
    },
  };
}

export const qfex = createQfex();
