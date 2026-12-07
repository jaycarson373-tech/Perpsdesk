import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { getJson, n } from "./http.js";
import { SymbolMap } from "./symbols.js";

const syms = new SymbolMap();

const BASE = process.env.PACIFICA_API ?? "https://api.pacifica.fi/api/v1";

interface Envelope<T> { success: boolean; data: T; error: string | null }
interface Price {
  symbol: string;
  funding: string;
  next_funding: string;
  mark: string;
  mid: string;
  open_interest: string; // base units
  volume_24h: string; // USD
  timestamp: number;
}
interface Book { s: string; l: [{ p: string; a: string; n: number }[], { p: string; a: string; n: number }[]]; t: number }

/** Pacifica settles funding hourly; `funding` is treated as the hourly rate. Verify on first live run. */
export const pacifica: VenueAdapter = {
  id: "pacifica",
  async fetchMarkets() {
    const r = await getJson<Envelope<Price[]>>(`${BASE}/info/prices`);
    if (!r.success) throw new Error(`pacifica prices: ${r.error}`);
    return r.data.map((p): MarketSnapshot => {
      const { symbol, scale } = syms.add(p.symbol);
      const mark = n(p.mark) / scale;
      return {
        venue: "pacifica",
        symbol,
        markPx: mark,
        midPx: n(p.mid) / scale,
        fundingHourly: n(p.funding),
        fundingIntervalHours: 1,
        nextFundingHourly: n(p.next_funding),
        openInterestUsd: n(p.open_interest) * scale * mark,
        volume24hUsd: n(p.volume_24h),
        ts: p.timestamp,
      };
    });
  },
  async fetchBook(symbol) {
    const { raw, scale } = syms.get(symbol);
    const r = await getJson<Envelope<Book>>(`${BASE}/book?symbol=${encodeURIComponent(raw)}`);
    if (!r.success) throw new Error(`pacifica book: ${r.error}`);
    const map = (lv: { p: string; a: string }[]) => lv.map((l) => [n(l.p) / scale, n(l.a) * scale] as [number, number]);
    return { venue: "pacifica", symbol, bids: map(r.data.l[0]), asks: map(r.data.l[1]), ts: r.data.t } satisfies OrderBook;
  },
};
