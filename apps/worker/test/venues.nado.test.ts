import { afterEach, describe, expect, it, vi } from "vitest";
import { createNado } from "../src/venues/nado.js";

// Trimmed real responses from api.prod.nado.xyz, captured 2026-12-10 ~22:03 UTC.
const fee = { taker_fee_rate_x18: "350000000000000", maker_fee_rate_x18: "100000000000000" };
const SYMBOLS = { status: "success", data: { symbols: {
  "BTC-PERP": { type: "perp", product_id: 2, symbol: "BTC-PERP", trading_status: "live", ...fee },
  "EURUSD-PERP": { type: "perp", product_id: 92, symbol: "EURUSD-PERP", trading_status: "reduce_only", taker_fee_rate_x18: "70000000000000", maker_fee_rate_x18: "20000000000000" },
  "VIRTUAL-PERP": { type: "perp", product_id: 84, symbol: "VIRTUAL-PERP", trading_status: "not_tradable", ...fee },
  "kPEPE-PERP": { type: "perp", product_id: 38, symbol: "kPEPE-PERP", trading_status: "live", ...fee },
  wTSLAx: { type: "spot", product_id: 155, symbol: "wTSLAx", trading_status: "live", ...fee },
} } };
const oi = (base: number, px: number) => ({ open_interest: base * 2, long_open_interest: base, short_open_interest: base, long_open_interest_usd: base * px });
const CONTRACTS = {
  "BTC-PERP_USDT0": { product_id: 2, ticker_id: "BTC-PERP_USDT0", base_currency: "BTC-PERP", quote_currency: "USDT0", last_price: 47372.0, quote_volume: 152034124.79780272, product_type: "perpetual", index_price: 47387.736778303704, mark_price: 47384.18601770879, funding_rate: -7.9983914015009e-5, next_funding_rate_timestamp: 1796943600, funding_interval_minutes: 60.0, ...oi(139.94975, 47384.18601770879) },
  "EURUSD-PERP_USDT0": { product_id: 92, ticker_id: "EURUSD-PERP_USDT0", base_currency: "EURUSD-PERP", quote_currency: "USDT0", last_price: 1.10672, quote_volume: 0.0, product_type: "perpetual", index_price: 1.0771193691552543, mark_price: 1.0771193691552543, funding_rate: 0.0, next_funding_rate_timestamp: 1796943600, funding_interval_minutes: 60.0, ...oi(10396.0, 1.0771193691552543) },
  "VIRTUAL-PERP_USDT0": { product_id: 84, ticker_id: "VIRTUAL-PERP_USDT0", base_currency: "VIRTUAL-PERP", quote_currency: "USDT0", last_price: 0.0, quote_volume: 0.0, product_type: "perpetual", index_price: 0.2625, mark_price: 0.26257875, funding_rate: 0.000299999999999999, next_funding_rate_timestamp: 1796943600, funding_interval_minutes: 60.0, ...oi(0, 0.26257875) },
  "kPEPE-PERP_USDT0": { product_id: 38, ticker_id: "kPEPE-PERP_USDT0", base_currency: "kPEPE-PERP", quote_currency: "USDT0", last_price: 0.003636, quote_volume: 7989.136671509705, product_type: "perpetual", index_price: 0.003636499999999998, mark_price: 0.003637590949999997, funding_rate: 0.000299999999999851, next_funding_rate_timestamp: 1796943600, funding_interval_minutes: 60.0, ...oi(6057000.0, 0.003637590949999997) },
};
const BOOK = { product_id: 2, ticker_id: "BTC-PERP_USDT0", bids: [[47394.0, 5.21125], [47393.0, 1.0543]], asks: [[47395.0, 1.7596], [47396.0, 0.9705]], timestamp: 1796940235590 };
const HIST = { funding_rates: [
  { product_id: 2, timestamp: "1796936400", funding_rate_x18: "2201906132769" },
  { product_id: 2, timestamp: "1796940000", funding_rate_x18: "-3423469576735" },
] };

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => {
  const f = vi.fn(async (url: string, _init?: RequestInit) => {
    const u = String(url);
    const body = u.includes("/gateway/v1/query?type=symbols") ? SYMBOLS : u.includes("/archive/v2/contracts") ? CONTRACTS
      : u.includes("/gateway/v2/orderbook?") ? BOOK : u.endsWith("/archive/v1") ? HIST : undefined;
    if (body === undefined) throw new Error(`no fixture for ${u}`);
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("Nado adapter", () => {
  it("turns the 24h funding rate into hourly, skips not_tradable, flags reduce_only", async () => {
    mockFetch();
    const ms = await createNado().fetchMarkets();
    expect(ms.map((m) => m.symbol)).toEqual(["BTC", "EUR", "PEPE"]); // VIRTUAL not_tradable dropped
    const [btc, eur, pepe] = ms;
    expect(btc.venue).toBe("nado");
    expect(btc.fundingHourly).toBeCloseTo(-7.9983914015009e-5 / 24, 14);
    // Baseline (interest only) is 0.01%/8h: reported as 0.03%/day, so /24 lands on Hyperliquid's 0.00125 %/h.
    expect(pepe.fundingHourly).toBeCloseTo(0.0000125, 12);
    expect(btc.fundingIntervalHours).toBe(1);
    expect(btc.nextFundingTs).toBe(1796943600000);
    expect(btc.openInterestUsd).toBeCloseTo(139.94975 * 47384.186, 0); // one side (open_interest counts both)
    expect(btc.volume24hUsd).toBeCloseTo(152034124.8, 0);
    expect(btc.marketOpen).toBe(true);
    expect(eur.marketOpen).toBe(false);
    expect(pepe.markPx).toBeCloseTo(0.00000363759095, 13); // kPEPE is per 1000
  });

  it("reads the book and posts for hourly funding history", async () => {
    const f = mockFetch();
    const nd = createNado();
    const b = await nd.fetchBook("BTC");
    expect(String(f.mock.calls.at(-1)![0])).toContain("ticker_id=BTC-PERP_USDT0");
    expect(b.bids[0]).toEqual([47394, 5.21125]);
    expect(b.asks[0]).toEqual([47395, 1.7596]);
    expect(b.ts).toBe(1796940235590);
    const h = await nd.fetchFundingHistory!("BTC", 2);
    const [, init] = f.mock.calls.at(-1)!;
    expect(JSON.parse(String(init?.body)).funding_rate_history.product_id).toBe(2);
    expect(h.map((x) => x.ts)).toEqual([1796936400000, 1796940000000]);
    expect(h[1].hourly).toBeCloseTo(-3.423469576735e-6, 15);
  });
});
