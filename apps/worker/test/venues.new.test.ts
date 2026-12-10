import { afterEach, describe, expect, it, vi } from "vitest";
import { arcusSnapshot, createArcus } from "../src/venues/arcus.js";
import { createPhoenix, phoenixTick } from "../src/venues/phoenix.js";
import { createTxflow } from "../src/venues/txflow.js";

// Trimmed real responses captured live 2026-12-10.
afterEach(() => vi.unstubAllGlobals());
const route = (table: [string, unknown][]) => {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${String(url)} ${init?.body ?? ""}`;
    const hit = table.find(([k]) => key.includes(k));
    if (!hit) throw new Error(`no fixture for ${key}`);
    return new Response(JSON.stringify(hit[1]), { status: 200 });
  });
  vi.stubGlobal("fetch", f);
  return f;
};

describe("TxFlow adapter", () => {
  const META = { success: true, code: 0, data: { universe: [
    { name: "BTC-USDC", baseCurrency: "BTC", index: 1, priceTick: "0.1", basePrecision: "0.0001", maxLeverage: 75, haltTrading: false, delisted: false },
    { name: "1000BONK-USDC", baseCurrency: "1000BONK", index: 77, priceTick: "0.000001", basePrecision: "1", maxLeverage: 10, haltTrading: false, delisted: false },
    { name: "CYPH-USDC", baseCurrency: "CYPH", index: 204, priceTick: "0.001", basePrecision: "1", maxLeverage: 20, haltTrading: true, delisted: false },
  ] } };
  const BOOK = { success: true, code: 0, data: { coin: "1000BONK-USDC", levels: [
    [{ px: "0.001862", sz: "12700", n: 1 }], [{ px: "0.001864", sz: "3204600", n: 1 }] ] } };
  const FRAME = { channel: "allAssetCtxs", data: { ctxs: [
    { coin: "1", ctx: { funding: "0.00125000", markPx: "47386.4", midPx: "47383.0", openInterest: "163.9690", nextFundingTime: 1796936400000 } },
    { coin: "77", ctx: { funding: "-0.00445", markPx: "0.001865", midPx: "0.001865", openInterest: "18810000" } },
    { coin: "204", ctx: { funding: "0", markPx: "1.5", openInterest: "0" } },
  ] } };
  class FakeWS {
    static sent: string[] = [];
    onopen?: () => void; onmessage?: (e: { data: string }) => void; onclose?: () => void; onerror?: () => void;
    constructor(public url: string) { setTimeout(() => this.onopen?.(), 0); }
    send(s: string) { FakeWS.sent.push(s); if (s.includes("subscribe")) setTimeout(() => this.onmessage?.({ data: JSON.stringify(FRAME) }), 0); }
    close() { /* no reconnect in tests */ }
  }

  it("streams all markets from allAssetCtxs, percent funding -> fraction, 1000x tokens per coin", async () => {
    route([['"perpMeta"', META]]);
    vi.stubGlobal("WebSocket", FakeWS);
    const tx = createTxflow("mainnet");
    const ms = await tx.fetchMarkets();
    tx.close();
    expect(FakeWS.sent[0]).toContain('"type":"allAssetCtxs"');
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.fundingHourly).toBeCloseTo(0.0000125, 10);
    expect(btc.midPx).toBe(47383);
    expect(btc.openInterestUsd).toBeCloseTo(163.969 * 47386.4, 1);
    const bonk = ms.find((m) => m.symbol === "BONK")!;
    expect(bonk.markPx).toBeCloseTo(0.000001865, 12);
    expect(bonk.openInterestUsd).toBeCloseTo(18810000 * 0.001865, 3);
    expect(ms.find((m) => m.symbol === "CYPH")!.marketOpen).toBe(false);
  });

  it("reads l2Book by numeric id and rescales 1000x levels", async () => {
    const f = route([['"perpMeta"', META], ['"l2Book"', BOOK]]);
    const tx = createTxflow("mainnet");
    const b = await tx.fetchBook("BONK");
    tx.close();
    expect(String(f.mock.calls[1][1]?.body)).toContain('"coin":"77"');
    expect((f.mock.calls[1][1]?.headers as Record<string, string>)["x-api-version"]).toBe("2026-08-16");
    expect(b.bids[0][0]).toBeCloseTo(0.000001862, 12);
    expect(b.bids[0][1]).toBe(12_700_000);
  });
});

describe("Phoenix adapter", () => {
  const MARKETS = [
    { symbol: "SOL", marketStatus: "active", tickSize: 100, baseLotsDecimals: 2, takerFee: 0.00035, makerFee: 0.00005, leverageTiers: [{ maxLeverage: 25 }] },
    { symbol: "kBONK", marketStatus: "paused", tickSize: 1, baseLotsDecimals: 0, takerFee: 0.00035, makerFee: 0.00005, leverageTiers: [{ maxLeverage: 5 }] },
  ];
  const STATS = { markets: [
    { symbol: "SOL", mark_price: 59.16, oracle_price: 59.15, open_interest: 27694.1, day_volume_usd: 2547015.1, current_funding_rate: 0.00127502629404 },
    { symbol: "kBONK", mark_price: 0.001866, open_interest: 22000000, day_volume_usd: 8515, current_funding_rate: 0.00107 },
  ] };
  const RATES = { marketId: 1, symbol: "SOL", rates: [
    { timestamp: 1796929200, fundingRatePercentage: "0.001184" }, { timestamp: 1796925600, fundingRatePercentage: "0.001352" } ] };

  it("percent funding, per-coin prices, paused status, tick from lots", async () => {
    route([["/exchange/markets", MARKETS], ["/stats/latest", STATS]]);
    const px = createPhoenix();
    const ms = await px.fetchMarkets();
    const sol = ms.find((m) => m.symbol === "SOL")!;
    expect(sol.fundingHourly).toBeCloseTo(0.0000127502629, 12);
    expect(sol.openInterestUsd).toBeCloseTo(27694.1 * 59.16, 1);
    const bonk = ms.find((m) => m.symbol === "BONK")!;
    expect(bonk.markPx).toBeCloseTo(0.000001866, 12);
    expect(bonk.marketOpen).toBe(false);
    expect(phoenixTick(MARKETS[0])).toBeCloseTo(0.01, 12);
    expect(px.marketInfo("SOL")).toMatchObject({ lot: 0.01, maxLeverage: 25, takerFee: 0.00035 });
  });

  it("funding history in seconds/percent -> ms/fraction, oldest first", async () => {
    route([["/exchange/markets", MARKETS], ["/v1/funding/SOL/rates", RATES]]);
    const h = await createPhoenix().fetchFundingHistory!("SOL", 2);
    expect(h).toEqual([{ ts: 1796925600000, hourly: 0.00001352 }, { ts: 1796929200000, hourly: 0.00001184 }]);
  });
});

describe("Arcus adapter", () => {
  const BTC = { marketDisplayName: "BTC-USD", marketId: 1, status: "ONLINE", markPrice: "47424.8", oraclePrice: "47416",
    fundingRate: "0.0000125", nextFundingRate: "0.000013", nextFundingAt: 1796936400, openInterest: "87.30948617",
    volume24hNotional: "22913175.31", tickSize: "0.1", stepSize: "0.00000001", minOrderSize: "0.0001", minOrderNotional: "5",
    initialMarginFraction: "0.025", effectiveMakerFeePpm: 150, effectiveTakerFeePpm: 450 };
  const MARKETS = { markets: [
    BTC,
    { ...BTC, marketDisplayName: "PEPE-USD", marketId: 50, status: "OFFLINE", markPrice: "0.00483", openInterest: "0" },
    { ...BTC, marketDisplayName: "KPEPE-USD", marketId: 51, status: "ONLINE", markPrice: "0.003624", openInterest: "5567437.397" },
    { ...BTC, marketDisplayName: "NEW-USD", marketId: 99, status: "ONLINE", markPrice: "0" },
  ] };
  const BOOK = { bids: [["47422.9", "0.00379556"]], asks: [["47423", "1.60526344"]] };
  const HIST = { fundingRates: [
    { marketId: 1, fundingRate: "0.0000125", time: 1796932800000000 }, { marketId: 1, fundingRate: "0.00001", time: 1796929200000000 } ], total: 1 };

  it("fraction funding with forecast, 1/IMF leverage, ONLINE duplicate wins, zero mark skipped", async () => {
    route([["/v1/markets", MARKETS]]);
    const ar = createArcus("mainnet");
    const ms = await ar.fetchMarkets();
    expect(ms.map((m) => m.symbol).sort()).toEqual(["BTC", "PEPE"]);
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.fundingHourly).toBe(0.0000125);
    expect(btc.nextFundingHourly).toBe(0.000013);
    expect(btc.nextFundingTs).toBe(1796936400000);
    expect(ms.find((m) => m.symbol === "PEPE")!.markPx).toBeCloseTo(0.000003624, 12);
    expect(ar.marketInfo("BTC")).toMatchObject({ maxLeverage: 40, minOrderUsd: 5, makerFee: 0.00015, takerFee: 0.00045 });
    expect(arcusSnapshot({ ...BTC, status: "POST_ONLY" }, "arcus", 0)!.marketOpen).toBe(false);
  });

  it("book and microsecond funding history", async () => {
    const f = route([["/v1/markets", MARKETS], ["/l2OrderBook/BTC-USD", BOOK], ["/v1/fundingRates", HIST]]);
    const ar = createArcus("mainnet");
    const b = await ar.fetchBook("BTC");
    expect(b.bids[0]).toEqual([47422.9, 0.00379556]);
    const h = await ar.fetchFundingHistory!("BTC", 2);
    expect(h.map((x) => x.ts)).toEqual([1796929200000, 1796932800000]);
    expect(String(f.mock.calls.at(-1)![0])).toMatch(/from=\d{16}&to=\d{16}/);
  });
});
