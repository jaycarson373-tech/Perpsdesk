import { describe, expect, it } from "vitest";
import { scanFundingArb } from "../src/strategies/fundingArb.js";
import { FundingHistory, toHourly } from "../src/strategies/fundingHistory.js";
import { execCost, walk } from "../src/strategies/execCost.js";
import { scanSpreadArb } from "../src/strategies/spreadArb.js";
import { computeQuotes, simulateFills } from "../src/strategies/marketMaker.js";
import type { MarketSnapshot, OrderBook } from "../src/types.js";

const m = (venue: string, symbol: string, fundingHourly: number, markPx = 100, fundingIntervalHours = 1): MarketSnapshot => ({ venue, symbol, markPx, midPx: markPx, fundingHourly, fundingIntervalHours, ts: 0, openInterestUsd: 1e6 });

describe("funding arb", () => {
  it("shorts the high-funding venue and longs the low one", () => {
    const [top] = scanFundingArb([m("hyperliquid", "SOL", 0.0003), m("lighter", "SOL", -0.0001), m("pacifica", "SOL", 0.0001)], 72);
    expect(top.shortVenue).toBe("hyperliquid");
    expect(top.longVenue).toBe("lighter");
    expect(top.spreadHourly).toBeCloseTo(0.0004);
    // No funding history yet: ranked at 40% of the snapshot (spikes fade), and never a profit trade.
    expect(top.rankHourly).toBeCloseTo(0.0004 * 0.4);
    expect(top.grossApr).toBeCloseTo(0.0004 * 0.4 * 8760);
    // HL taker 4.5bps + Lighter 0 -> 2*(0.00045) = 0.0009 round trip; breakeven 0.0009 / 0.00016 = 5.625h
    expect(top.breakevenHours).toBeCloseTo(5.625);
    expect(top.netApr).toBeLessThan(top.grossApr);
    expect(top.flags.some((f) => f.startsWith("no funding history"))).toBe(true);
    expect(top.mode).not.toBe("profit");
  });
  it("never trades a dead leg (listed with OI 0 and volume 0)", () => {
    const dead = { ...m("imperial", "UMA", 0), openInterestUsd: 0, volume24hUsd: 0 };
    const [top] = scanFundingArb([dead, m("hyperliquid", "UMA", -0.002)], 72);
    expect(top.flags).toContain("dead market (no OI or no volume)");
    expect(top.mode).toBeNull();
    const unknown = { ...m("txflow", "UMA", 0), openInterestUsd: undefined, volume24hUsd: undefined };
    expect(scanFundingArb([unknown, m("hyperliquid", "UMA", -0.002)], 72)[0].flags).not.toContain("dead market (no OI or no volume)");
  });
  it("only calls it profit on liquid legs that have actually paid over 24h and 7d", () => {
    const now = Date.now();
    const hist = (hiRate: number) => {
      const h = new FundingHistory();
      for (let i = 24 * 7 - 1; i >= 0; i--) { h.record("hyperliquid", "SOL", hiRate, now - i * 3_600_000); h.record("lighter", "SOL", 0, now - i * 3_600_000); }
      return h;
    };
    const liquid = (v: string, f: number) => ({ ...m(v, "SOL", f), volume24hUsd: 5e6, openInterestUsd: 5e6 });
    const good = scanFundingArb([liquid("hyperliquid", 0.0003), liquid("lighter", 0)], { history: hist(0.0003), now });
    expect(good[0].historyHours).toBeGreaterThan(23);
    expect(good[0].mode).toBe("profit");
    // Same pair, but one leg is a $20k market: the APR is a mirage, we can't get in or out.
    const thin = scanFundingArb([{ ...liquid("hyperliquid", 0.0003), openInterestUsd: 20_000 }, liquid("lighter", 0)], { history: hist(0.0003), now });
    expect(thin[0].flags.some((f) => f.startsWith("thin OI"))).toBe(true);
    expect(thin[0].mode).not.toBe("profit");
    // Spread is positive now but the pair lost money over the week: a spike, not carry.
    const flipped = scanFundingArb([liquid("hyperliquid", 0.0003), liquid("lighter", 0)], { history: hist(-0.0002), now });
    expect(flipped[0].mode).not.toBe("profit");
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
    // fees both ways on both legs (2 x 4.5bp) and the half spreads paid again on exit (~1.67 + ~1.66bp)
    expect(o.feeBps).toBeCloseTo(9, 6);
    expect(o.netBps).toBeCloseTo(33.33 - 9 - 3.33, 1);
  });
  it("only trades the excess over a venue pair's normal gap", async () => {
    const { BasisHistory } = await import("../src/strategies/spreadArb.js");
    const h = new BasisHistory();
    const t0 = Date.now() - 3_600_000;
    // Hyperliquid normally sits ~30bp over Lighter (structural, e.g. different oracle): that's not an arb.
    for (let i = 0; i < 60; i++) h.record([book("lighter", 2999.5, 3000.5), book("hyperliquid", 3008.5, 3009.5)], t0 + i * 60_000);
    const [same] = scanSpreadArb([book("lighter", 2999.5, 3000.5), book("hyperliquid", 3008.5, 3009.5)], { basis: h });
    expect(same.normalBps).toBeCloseTo(30, 0);
    expect(same.mode).toBeNull();
    // Now it blows out to ~80bp: ~50bp of that is excess and worth trading.
    const [wide] = scanSpreadArb([book("lighter", 2999.5, 3000.5), book("hyperliquid", 3024.5, 3025.5)], { basis: h });
    expect(wide.excessBps).toBeGreaterThan(45);
    expect(wide.mode).toBe("profit");
    // No history for a pair = no trade (we can't tell structural from transient).
    expect(scanSpreadArb([book("lighter", 2999, 3000), book("hyperliquid", 3010, 3011)], { basis: new BasisHistory() })[0].mode).toBeNull();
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

describe("funding normalization + realism", () => {
  it("compares rates per hour, not raw across intervals", () => {
    // 4h venue at -0.20% raw == -0.05%/h; 1h venue at -0.05%/h. Raw diff looks like 0.15% — real spread is 0.
    const opps = scanFundingArb([m("a", "ERA", toHourly(-0.002, 4), 100, 4), m("b", "ERA", toHourly(-0.0005, 1), 100, 1)], 72);
    expect(opps.every((o) => Math.abs(o.spreadHourly) < 1e-12)).toBe(true);
  });
  it("ranks on realized 24h funding when a snapshot spikes", () => {
    const h = new FundingHistory();
    const now = 10 * 24 * 3_600_000;
    for (let t = now - 24 * 3_600_000; t <= now; t += 3_600_000) { h.record("hyperliquid", "SOL", 0.00005, t); h.record("lighter", "SOL", 0, t); }
    const [o] = scanFundingArb([m("hyperliquid", "SOL", 0.001), m("lighter", "SOL", 0)], { history: h, now, holdHours: 72 });
    expect(o.spreadHourly).toBeCloseTo(0.001);
    expect(o.realized24hHourly).toBeCloseTo(0.00005, 6);
    expect(o.rankHourly).toBeCloseTo(0.00005, 6);
    expect(o.flags).toContain("snapshot spike (24h realized much lower)");
  });
  it("charges bid/ask and slippage at size", () => {
    const bk = { venue: "pacifica", symbol: "SOL", bids: [[99.9, 1], [99.5, 10]] as [number, number][], asks: [[100.1, 1], [100.5, 10]] as [number, number][], ts: 0 };
    expect(walk(bk.asks, 50).complete).toBe(true);
    const c = execCost(bk, 500)!;
    expect(c.halfSpreadFrac).toBeCloseTo(0.001, 4);
    expect(c.buySlipFrac).toBeGreaterThan(0);
    expect(execCost(bk, 1e6)!.fillable).toBe(false);
    const costs = new Map([["pacifica:SOL", c], ["lighter:SOL", c]]);
    const [withCost] = scanFundingArb([m("pacifica", "SOL", 0.0003), m("lighter", "SOL", 0)], { costs, holdHours: 72 });
    const [noCost] = scanFundingArb([m("pacifica", "SOL", 0.0003), m("lighter", "SOL", 0)], 72);
    expect(withCost.netApr).toBeLessThan(noCost.netApr);
  });
});

describe("funding history seeding", () => {
  it("merges older seeded rows behind live samples and keeps time order", () => {
    const h = new FundingHistory();
    const now = 100 * 3_600_000;
    h.record("hyperliquid", "SOL", 0.0002, now - 60_000); // live sample first
    h.seed("hyperliquid", "SOL", Array.from({ length: 24 }, (_, i) => ({ ts: now - (24 - i) * 3_600_000, hourly: 0.00001 })), now);
    const a = h.avg("hyperliquid", "SOL", 24 * 3_600_000, now)!;
    expect(a.coverage).toBeGreaterThan(0.9);
    expect(a.hourly).toBeLessThan(0.00003); // dominated by 23h of 0.00001, not the single live spike
    const arr = (h.toJSON() as Record<string, { ts: number }[]>)["hyperliquid:SOL"];
    expect(arr.every((x, i) => i === 0 || x.ts > arr[i - 1].ts)).toBe(true);
  });
});
