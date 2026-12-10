import { afterEach, describe, expect, it, vi } from "vitest";
import { createPopdex, popdexSnapshot } from "../src/venues/popdex.js";

// Trimmed real responses from app.popdex.xyz/api, captured 2026-12-10 ~22:06 UTC.
const cfg = { category: "Futures", status: "Trading", fundingInterval: "1", minNotional: "10", delistTime: null };
const SYMBOLS = { code: "200", msg: "success", data: [
  { symbolId: "20000", symbol: "BTCUSDT", baseToken: "BTC", assetClass: "Crypto", fundingBaseRate: "0.0001000000", tickSize: "1", lotSize: "0.0001", ...cfg },
  { symbolId: "21002", symbol: "BZUSDT", baseToken: "BZ", assetClass: "Rwa", fundingBaseRate: "0.0000500000", tickSize: "0.001", lotSize: "0.01", ...cfg },
  { symbolId: "20007", symbol: "kPEPEUSDT", baseToken: "kPEPE", assetClass: "Crypto", fundingBaseRate: "0.0001000000", tickSize: "0.000001", lotSize: "1", ...cfg },
  { symbolId: "21114", symbol: "SAMSUNGUSDT", baseToken: "SAMSUNG", assetClass: "Rwa", fundingBaseRate: "0.0000500000", tickSize: "0.01", lotSize: "0.01", ...cfg },
] };
const T = {
  BTC: { category: "futures", symbolId: "20000", symbol: "BTCUSDT", lastPrice: "47385", ask1Price: "47385", bid1Price: "47383", turnover24h: "144567359.4155", volume24h: "2993.4335", indexPrice: "47409", markPrice: "47387", fundingRate: "0.0000059", openInterest: "1758.3663", updatedTime: "1796940409118", status: "Trading" },
  BZ: { category: "futures", symbolId: "21002", symbol: "BZUSDT", lastPrice: "88.103", ask1Price: "88.092", bid1Price: "88.078", turnover24h: "221415.54022", volume24h: "2501.4", indexPrice: "88.353", markPrice: "88.085", fundingRate: "-0.0003434", openInterest: "1730.48", updatedTime: "1796940409118", status: "Trading" },
  PEPE: { category: "futures", symbolId: "20007", symbol: "kPEPEUSDT", lastPrice: "0.00364", ask1Price: "0.003643", bid1Price: "0.00364", turnover24h: "168800.233318", volume24h: "46570796", indexPrice: "0.003643", markPrice: "0.003641", fundingRate: "0.0000125", openInterest: "4996665", updatedTime: "1796940409118", status: "Trading" },
  SAMSUNG: { category: "futures", symbolId: "21114", symbol: "SAMSUNGUSDT", lastPrice: "136.6", ask1Price: "136.58", bid1Price: "136.56", turnover24h: "304005.4356", volume24h: "2149.2", indexPrice: "136.52", markPrice: "136.57", fundingRate: "0.0000063", openInterest: "701.05", updatedTime: "1796940409118", status: "Trading" },
};
// The API pages at most 100 tickers; split these over two pages to exercise the cursor.
const PAGE1 = { code: "200", msg: "success", cursor: "2", preCursor: "", total: "4", limit: "2", data: [T.BTC, T.BZ] };
const PAGE2 = { code: "200", msg: "success", cursor: "4", preCursor: "", total: "4", limit: "2", data: [T.PEPE, { ...T.SAMSUNG, status: "Suspended" }] };
const BOOK = { code: "200", msg: "success", blockNumber: "115198859", blockTime: "1796940348754", data: {
  asks: [["47402", "0.0307"], ["47403", "0.4954"]], bids: [["47399", "0.4701"], ["47398", "0.1755"]] } };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.includes("/v1/config/symbols?") ? SYMBOLS : u.includes("/v1/market/tickers?") ? (u.includes("cursor=2") ? PAGE2 : PAGE1)
      : u.includes("/v1/market/orderbook?") ? BOOK : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Popdex adapter", () => {
  it("pages through tickers, normalizes symbols and units", async () => {
    mockFetch();
    const ms = await createPopdex().fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "BRENTOIL", "PEPE", "SAMSUNG"]); // BZ aliased, kPEPE x1000
    const [btc, brent, pepe, samsung] = ms;
    expect(btc.venue).toBe("popdex");
    expect(btc.markPx).toBe(47387);
    expect(btc.fundingHourly).toBeCloseTo(0.0000059, 12); // fraction per 1h interval; arbxyz showed 0.00057-0.00116 %/h
    expect(btc.fundingIntervalHours).toBe(1);
    expect(btc.openInterestUsd).toBeCloseTo(1758.3663 * 47387, 0); // ~$83M, arbxyz showed $83.3M
    expect(btc.volume24hUsd).toBeCloseTo(144567359.4, 0);
    expect(brent.fundingHourly).toBeCloseTo(-0.0003434, 10);
    expect(pepe.markPx).toBeCloseTo(0.000003641, 12);
    expect(pepe.openInterestUsd).toBeCloseTo(4996665 * 0.003641, 2);
    expect(btc.marketOpen).toBe(true);
    expect(samsung.marketOpen).toBe(false);
    expect(btc.assetClass).toBe("crypto");
    expect(brent.assetClass).toBe("rwa");
  });

  it("skips delisted markets", () => {
    expect(popdexSnapshot({ ...T.BTC, status: "Delisted" }, undefined, "popdex", 0)).toBeUndefined();
    expect(popdexSnapshot(T.BTC, { symbol: "BTCUSDT", baseToken: "BTC", delistTime: "1000" }, "popdex", 2000)).toBeUndefined();
    expect(popdexSnapshot({ ...T.BTC, markPrice: "0" }, undefined, "popdex", 0)).toBeUndefined();
  });

  it("reads book levels with the venue's own ticker", async () => {
    const f = mockFetch();
    const b = await createPopdex().fetchBook("BTC");
    expect(String(f.mock.calls.at(-1)![0])).toContain("symbol=BTCUSDT");
    expect(b.bids[0]).toEqual([47399, 0.4701]);
    expect(b.asks[0]).toEqual([47402, 0.0307]);
  });
});
