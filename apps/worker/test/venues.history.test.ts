import { afterEach, describe, expect, it, vi } from "vitest";
import { hyperliquid } from "../src/venues/hyperliquid.js";
import { pacifica } from "../src/venues/pacifica.js";
import { lighter } from "../src/venues/lighter.js";
import { backpack } from "../src/venues/extra.js";

// Real shapes captured 2026-12-07. Each venue reports history in different units; all must come out per-hour, oldest first.
const FIX: [string, unknown][] = [
  ["funding_rate/history", { success: true, error: null, data: [
    { funding_rate: "0.0000125", next_funding_rate: "0.0000125", oracle_price: "61.08", created_at: 1796608803593 },
    { funding_rate: "0.000011", next_funding_rate: "0.0000125", oracle_price: "60.75", created_at: 1796605203593 },
  ], has_more: true, next_cursor: "x" }],
  ["fundings?", { code: 200, resolution: "1h", fundings: [
    { timestamp: 1796598000, value: "0.00072722", rate: "0.0012", direction: "long" },
    { timestamp: 1796601600, value: "0.0006", rate: "0.0010", direction: "short" },
  ] }],
  ["orderBookDetails", { code: 200, order_book_details: [{ market_id: 2, symbol: "SOL", mark_price: "61.68", last_trade_price: 61.67, open_interest: 1, daily_quote_token_volume: 1 }] }],
  ["funding-rates", { code: 200, funding_rates: [{ exchange: "lighter", market_id: 2, rate: 0.000096, symbol: "SOL" }] }],
  ["fundingRates?", [
    { fundingRate: "-0.000022608", intervalEndTimestamp: "2026-12-07T03:00:00", symbol: "SOL_USDC_PERP" },
    { fundingRate: "-0.000022123", intervalEndTimestamp: "2026-12-07T02:00:00", symbol: "SOL_USDC_PERP" },
  ]],
  ["markPrices", [{ symbol: "SOL_USDC_PERP", markPrice: "61.46", fundingRate: "-0.0000225" }]],
];
const HL_HIST = [{ coin: "SOL", fundingRate: "0.0000006263", premium: "-0.0005", time: 1796605200052 }, { coin: "SOL", fundingRate: "0.000003168", premium: "-0.0005", time: 1796608800073 }];

afterEach(() => vi.unstubAllGlobals());
const mockFetch = () => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  const body = String(url).includes("hyperliquid") ? HL_HIST : FIX.find(([k]) => String(url).includes(k))?.[1];
  if (body === undefined) throw new Error(`no fixture for ${url}`);
  return new Response(JSON.stringify(body), { status: 200 });
}));
const ordered = (rows: { ts: number }[]) => rows.every((r, i) => i === 0 || r.ts > rows[i - 1].ts);

describe("funding history loaders", () => {
  it("Hyperliquid: hourly as-is", async () => {
    mockFetch();
    const rows = await hyperliquid.fetchFundingHistory!("SOL", 24);
    expect(rows[1].hourly).toBeCloseTo(0.000003168, 12);
    expect(ordered(rows)).toBe(true);
  });
  it("Pacifica: hourly, reversed to oldest first", async () => {
    mockFetch();
    const rows = await pacifica.fetchFundingHistory!("SOL", 24);
    expect(rows[0].hourly).toBeCloseTo(0.000011, 12);
    expect(ordered(rows)).toBe(true);
  });
  it("Lighter: percent per hour with paying side -> signed fraction", async () => {
    mockFetch();
    await lighter.fetchMarkets();
    const rows = await lighter.fetchFundingHistory!("SOL", 24);
    expect(rows[0].hourly).toBeCloseTo(0.000012, 12);
    expect(rows[1].hourly).toBeCloseTo(-0.00001, 12);
    expect(rows[0].ts).toBe(1796598000 * 1000);
  });
  it("Backpack: hourly, UTC timestamps, oldest first", async () => {
    mockFetch();
    await backpack.fetchMarkets();
    const rows = await backpack.fetchFundingHistory!("SOL", 24);
    expect(rows[0].ts).toBe(Date.UTC(2026, 11, 7, 2));
    expect(rows[1].hourly).toBeCloseTo(-0.000022608, 12);
  });
});
