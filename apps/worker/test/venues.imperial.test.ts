import { afterEach, describe, expect, it, vi } from "vitest";
import { createImperial, imperialSnapshot } from "../src/venues/imperial.js";

// Trimmed real responses from api.imperial.trade, captured 2026-12-10.
const MARKETS = [
  { symbol: "BTC", marketId: 1, markPrice: 47553.2, indexPrice: 47574.2, imperialFundingRate1hPct: 0.00118908,
    openInterest: 30.66624215108479, volume24hUsd: 13863320.728932, maxLeverage: 232.46, minQuoteAmount: 10,
    minBaseAmount: 7e-5, priceDecimals: 1, reduceOnly: false },
  { symbol: "AAOI", marketId: 300, markPrice: 21.5, imperialFundingRate1hPct: null, openInterest: null,
    volume24hUsd: 0, maxLeverage: 10, minQuoteAmount: 10, priceDecimals: 3, reduceOnly: true },
  { symbol: "DEAD", marketId: 301, markPrice: null, imperialFundingRate1hPct: null, reduceOnly: true },
];
const BOOK = {
  market: "BTC", marketId: 1,
  bids: [{ price: 47547.2, size: 0.02103, quoteSize: 999.9, total: 0.02103 }, { price: 47547.1, size: 0.00098, quoteSize: 46.6, total: 0.022 }],
  asks: [{ price: 47549.2, size: 0.6004, quoteSize: 28548.5, total: 0.6004 }, { price: 47549.7, size: 0, quoteSize: 0, total: 0.6004 }],
  bestBid: 47547.2, bestAsk: 47549.2, mid: 47548.2,
};

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.includes("/armada/orderbook") ? BOOK : u.endsWith("/armada/markets") ? MARKETS : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Imperial adapter", () => {
  it("converts percent-per-hour funding, base OI to USD, and flags reduce-only markets", () => {
    const s = imperialSnapshot(MARKETS[0], "imperial", 1)!;
    expect(s.fundingHourly).toBeCloseTo(0.0000118908, 12);
    expect(s.fundingIntervalHours).toBe(1);
    expect(s.openInterestUsd).toBeCloseTo(30.66624215108479 * 47553.2, 2);
    expect(s.volume24hUsd).toBeCloseTo(13863320.73, 1);
    expect(s.marketOpen).toBe(true);
    const ro = imperialSnapshot(MARKETS[1], "imperial", 1)!;
    expect(ro.fundingHourly).toBe(0); // no Imperial rate and no reference rate
    // No Imperial rate yet: it charges close to the reference venue's rate once OI builds, so that is the rate, not 0%.
    expect(imperialSnapshot({ ...MARKETS[1], fundingRate1hPct: -0.0246 }, "imperial", 1)!.fundingHourly).toBeCloseTo(-0.000246, 9);
    expect(ro.marketOpen).toBe(false);
    expect(ro.openInterestUsd).toBeUndefined();
  });

  it("drops markets without a mark and exposes order rules", async () => {
    mockFetch();
    const imp = createImperial();
    const ms = await imp.fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "AAOI"]);
    expect(imp.marketInfo("BTC")).toEqual({ tick: 0.1, minOrderUsd: 10, minBase: 7e-5, maxLeverage: 232.46, hasFunding: true });
    expect(imp.marketInfo("AAOI")?.hasFunding).toBe(false);
  });

  it("reads the aggregated book and skips empty levels", async () => {
    const f = mockFetch();
    const b = await createImperial().fetchBook("BTC");
    expect(f.mock.calls.map((c) => String(c[0])).some((u) => u.includes("/armada/orderbook?asset=BTC&depth=50"))).toBe(true);
    expect(b.bids[0]).toEqual([47547.2, 0.02103]);
    expect(b.asks).toEqual([[47549.2, 0.6004]]);
  });
});
