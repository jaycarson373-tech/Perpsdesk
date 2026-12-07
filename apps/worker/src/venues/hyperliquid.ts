import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { n, postJson } from "./http.js";
import { SymbolMap } from "./symbols.js";

const syms = new SymbolMap();

const INFO = "https://api.hyperliquid.xyz/info";

interface AssetCtx {
  funding: string;
  markPx: string;
  midPx: string | null;
  openInterest: string; // in base units
  dayNtlVlm: string;
}
type MetaAndCtxs = [{ universe: { name: string }[] }, AssetCtx[]];

interface L2Book {
  coin: string;
  time: number;
  levels: [{ px: string; sz: string; n: number }[], { px: string; sz: string; n: number }[]];
}

/** Hyperliquid funding is paid hourly; `funding` from metaAndAssetCtxs is the hourly rate. */
export const hyperliquid: VenueAdapter = {
  id: "hyperliquid",
  async fetchMarkets() {
    const [meta, ctxs] = await postJson<MetaAndCtxs>(INFO, { type: "metaAndAssetCtxs" });
    const ts = Date.now();
    return meta.universe.map((u, i): MarketSnapshot => {
      const c = ctxs[i];
      const { symbol, scale } = syms.add(u.name);
      const mark = n(c.markPx) / scale;
      return {
        venue: "hyperliquid",
        symbol,
        markPx: mark,
        midPx: c.midPx ? n(c.midPx) / scale : mark,
        fundingHourly: n(c.funding),
        fundingIntervalHours: 1,
        openInterestUsd: n(c.openInterest) * scale * mark,
        volume24hUsd: n(c.dayNtlVlm),
        ts,
      };
    });
  },
  async fetchFundingHistory(symbol, hours) {
    // Verified live: [{coin, fundingRate (hourly), premium, time}]
    const rows = await postJson<{ fundingRate: string; time: number }[]>(INFO, { type: "fundingHistory", coin: syms.get(symbol).raw, startTime: Date.now() - hours * 3_600_000 });
    return rows.map((r) => ({ ts: r.time, hourly: n(r.fundingRate) }));
  },
  async fetchBook(symbol) {
    const { raw, scale } = syms.get(symbol);
    const b = await postJson<L2Book>(INFO, { type: "l2Book", coin: raw });
    const map = (lv: { px: string; sz: string }[]) => lv.map((l) => [n(l.px) / scale, n(l.sz) * scale] as [number, number]);
    return { venue: "hyperliquid", symbol, bids: map(b.levels[0]), asks: map(b.levels[1]), ts: b.time } satisfies OrderBook;
  },
};
