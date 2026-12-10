import { afterEach, describe, expect, it, vi } from "vitest";
import { createHyperliquid } from "../src/venues/hyperliquid.js";
import { normalizeSymbol } from "../src/venues/symbols.js";

// Trimmed real responses from api.hyperliquid.xyz/info with dex "xyz" (trade.xyz), captured 2026-12-10.
const META = [
  { universe: [
    { name: "xyz:NATGAS", growthMode: "enabled" },
    { name: "xyz:SKHX", growthMode: "enabled" },
    { name: "xyz:OLDCO", growthMode: "enabled", isDelisted: true },
    { name: "xyz:FULLFEE" }, // not in growth mode: 2x core fees, not listed
  ] },
  [
    { funding: "-0.0020633937", openInterest: "5700000", markPx: "3.529", midPx: "3.5295", dayNtlVlm: "61000000" },
    { funding: "0.0000125", openInterest: "186000", markPx: "917.5", midPx: "917.6", dayNtlVlm: "40000000" },
    { funding: "0", openInterest: "0", markPx: "1", midPx: "1", dayNtlVlm: "0" },
    { funding: "0.0001", openInterest: "10", markPx: "5", midPx: "5", dayNtlVlm: "100" },
  ],
];
const BOOK = { coin: "xyz:NATGAS", time: 1796939779915, levels: [[{ px: "3.5247", sz: "1781.1", n: 3 }], [{ px: "3.5251", sz: "900", n: 1 }]] };

const mockFetch = () => {
  const f = vi.fn(async (_url: string, init?: { body?: string }) => {
    const body = JSON.parse(init?.body ?? "{}");
    const data = body.type === "l2Book" ? BOOK : body.type === "fundingHistory" ? [{ coin: body.coin, fundingRate: "-0.0021957683", time: 1796936400064 }] : META;
    return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) } as unknown as Response;
  });
  vi.stubGlobal("fetch", f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe("trade.xyz (Hyperliquid HIP-3 dex xyz)", () => {
  it("lists growth-mode markets under normalized names, asks the API with the xyz: name", async () => {
    const f = mockFetch();
    const xyz = createHyperliquid({ id: "tradexyz", dex: "xyz", growthOnly: true });
    const ms = await xyz.fetchMarkets();
    expect(JSON.parse((f.mock.calls[0][1] as { body: string }).body)).toEqual({ type: "metaAndAssetCtxs", dex: "xyz" });
    expect(ms.map((m) => m.symbol)).toEqual(["NATGAS", "SKHYNIX"]); // SKHX aliased; delisted + full-fee dropped
    const ng = ms[0];
    expect(ng.venue).toBe("tradexyz");
    expect(ng.fundingHourly).toBeCloseTo(-0.0020633937, 10);
    expect(ng.openInterestUsd).toBeCloseTo(5_700_000 * 3.529, 0);
    const book = await xyz.fetchBook("NATGAS");
    expect(JSON.parse((f.mock.calls[1][1] as { body: string }).body)).toEqual({ type: "l2Book", coin: "xyz:NATGAS" });
    expect(book.bids[0]).toEqual([3.5247, 1781.1]);
    const hist = await xyz.fetchFundingHistory!("NATGAS", 24);
    expect(JSON.parse((f.mock.calls[2][1] as { body: string }).body).coin).toBe("xyz:NATGAS");
    expect(hist[0].hourly).toBeCloseTo(-0.0021957683, 10);
  });
});

describe("symbol aliases", () => {
  it("maps the same underlying to one symbol across venues", () => {
    expect(normalizeSymbol("XNG-USD").symbol).toBe("NATGAS"); // Extended
    expect(normalizeSymbol("NG-USD-PERP").symbol).toBe("NATGAS"); // Paradex
    expect(normalizeSymbol("GOLD").symbol).toBe("XAU"); // Phoenix, trade.xyz
    expect(normalizeSymbol("CL").symbol).toBe("WTI");
    expect(normalizeSymbol("SMSN").symbol).toBe("SAMSUNG");
    expect(normalizeSymbol("BZUSDT").symbol).toBe("BRENTOIL"); // Popdex
    expect(normalizeSymbol("US500").symbol).toBe("SP500"); // Ondo, Popdex
    expect(normalizeSymbol("US100").symbol).toBe("XYZ100"); // Ondo
    expect(normalizeSymbol("TECH100").symbol).toBe("XYZ100"); // Popdex
  });
  it("leaves look-alikes that are different assets alone", () => {
    expect(normalizeSymbol("SPX").symbol).toBe("SPX"); // SPX6900 token, not the S&P 500
    expect(normalizeSymbol("GAS").symbol).toBe("GAS"); // NEO gas
    expect(normalizeSymbol("PAXG").symbol).toBe("PAXG");
    expect(normalizeSymbol("SKHY").symbol).toBe("SKHY");
  });
});
