import { afterEach, describe, expect, it, vi } from "vitest";
import { createLighter, lighterrh } from "../src/venues/lighter.js";

// Trimmed real responses from api.rh.lighter.xyz/api/v1 (Lighter on Robinhood Chain), captured 2026-12-10.
const DETAILS = { code: 200, order_book_details: [
  { market_id: 1, symbol: "BTC", status: "active", is_frozen: false, mark_price: "47364.3", last_trade_price: 47365.5, open_interest: 138.92521, daily_quote_token_volume: 65234409.360849, taker_fee: "0.0000", maker_fee: "0.0000" },
  { market_id: 4112, symbol: "NATGAS", status: "active", is_frozen: false, mark_price: "3.5357", last_trade_price: 3.5284, open_interest: 11858.78, daily_quote_token_volume: 297597.773145, taker_fee: "0.0000", maker_fee: "0.0000" },
  { market_id: 4120, symbol: "1000PEPE", status: "active", is_frozen: false, mark_price: "0.003639", last_trade_price: 0.003621, open_interest: 7856898, daily_quote_token_volume: 14347.384273, taker_fee: "0.0000", maker_fee: "0.0000" },
  { market_id: 32, symbol: "SNDK_DELISTED", status: "inactive", is_frozen: false, mark_price: "776.52", last_trade_price: 776.52, open_interest: 0, daily_quote_token_volume: 0, taker_fee: "0.0000", maker_fee: "0.0000" },
] };
const RATES = { code: 200, funding_rates: [
  { market_id: 1, exchange: "binance", symbol: "BTC", rate: 8.613e-5 },
  { market_id: 1, exchange: "hyperliquid", symbol: "BTC", rate: 0.0001 },
  { market_id: 1, exchange: "lighter", symbol: "BTC", rate: 3.2e-5 },
  { market_id: 4112, exchange: "lighter", symbol: "NATGAS", rate: -0.017552 },
  { market_id: 4120, exchange: "lighter", symbol: "1000PEPE", rate: 9.599999999999999e-5 },
] };
const BOOK = { code: 200, bids: [{ price: "47347.3", remaining_base_amount: "0.40361" }], asks: [{ price: "47351.8", remaining_base_amount: "0.14858" }] };
const FUNDINGS = { code: 200, resolution: "1h", fundings: [
  { timestamp: 1796936400, value: "0.00786478", rate: "0.2142", direction: "short" },
  { timestamp: 1796940000, value: "0.00804790", rate: "0.2196", direction: "short" },
] };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.includes("/orderBookDetails") ? DETAILS : u.includes("/funding-rates") ? RATES : u.includes("/orderBookOrders") ? BOOK : u.includes("/fundings?") ? FUNDINGS : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Lighter RH (same Lighter API, Robinhood Chain host)", () => {
  it("is a separate venue on api.rh.lighter.xyz", async () => {
    const f = mockFetch();
    expect(lighterrh.id).toBe("lighterrh");
    const ms = await lighterrh.fetchMarkets();
    expect(f.mock.calls.every(([u]) => String(u).startsWith("https://api.rh.lighter.xyz/api/v1/"))).toBe(true);
    expect(ms.every((m) => m.venue === "lighterrh")).toBe(true);
  });

  it("uses Lighter's own 8h-normalized rate /8, skips delisted markets, scales 1000x tickers", async () => {
    mockFetch();
    const rh = createLighter({ id: "lighterrh", base: "https://api.rh.lighter.xyz/api/v1" });
    const ms = await rh.fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "NATGAS", "PEPE"]); // SNDK_DELISTED (inactive) dropped
    const [btc, ng, pepe] = ms;
    expect(btc.fundingHourly).toBeCloseTo(0.000004, 12); // 0.0004 %/h, arbxyz showed the same
    expect(ng.fundingHourly).toBeCloseTo(-0.002194, 9); // -0.2194 %/h, arbxyz -0.2194
    expect(btc.openInterestUsd).toBeCloseTo(138.92521 * 47364.3, 0); // one side, like Hyperliquid
    expect(btc.volume24hUsd).toBeCloseTo(65234409.36, 1);
    expect(pepe.markPx).toBeCloseTo(0.000003639, 12);
    expect(pepe.openInterestUsd).toBeCloseTo(7856898 * 0.003639, 2);
  });

  it("reads the book and signed hourly history", async () => {
    mockFetch();
    const rh = createLighter({ id: "lighterrh", base: "https://api.rh.lighter.xyz/api/v1" });
    await rh.fetchMarkets();
    const b = await rh.fetchBook("BTC");
    expect(b.bids[0]).toEqual([47347.3, 0.40361]);
    expect(b.asks[0]).toEqual([47351.8, 0.14858]);
    const h = await rh.fetchFundingHistory!("NATGAS", 2);
    expect(h.map((x) => x.ts)).toEqual([1796936400000, 1796940000000]);
    expect(h[1].hourly).toBeCloseTo(-0.002196, 9); // shorts paid
  });
});
