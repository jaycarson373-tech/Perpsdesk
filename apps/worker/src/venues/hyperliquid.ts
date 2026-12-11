import type { MarketSnapshot, OrderBook, VenueAdapter } from "../types.js";
import { n, postJson } from "./http.js";
import { SymbolMap } from "./symbols.js";

const INFO = "https://api.hyperliquid.xyz/info";

interface AssetCtx {
  funding: string;
  markPx: string;
  midPx: string | null;
  openInterest: string; // in base units
  dayNtlVlm: string;
}
interface Asset { name: string; isDelisted?: boolean; growthMode?: string | null }
type MetaAndCtxs = [{ universe: Asset[] }, AssetCtx[]];

interface L2Book {
  coin: string;
  time: number;
  levels: [{ px: string; sz: string; n: number }[], { px: string; sz: string; n: number }[]];
}

/**
 * Hyperliquid funding is paid hourly; `funding` from metaAndAssetCtxs is the hourly rate.
 * `dex` selects a HIP-3 builder dex on the same chain and API: "xyz" is trade.xyz (stocks, commodities, FX), the
 * deepest RWA perps anywhere. Its tickers come back as "xyz:NATGAS" and that full name is what l2Book and
 * fundingHistory take. HIP-3 fees are 2x the core rate, cut 90% in growth mode (0.009% taker), so with
 * `growthOnly` we list only growth-mode markets and one venue fee is right for all of them.
 */
export function createHyperliquid(opts: { id?: string; dex?: string; growthOnly?: boolean } = {}): VenueAdapter {
  const id = opts.id ?? "hyperliquid";
  const syms = new SymbolMap();
  const prefix = opts.dex ? `${opts.dex}:` : "";
  return {
    id,
    async fetchMarkets() {
      const [meta, ctxs] = await postJson<MetaAndCtxs>(INFO, opts.dex ? { type: "metaAndAssetCtxs", dex: opts.dex } : { type: "metaAndAssetCtxs" });
      const ts = Date.now();
      const out: MarketSnapshot[] = [];
      meta.universe.forEach((u, i) => {
        const c = ctxs[i];
        if (!c || u.isDelisted || (opts.growthOnly && u.growthMode !== "enabled")) return;
        const { symbol, scale } = syms.add(prefix && u.name.startsWith(prefix) ? u.name.slice(prefix.length) : u.name, u.name);
        const mark = n(c.markPx) / scale;
        if (!(mark > 0)) return;
        out.push({
          venue: id,
          symbol,
          markPx: mark,
          midPx: c.midPx ? n(c.midPx) / scale : mark,
          fundingHourly: n(c.funding),
          fundingIntervalHours: 1,
          openInterestUsd: n(c.openInterest) * scale * mark,
          volume24hUsd: n(c.dayNtlVlm),
          ts,
        });
      });
      return out;
    },
    async fetchFundingHistory(symbol, hours) {
      // Verified live (core and xyz): [{coin, fundingRate (hourly), premium, time}]
      const rows = await postJson<{ fundingRate: string; time: number }[]>(INFO, { type: "fundingHistory", coin: syms.get(symbol).raw, startTime: Date.now() - hours * 3_600_000 });
      return rows.map((r) => ({ ts: r.time, hourly: n(r.fundingRate) }));
    },
    async fetchBook(symbol) {
      const { raw, scale } = syms.get(symbol);
      const b = await postJson<L2Book>(INFO, { type: "l2Book", coin: raw });
      const map = (lv: { px: string; sz: string }[]) => lv.map((l) => [n(l.px) / scale, n(l.sz) * scale] as [number, number]);
      return { venue: id, symbol, bids: map(b.levels[0]), asks: map(b.levels[1]), ts: b.time } satisfies OrderBook;
    },
  };
}

export const hyperliquid = createHyperliquid();
export const tradexyz = createHyperliquid({ id: "tradexyz", dex: "xyz", growthOnly: true });
/** Entropy (entropy.io): HIP-3 dex "io" on Hyperliquid, equities / ETFs / pre-IPO. Same API, tickers "io:NVDA".
 * Growth mode on every live market but PRL: 0.3 bp maker / 0.9 bp taker via API per docs (Atoma lists 0.7 / 0.86); the
 * website adds a 5 bp frontend fee, the API does not. */
export const entropy = createHyperliquid({ id: "entropy", dex: "io", growthOnly: true });
