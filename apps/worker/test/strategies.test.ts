import { describe, expect, it } from "vitest";
import { scanFundingArb } from "../src/strategies/fundingArb.js";
import { scanSpreadArb } from "../src/strategies/spreadArb.js";
import { computeQuotes, simulateFills } from "../src/strategies/marketMaker.js";
import type { MarketSnapshot, OrderBook } from "../src/types.js";

const m = (venue: string, symbol: string, fundingHourly: number, markPx = 100): MarketSnapshot => ({ venue, symbol, markPx, midPx: markPx, fundingHourly, ts: 0, openInterestUsd: 1e6 });

describe("funding arb", () => {
  it("shorts the high-funding venue and longs the low one", () => {
    const [top] = scanFundingArb([m("hyperliquid", "SOL", 0.0003), m("lighter", "SOL", -0.0001), m("pacifica", "SOL", 0.0001)], 72);
    expect(top.shortVenue).toBe("hyperliquid");
    expect(top.longVenue).toBe("lighter");
    expect(top.spreadHourly).toBeCloseTo(0.0004);
    expect(top.grossApr).toBeCloseTo(0.0004 * 8760);
    // HL taker 4.5bps + Lighter 0 -> 2*(0.00045) = 0.0009 round trip; breakeven 2.25h
    expect(top.breakevenHours).toBeCloseTo(2.25);
    expect(top.netApr).toBeLessThan(top.grossApr);
  });
  it("ignores symbols on a single venue", () => {
    expect(scanFundingArb([m("hyperliquid", "BTC", 0.001)])).toHaveLength(0);
  });
});

const book = (venue: string, bid: number, ask: number, sz = 1): OrderBook => ({ venue, symbol: "ETH", bids: [[bid, sz]], asks: [[ask, sz]], ts: 0 });

describe("spread arb", () => {
  it("finds buy-low/sell-high across venues net of fees", () => {
    const [o] = scanSpreadArb([book("lighter", 2999, 3000), book("hyperliquid", 3010, 3011)]);
    expect(o.buyVenue).toBe("lighter");
    expect(o.sellVenue).toBe("hyperliquid");
    expect(o.grossBps).toBeCloseTo(33.33, 1);
    expect(o.netBps).toBeCloseTo(33.33 - 4.5, 1);
  });
});

describe("market maker", () => {
  const p = { halfSpreadBps: 5, inventorySkewBps: 10, fsvoBiasBps: 4, quoteSizeBase: 1, maxInventoryBase: 10 };
  it("quotes around mid and never crosses the touch", () => {
    const q = computeQuotes(book("pacifica", 99.99, 100.01), 0, p)!;
    expect(q.bidPx).toBeLessThan(100.01);
    expect(q.askPx).toBeGreaterThan(99.99);
    expect(q.askPx - q.bidPx).toBeGreaterThan(0);
  });
  it("skews down when long and up on bullish FSVO", () => {
    const flat = computeQuotes(book("pacifica", 99, 101), 0, p)!;
    const long = computeQuotes(book("pacifica", 99, 101), 8, p)!;
    const bull = computeQuotes(book("pacifica", 99, 101), 0, p, 1)!;
    expect(long.fairPx).toBeLessThan(flat.fairPx);
    expect(bull.fairPx).toBeGreaterThan(flat.fairPx);
  });
  it("stops bidding at max inventory", () => {
    expect(computeQuotes(book("pacifica", 99, 101), 10, p)!.bidSize).toBe(0);
  });
  it("fills a bid when the next book trades through it", () => {
    const q = computeQuotes(book("pacifica", 99, 101), 0, p)!;
    expect(simulateFills(q, book("pacifica", 98, q.bidPx - 0.01))).toEqual([{ side: "buy", px: q.bidPx, size: 1 }]);
  });
});
