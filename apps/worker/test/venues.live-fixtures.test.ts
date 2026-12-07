import { afterEach, describe, expect, it, vi } from "vitest";
import { hyperliquid } from "../src/venues/hyperliquid.js";
import { pacifica } from "../src/venues/pacifica.js";
import { lighter } from "../src/venues/lighter.js";

// Trimmed real responses captured 2026-12-07 from each venue's public API.
const FIX: [string, unknown][] = [
  ["funding-rates", { code: 200, funding_rates: [
    { exchange: "hyperliquid", market_id: 2, rate: 0.0001, symbol: "SOL" },
    { exchange: "lighter", market_id: 2, rate: 0.000096, symbol: "SOL" },
  ] }],
  ["orderBookDetails", { code: 200, order_book_details: [{ market_id: 2, symbol: "SOL", mark_price: "61.682", last_trade_price: 61.671, open_interest: 112414.665, daily_quote_token_volume: 42007004.69 }] }],
  ["orderBookOrders", { code: 200, bids: [{ price: "61.662", remaining_base_amount: "11.232" }], asks: [{ price: "61.668", remaining_base_amount: "17.809" }] }],
  ["info/prices", { success: true, error: null, data: [{ symbol: "SOL", funding: "0.0000125", next_funding: "0.0000125", mark: "61.635656", mid: "61.665", open_interest: "167430.9", volume_24h: "1514724.04", timestamp: 1796611752234 }] }],
  ["/book?symbol=SOL", { success: true, error: null, data: { s: "SOL", t: 1796611768491, l: [[{ p: "61.68", a: "14.98", n: 2 }], [{ p: "61.69", a: "124.29", n: 2 }]] } }],
];
const HL_META = [{ universe: [{ name: "SOL", szDecimals: 2 }] }, [{ funding: "0.0000125", markPx: "61.731", midPx: "61.7135", openInterest: "4320049.48", dayNtlVlm: "239262128.48" }]];
const HL_BOOK = { coin: "SOL", time: 1796611783866, levels: [[{ px: "61.7", sz: "101.75", n: 1 }], [{ px: "61.705", sz: "58.5", n: 3 }]] };

afterEach(() => vi.unstubAllGlobals());
function mockFetch() {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    let body: unknown;
    if (String(url).includes("hyperliquid")) body = JSON.parse(String(init?.body)).type === "l2Book" ? HL_BOOK : HL_META;
    else body = FIX.find(([k]) => String(url).includes(k))?.[1];
    if (body === undefined) throw new Error(`no fixture for ${url}`);
    return new Response(JSON.stringify(body), { status: 200 });
  }));
}

describe("venue adapters vs live-captured responses", () => {
  it("all three report SOL funding on the same hourly scale", async () => {
    mockFetch();
    const [h] = await hyperliquid.fetchMarkets();
    const [p] = await pacifica.fetchMarkets();
    const [l] = await lighter.fetchMarkets();
    expect(h.fundingHourly).toBeCloseTo(0.0000125, 10);
    expect(p.fundingHourly).toBeCloseTo(0.0000125, 10);
    expect(l.fundingHourly).toBeCloseTo(0.000012, 10); // /funding-rates is 8h-normalized
    // Lighter's own row vs Hyperliquid's row on Lighter's endpoint have the same 8x scaling
    expect(l.fundingHourly / h.fundingHourly).toBeGreaterThan(0.5);
    expect(l.fundingHourly / h.fundingHourly).toBeLessThan(2);
    expect(l.markPx).toBeCloseTo(61.682);
  });
  it("parses books from all three", async () => {
    mockFetch();
    await lighter.fetchMarkets();
    const [hb, pb, lb] = await Promise.all([hyperliquid.fetchBook("SOL"), pacifica.fetchBook("SOL"), lighter.fetchBook("SOL")]);
    for (const b of [hb, pb, lb]) { expect(b.bids[0][0]).toBeLessThan(b.asks[0][0]); expect(b.bids[0][1]).toBeGreaterThan(0); }
  });
});
