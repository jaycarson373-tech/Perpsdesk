import { afterEach, describe, expect, it, vi } from "vitest";
import { createRisex, risexFundingHourly, risexSymbol } from "../src/venues/risex.js";

// Trimmed real responses from api.rise.trade, captured 2026-12-10.
const BTC = {
  market_id: "1",
  config: { name: "BTC/USDC", step_size: "0.000001", step_price: "0.1", max_leverage: "50", min_order_size: "0.00015", unlocked: true },
  quote_asset_symbol: "USDC", quote_volume_24h: "24236061.0285139", last_price: "47423.8",
  mark_price: "47423.679816394375754001", open_interest: "122.938048", funding_interval: "3600000000000",
  next_funding_time: "1796936400000000000", current_funding_rate: "0.000010522751919276",
  funding_rate_8h: "0.000084182015354208", active: true, reduce_only: false,
};
const MARKETS = { data: { markets: [
  { ...BTC, market_id: "9", config: { ...BTC.config, name: "DOGE/USDC [deprecated-1779958099]" } },
  BTC,
  { ...BTC, market_id: "40", config: { ...BTC.config, name: "SNDK/USDC" }, active: false, mark_price: "120.5" },
] } };
const BOOK = { data: { market_id: "1",
  bids: [{ price: "47428.9", quantity: "4.582923", order_count: 1 }, { price: "47425.1", quantity: "0.105429", order_count: 1 }],
  asks: [{ price: "47429", quantity: "0.000429", order_count: 1 }, { price: "47431.4", quantity: "4.602122", order_count: 2 }] } };
const HIST = { data: { market_id: "1", records: [
  { funding_rate: "0.000010522751919276", end_time: "1796932800000000000" },
  { funding_rate: "0.000011042143692119", end_time: "1796929200000000000" },
] } };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string) => {
    const u = String(url);
    const body = u.includes("/v1/orderbook") ? BOOK : u.includes("funding-rate-history") ? HIST : u.endsWith("/v1/markets") ? MARKETS : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("RISEx adapter", () => {
  it("parses symbols and skips deprecated markets", () => {
    expect(risexSymbol(BTC)).toBe("BTC");
    expect(risexSymbol({ market_id: "9", config: { name: "DOGE/USDC [deprecated-1779958099]" } })).toBeUndefined();
    expect(risexFundingHourly(BTC)).toBeCloseTo(0.0000105227, 9); // 8h rate / 8 == current hourly
  });

  it("reads mark, hourly funding, ns timestamps, OI in USD and closed markets", async () => {
    mockFetch();
    const rx = createRisex("mainnet");
    const ms = await rx.fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "SNDK"]);
    const btc = ms[0];
    expect(btc.fundingIntervalHours).toBe(1);
    expect(btc.nextFundingTs).toBe(1796936400000);
    expect(btc.openInterestUsd).toBeCloseTo(122.938048 * 47423.68, 0);
    expect(btc.marketOpen).toBe(true);
    expect(ms[1].marketOpen).toBe(false);
    expect(rx.marketInfo("BTC")).toEqual({ tick: 0.1, lot: 0.000001, minOrderBase: 0.00015, maxLeverage: 50 });
  });

  it("reads book levels and funding history oldest first", async () => {
    mockFetch();
    const rx = createRisex("mainnet");
    const b = await rx.fetchBook("BTC");
    expect(b.bids[0]).toEqual([47428.9, 4.582923]);
    expect(b.asks[0]).toEqual([47429, 0.000429]);
    const h = await rx.fetchFundingHistory!("BTC", 2);
    expect(h.map((x) => x.ts)).toEqual([1796929200000, 1796932800000]);
    expect(h[1].hourly).toBeCloseTo(0.0000105227, 9);
  });
});
