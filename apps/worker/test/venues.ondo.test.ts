import { afterEach, describe, expect, it, vi } from "vitest";
import { createOndo } from "../src/venues/ondo.js";

// Trimmed real responses from api.ondoperps.xyz, captured 2026-12-10 ~22:02 UTC (CME daily break, so commodities isClosed).
const fees = { makerFee: "0.0002", takerFee: "0.0005" };
const CONTRACTS = { success: true, result: [
  { market: "BTC-USD.P", baseCurrency: "BTC", disabled: false, isClosed: false, reduceOnly: false, lastPrice: "47331", openInterest: "49.2916", openInterestUsd: "2333644.62", usdVolume: "8423341.88", fundingRate: "0.0000125", nextFundingRate: "0.0000125", nextFundingRateTimestamp: "2026-12-10T23:00:00Z", ...fees, tags: ["Crypto"] },
  { market: "ADBE-USD.P", baseCurrency: "ADBE", disabled: true, isClosed: false, reduceOnly: false, lastPrice: "0", openInterest: "0", openInterestUsd: "0", usdVolume: "0", fundingRate: "0.0000063", nextFundingRate: "0.0000063", nextFundingRateTimestamp: "2026-12-10T23:00:00Z", ...fees, tags: ["Stock"] },
  { market: "SMSN-USD.P", baseCurrency: "SMSN", disabled: false, isClosed: true, reduceOnly: false, lastPrice: "136.25", openInterest: "1853.21", openInterestUsd: "252499.86", usdVolume: "1094350.46", fundingRate: "-0.0002568", nextFundingRate: "-0.0001582", nextFundingRateTimestamp: "2026-12-10T23:00:00Z", ...fees, tags: ["Stock"] },
  { market: "NATGAS-USD.P", baseCurrency: "NATGAS", disabled: false, isClosed: true, reduceOnly: false, lastPrice: "3.5209", openInterest: "94942", openInterestUsd: "334281.29", usdVolume: "946005.97", fundingRate: "-0.0022561", nextFundingRate: "-0.0022745", nextFundingRateTimestamp: "2026-12-10T23:00:00Z", ...fees, tags: ["Commodity"] },
  { market: "US500-USD.P", baseCurrency: "US500", disabled: false, isClosed: true, reduceOnly: false, lastPrice: "7033.75", openInterest: "2113.127", openInterestUsd: "14863207.04", usdVolume: "49605620.35", fundingRate: "0.0000063", nextFundingRate: "0.0000063", nextFundingRateTimestamp: "2026-12-10T23:00:00Z", ...fees, tags: ["Index"] },
] };
const MARKS = { success: true, result: {
  "BTC-USD.P": { market: "BTC-USD.P", markPrice: "47356.883361", oraclePrice: "47371.55136146874911565", inPriceDiscovery: false },
  "ADBE-USD.P": { market: "ADBE-USD.P", markPrice: "201.55527", oraclePrice: "201.55527", inPriceDiscovery: false },
  "SMSN-USD.P": { market: "SMSN-USD.P", markPrice: "136.25", oraclePrice: "136.796611", inPriceDiscovery: true },
  "NATGAS-USD.P": { market: "NATGAS-USD.P", markPrice: "3.5234", oraclePrice: "3.656869", inPriceDiscovery: true },
  "US500-USD.P": { market: "US500-USD.P", markPrice: "7033.61", oraclePrice: "7035.828946", inPriceDiscovery: true },
} };
const DEPTH = { success: true, result: { market: "BTC-USD.P", time: "2026-12-10T22:02:45.494606566Z",
  asks: [["47356", "0.1055"], ["47361", "0.1847"]], bids: [["47350", "0.0633"], ["47346", "0.0316"]] } };
const HIST = { success: true, result: [
  { market: "NATGAS-USD.P", time: "2026-12-10T22:00:00.049907153Z", fundingRate: "-0.0022561" },
  { market: "NATGAS-USD.P", time: "2026-12-10T21:00:10.983692455Z", fundingRate: "-0.0021315" },
], pageInfo: { prevCursor: "", nextCursor: "PMRHA33TEI5DENZSG4WCEZDJOIRDUML5" } };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.endsWith("/v1/perps/contracts") ? CONTRACTS : u.endsWith("/v1/perps/mark_prices") ? MARKS
      : u.includes("/v1/perps/depth?") ? DEPTH : u.includes("/v1/perps/funding_rate_history?") ? HIST : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Ondo Perps adapter", () => {
  it("joins contracts with mark prices, drops disabled markets, aliases tickers", async () => {
    mockFetch();
    const ms = await createOndo().fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "SAMSUNG", "NATGAS", "SP500"]); // ADBE disabled; SMSN, US500 aliased
    const btc = ms[0];
    expect(btc.venue).toBe("ondo");
    expect(btc.markPx).toBeCloseTo(47356.883361, 6); // mark, not lastPrice
    expect(btc.fundingHourly).toBeCloseTo(0.0000125, 12); // fraction per 1h = 0.00125 %/h, arbxyz showed the same
    expect(btc.fundingIntervalHours).toBe(1);
    expect(btc.nextFundingTs).toBe(Date.UTC(2026, 11, 10, 23));
    expect(btc.openInterestUsd).toBeCloseTo(49.2916 * 47356.883361, 0);
    expect(btc.volume24hUsd).toBeCloseTo(8423341.88, 2);
    expect(btc.marketOpen).toBe(true);
    expect(btc.assetClass).toBe("crypto");
    expect(ms[1].assetClass).toBe("rwa");
    const ng = ms[2];
    expect(ng.fundingHourly).toBeCloseTo(-0.0022561, 10);
    expect(ng.nextFundingHourly).toBeCloseTo(-0.0022745, 10);
    expect(ng.marketOpen).toBe(false); // isClosed (off-hours)
  });

  it("reads depth levels and funding history oldest first", async () => {
    const f = mockFetch();
    const o = createOndo();
    const b = await o.fetchBook("BTC");
    expect(String(f.mock.calls.at(-1)![0])).toContain("market=BTC-USD.P");
    expect(b.bids[0]).toEqual([47350, 0.0633]);
    expect(b.asks[0]).toEqual([47356, 0.1055]);
    const h = await o.fetchFundingHistory!("NATGAS", 2);
    expect(h.map((x) => x.ts)).toEqual([Date.parse("2026-12-10T21:00:10.983Z"), Date.parse("2026-12-10T22:00:00.049Z")]);
    expect(h[1].hourly).toBeCloseTo(-0.0022561, 10);
  });
});
