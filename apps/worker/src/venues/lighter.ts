import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { normalizeSymbol } from "./symbols.js";

const BASE = process.env.LIGHTER_API ?? "https://mainnet.zklighter.elliot.ai/api/v1";
/**
 * Lighter RH: a separate Lighter exchange on Robinhood Chain (USDG collateral, own accounts and books) with the SAME REST
 * API, per docs.lighter.xyz/developers/robinhood-chain/overview (verified live 2026-12-10). Host found in the
 * robinhoodchain.lighter.xyz bundle; testnet is https://api.rh-testnet.lighter.xyz.
 */
const RH_BASE = process.env.LIGHTER_RH_API ?? "https://api.rh.lighter.xyz/api/v1";

// Field names and units VERIFIED against live responses on 2026-12-07 (see test/venues.live-fixtures.test.ts):
// /funding-rates reports every listed exchange's rate normalized to 8 HOURS — divide by 8 for Lighter's hourly rate.
interface FundingRate { market_id: number; exchange: string; symbol: string; rate: string | number }
interface Detail {
  market_id: number;
  symbol: string;
  /** "active" | "inactive" (delisted, e.g. "SNDK_DELISTED"). Missing in old captures = active. */
  status?: string;
  is_frozen?: boolean;
  mark_price?: string | number;
  last_trade_price: string | number;
  open_interest: string | number; // BASE units, one side (open_interest_usd counts both sides)
  daily_quote_token_volume: string | number;
}
interface BookOrder { price: string; remaining_base_amount: string }

/** One Lighter-API exchange. `id` "lighter" is Lighter mainnet; "lighterrh" is Lighter on Robinhood Chain. */
export function createLighter(opts: { id?: string; base?: string } = {}): VenueAdapter {
  const id = opts.id ?? "lighter";
  const base = opts.base ?? BASE;
  const marketIds = new Map<string, { id: number; scale: number }>();
  return {
    id,
    async fetchMarkets() {
      const [fr, det] = await Promise.all([
        getJson<{ funding_rates: FundingRate[] }>(`${base}/funding-rates`),
        getJson<{ order_book_details: Detail[] }>(`${base}/orderBookDetails`),
      ]);
      // The endpoint also returns other exchanges' rates for reference; keep Lighter's own (labelled "lighter" on RH too).
      const rates = new Map(fr.funding_rates.filter((r) => r.exchange === "lighter").map((r) => [r.market_id, n(r.rate) / 8]));
      const ts = Date.now();
      const out: MarketSnapshot[] = [];
      for (const d of det.order_book_details) {
        // Inactive = delisted; frozen = dead listing. Neither is tradable.
        if ((d.status !== undefined && d.status !== "active") || d.is_frozen) continue;
        const { symbol, scale } = normalizeSymbol(d.symbol);
        const px = (Number.isFinite(n(d.mark_price)) ? n(d.mark_price) : n(d.last_trade_price)) / scale;
        if (!(px > 0)) continue;
        marketIds.set(symbol, { id: d.market_id, scale });
        out.push({
          venue: id,
          symbol,
          markPx: px,
          midPx: px,
          fundingHourly: rates.get(d.market_id) ?? 0,
          fundingIntervalHours: 1, // Lighter settles hourly
          openInterestUsd: n(d.open_interest) * scale * px,
          volume24hUsd: n(d.daily_quote_token_volume),
          ts,
        });
      }
      return out;
    },
    async fetchFundingHistory(symbol, hours) {
      // Verified live: {fundings:[{timestamp (s), value, rate (PERCENT per hour, unsigned), direction: "long"|"short" = side that pays}]}
      const m = marketIds.get(symbol);
      if (m === undefined) throw new Error(`${id}: unknown market ${symbol}`);
      const end = Math.floor(Date.now() / 1000);
      const r = await getJson<{ fundings: { timestamp: number; rate: string; direction?: string }[] }>(
        `${base}/fundings?market_id=${m.id}&resolution=1h&start_timestamp=${end - hours * 3600}&end_timestamp=${end}&count_back=${hours}`,
      );
      return (r.fundings ?? []).map((f) => ({ ts: f.timestamp * 1000, hourly: (n(f.rate) / 100) * (f.direction === "short" ? -1 : 1) }));
    },
    async fetchBook(symbol) {
      const m = marketIds.get(symbol);
      if (m === undefined) throw new Error(`${id}: unknown market ${symbol} (call fetchMarkets first)`);
      const r = await getJson<{ bids: BookOrder[]; asks: BookOrder[] }>(`${base}/orderBookOrders?market_id=${m.id}&limit=20`);
      const map = (lv: BookOrder[]) => lv.map((l) => [n(l.price) / m.scale, n(l.remaining_base_amount) * m.scale] as [number, number]);
      return { venue: id, symbol, bids: map(r.bids), asks: map(r.asks), ts: Date.now() } satisfies OrderBook;
    },
  };
}

export const lighter = createLighter();
export const lighterrh = createLighter({ id: "lighterrh", base: RH_BASE });
