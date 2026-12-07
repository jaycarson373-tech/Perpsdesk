import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

const BASE = process.env.LIGHTER_API ?? "https://mainnet.zklighter.elliot.ai/api/v1";

// Field names and units VERIFIED against live responses on 2026-12-07 (see test/venues.live-fixtures.test.ts):
// /funding-rates reports every listed exchange's rate normalized to 8 HOURS — divide by 8 for Lighter's hourly rate.
interface FundingRate { market_id: number; exchange: string; symbol: string; rate: string | number }
interface Detail { market_id: number; symbol: string; mark_price?: string | number; last_trade_price: string | number; open_interest: string | number; daily_quote_token_volume: string | number }
interface BookOrder { price: string; remaining_base_amount: string }

const marketIds = new Map<string, { id: number; scale: number }>();

export const lighter: VenueAdapter = {
  id: "lighter",
  async fetchMarkets() {
    const [fr, det] = await Promise.all([
      getJson<{ funding_rates: FundingRate[] }>(`${BASE}/funding-rates`),
      getJson<{ order_book_details: Detail[] }>(`${BASE}/orderBookDetails`),
    ]);
    // The endpoint also returns other exchanges' rates for reference; keep Lighter's own.
    const rates = new Map(fr.funding_rates.filter((r) => r.exchange === "lighter").map((r) => [r.market_id, n(r.rate) / 8]));
    const ts = Date.now();
    return det.order_book_details.map((d): MarketSnapshot => {
      const { symbol, scale } = normalizeSymbol(d.symbol);
      marketIds.set(symbol, { id: d.market_id, scale });
      const px = (Number.isFinite(n(d.mark_price)) ? n(d.mark_price) : n(d.last_trade_price)) / scale;
      return {
        venue: "lighter",
        symbol,
        markPx: px,
        midPx: px,
        fundingHourly: rates.get(d.market_id) ?? 0,
        fundingIntervalHours: 1, // Lighter settles hourly
        openInterestUsd: n(d.open_interest) * scale * px,
        volume24hUsd: n(d.daily_quote_token_volume),
        ts,
      };
    });
  },
  async fetchFundingHistory(symbol, hours) {
    // Verified live: {fundings:[{timestamp (s), value, rate (PERCENT per hour, unsigned), direction: "long"|"short" = side that pays}]}
    const m = marketIds.get(symbol);
    if (m === undefined) throw new Error(`lighter: unknown market ${symbol}`);
    const end = Math.floor(Date.now() / 1000);
    const r = await getJson<{ fundings: { timestamp: number; rate: string; direction?: string }[] }>(
      `${BASE}/fundings?market_id=${m.id}&resolution=1h&start_timestamp=${end - hours * 3600}&end_timestamp=${end}&count_back=${hours}`,
    );
    return (r.fundings ?? []).map((f) => ({ ts: f.timestamp * 1000, hourly: (n(f.rate) / 100) * (f.direction === "short" ? -1 : 1) }));
  },
  async fetchBook(symbol) {
    const m = marketIds.get(symbol);
    if (m === undefined) throw new Error(`lighter: unknown market ${symbol} (call fetchMarkets first)`);
    const r = await getJson<{ bids: BookOrder[]; asks: BookOrder[] }>(`${BASE}/orderBookOrders?market_id=${m.id}&limit=20`);
    const map = (lv: BookOrder[]) => lv.map((l) => [n(l.price) / m.scale, n(l.remaining_base_amount) * m.scale] as [number, number]);
    return { venue: "lighter", symbol, bids: map(r.bids), asks: map(r.asks), ts: Date.now() } satisfies OrderBook;
  },
};
