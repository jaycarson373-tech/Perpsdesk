import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";

const BASE = process.env.LIGHTER_API ?? "https://mainnet.zklighter.elliot.ai/api/v1";

// NOTE: field names below follow Lighter's public REST API as used by community SDKs.
// Verify against https://docs.lighter.xyz/api on the first live run; tests use fixtures.
interface FundingRate { market_id: number; exchange: string; symbol: string; rate: string | number }
interface Detail { market_id: number; symbol: string; last_trade_price: string | number; open_interest: string | number; daily_quote_token_volume: string | number }
interface BookOrder { price: string; remaining_base_amount: string }

const marketIds = new Map<string, number>();

export const lighter: VenueAdapter = {
  id: "lighter",
  async fetchMarkets() {
    const [fr, det] = await Promise.all([
      getJson<{ funding_rates: FundingRate[] }>(`${BASE}/funding-rates`),
      getJson<{ order_book_details: Detail[] }>(`${BASE}/orderBookDetails`),
    ]);
    // The endpoint also returns other exchanges' rates for reference; keep Lighter's own.
    const rates = new Map(fr.funding_rates.filter((r) => r.exchange === "lighter").map((r) => [r.market_id, n(r.rate)]));
    const ts = Date.now();
    return det.order_book_details.map((d): MarketSnapshot => {
      marketIds.set(d.symbol, d.market_id);
      const px = n(d.last_trade_price);
      return {
        venue: "lighter",
        symbol: d.symbol,
        markPx: px,
        midPx: px,
        fundingHourly: rates.get(d.market_id) ?? 0,
        fundingIntervalHours: 1, // verify: Lighter settles hourly
        openInterestUsd: n(d.open_interest) * px,
        volume24hUsd: n(d.daily_quote_token_volume),
        ts,
      };
    });
  },
  async fetchBook(symbol) {
    const id = marketIds.get(symbol);
    if (id === undefined) throw new Error(`lighter: unknown market ${symbol} (call fetchMarkets first)`);
    const r = await getJson<{ bids: BookOrder[]; asks: BookOrder[] }>(`${BASE}/orderBookOrders?market_id=${id}&limit=20`);
    const map = (lv: BookOrder[]) => lv.map((l) => [n(l.price), n(l.remaining_base_amount)] as [number, number]);
    return { venue: "lighter", symbol, bids: map(r.bids), asks: map(r.asks), ts: Date.now() } satisfies OrderBook;
  },
};
