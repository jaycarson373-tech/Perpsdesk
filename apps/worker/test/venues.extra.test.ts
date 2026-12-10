import { afterEach, describe, expect, it, vi } from "vitest";
import { backpack, extended, paradex } from "../src/venues/extra.js";
import { hyperliquid } from "../src/venues/hyperliquid.js";
import { normalizeSymbol } from "../src/venues/symbols.js";
import { scanFundingArb } from "../src/strategies/fundingArb.js";

// Trimmed real responses captured 2026-12-07.
const FIX: [string, unknown][] = [
  ["info/markets/SOL-USD/orderbook", { status: "OK", data: { market: "SOL-USD", bid: [{ price: "61.733", qty: "9.57" }, { price: "61.732", qty: "81.6" }], ask: [{ price: "61.748", qty: "0.13" }, { price: "61.752", qty: "0.17" }] } }],
  ["info/markets", { status: "OK", data: [
    { name: "SOL-USD", active: true, isOffHours: false, marketStats: { markPrice: "61.4908404", bidPrice: "61.519", askPrice: "61.52", fundingRate: "0.000013", openInterest: "1421700.05", dailyVolume: "2113786.16", nextFundingRate: 1796612400000 } },
    { name: "NVDA-USD", active: true, isOffHours: true, marketStats: { markPrice: "180", fundingRate: "0.00001", openInterest: "1000", dailyVolume: "1000" } },
  ] }],
  ["markets/summary", { results: [{ symbol: "SOL-USD-PERP", mark_price: "61.52914887", bid: "61.5", ask: "61.545", funding_rate: "0.000021485572", funding_interval_minutes: 480, open_interest: "2164.3", volume_24h: "19531.8" }] }],
  ["orderbook/SOL-USD-PERP", { market: "SOL-USD-PERP", asks: [["61.954", "0.17"], ["62.005", "0.51"]], bids: [["61.403", "0.52"], ["60.83", "0.82"]] }],
  ["markPrices", [{ symbol: "SOL_USDC_PERP", markPrice: "61.46", indexPrice: "61.5165", fundingRate: "-0.0000225169564", nextFundingTimestamp: 1796612400000 }, { symbol: "SOL_USDC", markPrice: "61.4" }]],
  ["depth?symbol=SOL_USDC_PERP", { asks: [["61.69", "975.98"], ["61.7", "1446.44"]], bids: [["61.64", "1908.61"], ["61.65", "1690.77"], ["61.68", "166.9"]], lastUpdateId: 1, timestamp: 1 }],
];
const HL_META = [{ universe: [{ name: "kPEPE" }] }, [{ funding: "0.00002", markPx: "0.0105", midPx: "0.0105", openInterest: "1000000", dayNtlVlm: "1" }]];

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  const body = String(url).includes("hyperliquid") ? HL_META : FIX.find(([k]) => String(url).includes(k))?.[1];
  if (body === undefined) throw new Error(`no fixture for ${url}`);
  return new Response(JSON.stringify(body), { status: 200 });
}));

describe("symbol normalization", () => {
  it("maps venue tickers to one base symbol with a contract multiplier", () => {
    expect(normalizeSymbol("kPEPE")).toEqual({ symbol: "PEPE", scale: 1000 });
    expect(normalizeSymbol("1000BONK")).toEqual({ symbol: "BONK", scale: 1000 });
    expect(normalizeSymbol("KBONK-USD")).toEqual({ symbol: "BONK", scale: 1000 });
    expect(normalizeSymbol("kSHIB")).toEqual({ symbol: "SHIB", scale: 1000 });
    expect(normalizeSymbol("KAITO")).toEqual({ symbol: "KAITO", scale: 1 });
    expect(normalizeSymbol("KAS-USDC")).toEqual({ symbol: "KAS", scale: 1 });
    expect(normalizeSymbol("SOL-USD-PERP").symbol).toBe("SOL");
    expect(normalizeSymbol("SOL_USDC_PERP").symbol).toBe("SOL");
    expect(normalizeSymbol("SOL-USD").symbol).toBe("SOL");
    expect(normalizeSymbol("BTC").symbol).toBe("BTC");
  });
  it("prices kPEPE per single PEPE", async () => {
    mockFetch();
    const [m] = await hyperliquid.fetchMarkets();
    expect(m.symbol).toBe("PEPE");
    expect(m.markPx).toBeCloseTo(0.0000105, 10);
  });
});

describe("Extended / Paradex / Backpack adapters", () => {
  it("normalizes funding to hourly and flags off-hours markets", async () => {
    mockFetch();
    const [ext, pdx, bpx] = await Promise.all([extended.fetchMarkets(), paradex.fetchMarkets(), backpack.fetchMarkets()]);
    expect(ext.find((m) => m.symbol === "SOL")!.fundingHourly).toBeCloseTo(0.000013, 10);
    expect(ext.find((m) => m.symbol === "NVDA")!.marketOpen).toBe(false);
    expect(pdx[0].fundingIntervalHours).toBe(8);
    expect(pdx[0].fundingHourly).toBeCloseTo(0.000021485572 / 8, 12);
    expect(bpx).toHaveLength(1); // spot market filtered out
    expect(bpx[0].fundingHourly).toBeCloseTo(-0.0000225169564, 12);
    // cross-venue scan works on the normalized data
    const opps = scanFundingArb([...ext, ...pdx, ...bpx], 72).filter((o) => o.symbol === "SOL");
    expect(opps[0].shortVenue).toBe("extended");
    expect(opps[0].longVenue).toBe("backpack");
  });
  it("returns books best-first, including Backpack's reversed bids", async () => {
    mockFetch();
    await Promise.all([extended.fetchMarkets(), paradex.fetchMarkets(), backpack.fetchMarkets()]);
    const [e, p, b] = await Promise.all([extended.fetchBook("SOL"), paradex.fetchBook("SOL"), backpack.fetchBook("SOL")]);
    expect(b.bids[0][0]).toBe(61.68);
    expect(b.asks[0][0]).toBe(61.69);
    for (const bk of [e, p, b]) {
      expect(bk.bids[0][0]).toBeLessThan(bk.asks[0][0]);
      expect(bk.bids[0][0]).toBeGreaterThanOrEqual(bk.bids[bk.bids.length - 1][0]);
    }
  });
});
