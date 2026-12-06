import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { n, postJson } from "./http.js";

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
      const mark = n(c.markPx);
      return {
        venue: "hyperliquid",
        symbol: u.name,
        markPx: mark,
        midPx: c.midPx ? n(c.midPx) : mark,
        fundingHourly: n(c.funding),
        fundingIntervalHours: 1,
        openInterestUsd: n(c.openInterest) * mark,
        volume24hUsd: n(c.dayNtlVlm),
        ts,
      };
    });
  },
  async fetchBook(symbol) {
    const b = await postJson<L2Book>(INFO, { type: "l2Book", coin: symbol });
    const map = (lv: { px: string; sz: string }[]) => lv.map((l) => [n(l.px), n(l.sz)] as [number, number]);
    return { venue: "hyperliquid", symbol, bids: map(b.levels[0]), asks: map(b.levels[1]), ts: b.time } satisfies OrderBook;
  },
};
