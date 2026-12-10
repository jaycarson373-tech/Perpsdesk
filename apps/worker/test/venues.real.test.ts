import { afterEach, describe, expect, it, vi } from "vitest";
import { createReal, realLevels, realSymbol } from "../src/venues/real.js";

// Trimmed real responses from indexer.api.real.xyz, captured 2026-12-10.
const BTC_ID = "0x03d9f492be9ec3289c0ecbd5b60e9df3c8c74bb5fd51f697a2b85f065f51a9d5";
const ETH_ID = "0x0bcb88ff6a2c7b394e2579bd0ef659d6344143f9d3e0dd8fb64e86300bc2f010";
const MARKETS = { data: [
  { id: BTC_ID, symbol: "BTC-USDT", price: "47531.342724126542499424",
    funding: { settlement_frequency_ms: "3600000" },
    order_rules: { tick_size: "0.1", lot_size: "0.0001", min_order_value: "10" },
    risk_engine: { max_leverage: "40" }, trading_mode: { effective_mode: "ContinuousTrading" } },
  { id: ETH_ID, symbol: "ETH-USDT", price: "1471.2", funding: { settlement_frequency_ms: "3600000" },
    trading_mode: { effective_mode: "ReduceOnly" } },
] };
const FUNDING = { data: [
  { market_id: BTC_ID, funding_rate: "0.000008935003936688", settled_at_ms: 1796932801076 },
  { market_id: BTC_ID, funding_rate: "0.00002", settled_at_ms: 1796929201000 },
] };
const BOOK = { data: [
  { price: "47509.8", remaining_quantity: "0.9156", side: "Buy", status: "Active", type: "Limit", conditional: null },
  { price: "47508.2", remaining_quantity: "0.9171", side: "Buy", status: "Active", type: "Limit", conditional: null },
  { price: "47509.8", remaining_quantity: "0.1", side: "Buy", status: "Active", type: "Limit", conditional: null },
  { price: "47512.2", remaining_quantity: "0.9217", side: "Sell", status: "Active", type: "Limit", conditional: null },
  { price: "47513.8", remaining_quantity: "0.9248", side: "Sell", status: "Active", type: "Limit", conditional: null },
  { price: null, remaining_quantity: "1", side: "Sell", status: "Pending", type: "Market", conditional: { trigger_price: "47000" } },
  { price: "47000", remaining_quantity: "1", side: "Buy", status: "Pending", type: "Limit", conditional: { trigger_price: "47000" } },
] };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  const u = String(url);
  const body = u.includes("/orderbook") ? BOOK : u.includes("funding-rates") ? FUNDING : u.endsWith("/markets") ? MARKETS : undefined;
  if (body === undefined) throw new Error(`no fixture for ${u}`);
  return new Response(JSON.stringify(body), { status: 200 });
}));

describe("REAL adapter", () => {
  it("normalizes symbols and keeps HL-mirrored testnet markets apart", () => {
    expect(realSymbol("BTC-USDT")).toBe("BTC");
    expect(realSymbol("XAUT-USDT")).toBe("XAUT");
    expect(realSymbol("BTC-USDT-HL")).toBe("BTC-HL");
  });

  it("reads mark, hourly funding, market rules and paused markets", async () => {
    mockFetch();
    const real = createReal("mainnet");
    const ms = await real.fetchMarkets();
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.markPx).toBeCloseTo(47531.34, 2);
    expect(btc.fundingIntervalHours).toBe(1);
    expect(btc.fundingHourly).toBeCloseTo(0.000008935003936688, 15); // newest row wins
    expect(btc.marketOpen).toBe(true);
    expect(ms.find((m) => m.symbol === "ETH")!.marketOpen).toBe(false);
    expect(ms.find((m) => m.symbol === "ETH")!.fundingHourly).toBe(0); // no settlement yet
    expect(real.marketInfo("BTC")).toEqual({ tick: 0.1, lot: 0.0001, minOrderUsd: 10, maxLeverage: 40 });
  });

  it("builds a best-first book from resting orders, ignoring pending and conditional ones", async () => {
    mockFetch();
    const real = createReal("mainnet");
    const b = await real.fetchBook("BTC");
    expect(b.bids[0][0]).toBe(47509.8);
    expect(b.bids[0][1]).toBeCloseTo(1.0156, 10); // two orders at the same price aggregate
    expect(b.bids).toHaveLength(2);
    expect(b.asks[0][0]).toBe(47512.2);
    expect(b.bids[0][0]).toBeLessThan(b.asks[0][0]);
    expect(realLevels([]).bids).toEqual([]);
  });

  it("returns funding history oldest first", async () => {
    mockFetch();
    const h = await createReal("mainnet").fetchFundingHistory!("BTC", 24);
    expect(h.map((x) => x.ts)).toEqual([1796929201000, 1796932801076]);
  });
});
