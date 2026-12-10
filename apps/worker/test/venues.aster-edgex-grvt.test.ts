import { afterEach, describe, expect, it, vi } from "vitest";
import { asterHistory, asterMarkets, createAster } from "../src/venues/aster.js";
import { createEdgex, edgexSnapshot } from "../src/venues/edgex.js";
import { createGrvt, grvtSnapshot } from "../src/venues/grvt.js";
import { RollingCache } from "../src/venues/rolling.js";

// Trimmed real responses captured live 2026-12-10 (fapi.asterdex.com, edgex-prod-v2.edgex.exchange, market-data.grvt.io).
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

describe("RollingCache", () => {
  it("fetches unseen keys first, then the stalest past ttl, a batch at a time; failures keep the old value", async () => {
    let fail = false;
    const seen: string[] = [];
    const c = new RollingCache<number>(async (k) => { seen.push(k); if (fail) throw new Error("x"); return k.length; }, { perCall: 2, concurrency: 2, ttlMs: 1000 });
    await c.refresh(["a", "bb", "ccc"], undefined, 0);
    expect(seen).toEqual(["a", "bb"]);
    await c.refresh(["a", "bb", "ccc"], undefined, 0);
    expect(seen.at(-1)).toBe("ccc");
    expect(c.get("ccc")).toBe(3);
    fail = true;
    await c.refresh(["a", "bb", "ccc"], undefined, Date.now() + 5000);
    expect(c.get("a")).toBe(1);
  });
});

describe("Aster adapter", () => {
  const INFO = { symbols: [
    { symbol: "BTCUSDT", baseAsset: "BTC", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL" },
    { symbol: "HYPEUSDT", baseAsset: "HYPE", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL" },
    { symbol: "1000PEPEUSDT", baseAsset: "1000PEPE", quoteAsset: "USDT", status: "TRADING", contractType: "PERPETUAL" },
    { symbol: "MBLUSDT", baseAsset: "MBL", quoteAsset: "USDT", status: "PENDING_TRADING", contractType: "" },
    { symbol: "TONUSDT", baseAsset: "TON", quoteAsset: "USDT", status: "SETTLING", contractType: "PERPETUAL" },
    { symbol: "BTCUSD1", baseAsset: "BTC", quoteAsset: "USD1", status: "TRADING", contractType: "PERPETUAL" },
    { symbol: "BTCU", baseAsset: "BTC", quoteAsset: "U", status: "TRADING", contractType: "PERPETUAL" },
  ] };
  const PREMIUM = [
    { symbol: "1000PEPEUSDT", markPrice: "0.00364156", lastFundingRate: "0.00010000", nextFundingTime: 1796947200000 },
    { symbol: "BTCUSD1", markPrice: "47407.14115237", lastFundingRate: "0.00010000", nextFundingTime: 1796947200000 },
    { symbol: "BTCUSDT", markPrice: "47358.82409421", lastFundingRate: "0.00008162", nextFundingTime: 1796947200000 },
    { symbol: "HYPEUSDT", markPrice: "60.58800000", lastFundingRate: "-0.00006369", nextFundingTime: 1796947200000 },
    { symbol: "TONUSDT", markPrice: "1.2", lastFundingRate: "0", nextFundingTime: 1796947200000 },
  ];
  const FUNDING_INFO = [{ symbol: "BTCUSDT", fundingIntervalHours: 8 }, { symbol: "HYPEUSDT", fundingIntervalHours: 4 }, { symbol: "1000PEPEUSDT", fundingIntervalHours: 8 }];
  const TICKERS = [{ symbol: "1000PEPEUSDT", quoteVolume: "305352.5800000" }, { symbol: "BTCUSDT", quoteVolume: "524956393.76" }, { symbol: "HYPEUSDT", quoteVolume: "14102937.34000" }];
  const OI_BTC = { symbol: "BTCUSDT", openInterest: "5375.037", time: 1796939794087 };
  const OI_PEPE = { symbol: "1000PEPEUSDT", openInterest: "66588624", time: 1796940014652 };
  const OI_HYPE = { symbol: "HYPEUSDT", openInterest: "53680.99", time: 1796940559521 };
  const BOOK = { lastUpdateId: 703619759245, bids: [["0.0036338", "360010"], ["0.0036337", "360044"]], asks: [["0.0036351", "21438"], ["0.0036353", "21438"]] };
  const HIST = [
    { symbol: "HYPEUSDT", fundingTime: 1796904000000, fundingRate: "0.00005000" },
    { symbol: "HYPEUSDT", fundingTime: 1796918400000, fundingRate: "0.00004269" },
    { symbol: "HYPEUSDT", fundingTime: 1796932800000, fundingRate: "-0.00009975" },
  ];
  const all = (): [string, unknown][] => [["/exchangeInfo", INFO], ["/fundingInfo", FUNDING_INFO], ["/premiumIndex", PREMIUM], ["/ticker/24hr", TICKERS],
    ["openInterest?symbol=BTCUSDT", OI_BTC], ["openInterest?symbol=1000PEPEUSDT", OI_PEPE], ["openInterest?symbol=HYPEUSDT", OI_HYPE],
    ["/depth?symbol=1000PEPEUSDT", BOOK], ["/fundingRate?symbol=HYPEUSDT", HIST]];

  it("keeps live perps only, USDT over USD1/U duplicates", () => {
    const m = asterMarkets(INFO.symbols);
    expect([...m.keys()].sort()).toEqual(["BTC", "HYPE", "PEPE"]);
    expect(m.get("BTC")!.symbol).toBe("BTCUSDT");
  });

  it("per-interval fraction -> hourly, 1000x scaling, OI base x mark", async () => {
    route(all());
    const ms = await createAster("https://x").fetchMarkets();
    expect(ms.map((m) => m.symbol).sort()).toEqual(["BTC", "HYPE", "PEPE"]);
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.fundingHourly).toBeCloseTo(0.00008162 / 8, 12);
    expect(btc.fundingIntervalHours).toBe(8);
    expect(btc.nextFundingTs).toBe(1796947200000);
    expect(btc.openInterestUsd).toBeCloseTo(5375.037 * 47358.82409421, 0);
    expect(btc.volume24hUsd).toBe(524956393.76);
    expect(btc.marketOpen).toBe(true);
    const hype = ms.find((m) => m.symbol === "HYPE")!;
    expect(hype.fundingHourly).toBeCloseTo(-0.00006369 / 4, 12);
    expect(hype.fundingIntervalHours).toBe(4);
    const pepe = ms.find((m) => m.symbol === "PEPE")!;
    expect(pepe.markPx).toBeCloseTo(0.00000364156, 14);
    expect(pepe.openInterestUsd).toBeCloseTo(66588624 * 0.00364156, 2);
  });

  it("book in per-unit terms and history oldest first with the interval from settlement gaps", async () => {
    route(all());
    const a = createAster("https://x");
    const b = await a.fetchBook("PEPE");
    expect(b.bids[0][0]).toBeCloseTo(0.0000036338, 14);
    expect(b.bids[0][1]).toBe(360010000);
    const h = await a.fetchFundingHistory!("HYPE", 12);
    expect(h.map((x) => x.ts)).toEqual([1796904000000, 1796918400000, 1796932800000]);
    expect(h[2].hourly).toBeCloseTo(-0.00009975 / 4, 12);
    // A 1h gap after 8h settlements is read as a 1h interval.
    expect(asterHistory([{ fundingTime: 0, fundingRate: "0.0008" }, { fundingTime: 3_600_000, fundingRate: "0.0001" }], 8).map((x) => x.hourly))
      .toEqual([0.0001, 0.0001]);
  });
});

describe("edgeX adapter", () => {
  const BTC = { contractId: "30000001", contractName: "BTCUSDC", enableTrade: true, enableDisplay: true, enableOpenPosition: true, isStock: false, isFx: false, fundingRateIntervalMin: "240" };
  const META = { code: "SUCCESS", data: { contractList: [
    BTC,
    { contractId: "30000012", contractName: "AAPLUSDC", enableTrade: true, enableDisplay: true, enableOpenPosition: true, isStock: true, isFx: false, fundingRateIntervalMin: "240" },
    { contractId: "30000034", contractName: "SNDKUSDC", enableTrade: true, enableDisplay: false, enableOpenPosition: true, isStock: true, isFx: false, fundingRateIntervalMin: "240" },
    { contractId: "30000046", contractName: "1000PEPEUSDC", enableTrade: true, enableDisplay: true, enableOpenPosition: true, isStock: false, isFx: false, fundingRateIntervalMin: "240" },
  ] } };
  const FUNDING = { code: "SUCCESS", data: [
    { contractId: "30000001", markPrice: "47338.947680529833811572", fundingRate: "0.00005000", forecastFundingRate: "0.00005000", fundingTime: "1796932800000", fundingRateIntervalMin: "240" },
    { contractId: "30000046", markPrice: "0.00363613010701383", fundingRate: "0.00005000", forecastFundingRate: "0.00005000", fundingTime: "1796932800000", fundingRateIntervalMin: "240" },
    { contractId: "30000012", markPrice: "341.367216649774141856", fundingRate: "-0.00047715", forecastFundingRate: "-0.0004904", fundingTime: "1796932800000", fundingRateIntervalMin: "240" },
  ] };
  const CMC = [
    { ticker_id: "BTC-USDC", bid: 47380.0, ask: 47380.7, USD_volume: 156536075.1881, open_interest_usd: 116584459.88, long_open_interest_usd: 58292229.94 },
    { ticker_id: "AAPL-USDC", bid: 341.2, ask: 341.57, USD_volume: 54587.8201, open_interest_usd: 76476.6855, long_open_interest_usd: 38238.34275 },
    { ticker_id: "1000PEPE-USDC", bid: 0.0036323, ask: 0.003633, USD_volume: 76760.15503, open_interest_usd: 163981.47691, long_open_interest_usd: 81990.738455 },
  ];
  const STATUS = { code: "SUCCESS", data: { contractId: 30000012, force: false, limitHighPrice: "358.6083617169", limitLowPrice: "324.4551844105", markPrice: "341.5317730637", status: false } };
  const DEPTH = { code: "SUCCESS", data: [{ contractId: "30000046", contractName: "1000PEPEUSDC", level: 15,
    asks: [{ price: "0.0036316", size: "1099100" }, { price: "0.0036318", size: "1359300" }], bids: [{ price: "0.0036312", size: "954100" }] }] };
  const HIST = { code: "SUCCESS", data: { dataList: [
    { contractId: "30000001", fundingTime: "1796932800000", fundingRate: "0.00005000", isSettlement: true, fundingRateIntervalMin: "240" },
    { contractId: "30000001", fundingTime: "1796889600000", fundingRate: "-0.00005543", isSettlement: true, fundingRateIntervalMin: "240" },
  ], nextPageOffsetData: "" } };
  const all = (): [string, unknown][] => [["/meta/getMetaData", META], ["/funding/getLatestFundingRate", FUNDING], ["/cmc/getContracts", CMC],
    ["/quote/getMarketStatus?contractId=30000012", STATUS], ["/quote/getDepth?contractId=30000046", DEPTH], ["/funding/getFundingRatePage?contractId=30000001", HIST]];

  it("bulk funding (fraction per 4h), one-sided OI from the CMC feed, hidden contracts skipped, stock session", async () => {
    const f = route(all());
    const ms = await createEdgex("https://x").fetchMarkets();
    expect(ms.map((m) => m.symbol).sort()).toEqual(["AAPL", "BTC", "PEPE"]);
    expect(f.mock.calls.some(([u]) => String(u).includes("getLatestFundingRate?contractId=30000001,30000012,30000046"))).toBe(true);
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.fundingHourly).toBeCloseTo(0.0000125, 12);
    expect(btc.fundingIntervalHours).toBe(4);
    expect(btc.nextFundingTs).toBe(1796947200000);
    expect(btc.openInterestUsd).toBe(58292229.94);
    expect(btc.volume24hUsd).toBe(156536075.1881);
    expect(btc.midPx).toBeCloseTo(47380.35, 6);
    expect(btc.marketOpen).toBe(true);
    const pepe = ms.find((m) => m.symbol === "PEPE")!;
    expect(pepe.markPx).toBeCloseTo(0.00000363613010701383, 15);
    expect(ms.find((m) => m.symbol === "AAPL")!.marketOpen).toBe(false); // getMarketStatus status:false (US closed)
    expect(edgexSnapshot({ ...BTC, enableOpenPosition: false }, FUNDING.data[0], "edgex", 0)!.marketOpen).toBe(false);
    expect(edgexSnapshot({ ...BTC, isStock: true }, FUNDING.data[0], "edgex", 0)!.marketOpen).toBe(false); // status unknown yet
  });

  it("book scaled per unit, settlement history oldest first", async () => {
    route(all());
    const e = createEdgex("https://x");
    const b = await e.fetchBook("PEPE");
    expect(b.asks[0][0]).toBeCloseTo(0.0000036316, 14);
    expect(b.asks[0][1]).toBe(1099100000);
    const h = await e.fetchFundingHistory!("BTC", 168);
    expect(h).toEqual([{ ts: 1796889600000, hourly: -0.00005543 / 4 }, { ts: 1796932800000, hourly: 0.00005 / 4 }]);
  });
});

describe("GRVT adapter", () => {
  const INSTRUMENTS = { result: [
    { instrument: "BTC_USDT_Perp", base: "BTC", quote: "USDT", kind: "PERPETUAL", status: "ACTIVE", funding_interval_hours: 8, tick_size: "0.1", min_size: "0.001" },
    { instrument: "HYPE_USDT_Perp", base: "HYPE", quote: "USDT", kind: "PERPETUAL", status: "ACTIVE", funding_interval_hours: 4, tick_size: "0.001", min_size: "0.01" },
    { instrument: "KPEPE_USDT_Perp", base: "KPEPE", quote: "USDT", kind: "PERPETUAL", status: "ACTIVE", funding_interval_hours: 8, tick_size: "0.0000001", min_size: "1.0" },
  ] };
  const T_BTC = { result: { event_time: "1796940317197781566", instrument: "BTC_USDT_Perp", mark_price: "47394.500014228", mid_price: "47394.45", funding_rate: "0.01",
    next_funding_time: "1796947200000000000", open_interest: "2526.920333859", buy_volume_24h_q: "43693461.6743", sell_volume_24h_q: "44491601.9437", status: "ACTIVE" } };
  const T_PEPE = { result: { event_time: "1796940319061534720", instrument: "KPEPE_USDT_Perp", mark_price: "0.003634899", mid_price: "0.00363545", funding_rate: "-0.0044",
    next_funding_time: "1796947200000000000", open_interest: "234376759.0", buy_volume_24h_q: "1064975.193225", sell_volume_24h_q: "1061001.480232", status: "ACTIVE" } };
  const T_HYPE = { result: { event_time: "1796940318500000000", instrument: "HYPE_USDT_Perp", mark_price: "60.563516394", mid_price: "60.567", funding_rate: "0.0017",
    next_funding_time: "1796947200000000000", open_interest: "76641.6", buy_volume_24h_q: "16372235.75595", sell_volume_24h_q: "16567700.986", status: "ACTIVE" } };
  const BOOK = { result: { event_time: "1796940336700000000", instrument: "KPEPE_USDT_Perp",
    bids: [{ price: "0.0036361", size: "99554.0", num_orders: 1 }], asks: [{ price: "0.0036369", size: "43717.0", num_orders: 1 }] } };
  const FUND = { result: [
    { instrument: "BTC_USDT_Perp", funding_rate: "0.0063", funding_time: "1796918400000000000", mark_price: "47223.156906958", funding_interval_hours: 8 },
    { instrument: "BTC_USDT_Perp", funding_rate: "0.01", funding_time: "1796889600000000000", mark_price: "48471.509747169", funding_interval_hours: 8 },
  ], next: "" };
  const all = (): [string, unknown][] => [["/full/v1/instruments", INSTRUMENTS], ['/full/v1/ticker {"instrument":"BTC_USDT_Perp"}', T_BTC],
    ['/full/v1/ticker {"instrument":"KPEPE_USDT_Perp"}', T_PEPE], ['/full/v1/ticker {"instrument":"HYPE_USDT_Perp"}', T_HYPE],
    ["/full/v1/book", BOOK], ["/full/v1/funding", FUND]];

  it("percent per native interval -> hourly fraction, KPEPE x1000, buy+sell volume, ticker time", async () => {
    route(all());
    const ms = await createGrvt("https://x").fetchMarkets();
    expect(ms.map((m) => m.symbol).sort()).toEqual(["BTC", "HYPE", "PEPE"]);
    const btc = ms.find((m) => m.symbol === "BTC")!;
    expect(btc.fundingHourly).toBeCloseTo(0.0001 / 8, 12); // 0.01% per 8h
    expect(btc.fundingIntervalHours).toBe(8);
    expect(btc.nextFundingTs).toBe(1796947200000);
    expect(btc.openInterestUsd).toBeCloseTo(2526.920333859 * 47394.500014228, 0);
    expect(btc.volume24hUsd).toBeCloseTo(88185063.618, 2);
    expect(btc.ts).toBeCloseTo(1796940317197.78, 0);
    expect(ms.find((m) => m.symbol === "HYPE")!.fundingHourly).toBeCloseTo(0.000017 / 4, 12);
    const pepe = ms.find((m) => m.symbol === "PEPE")!;
    expect(pepe.markPx).toBeCloseTo(0.000003634899, 15);
    expect(pepe.openInterestUsd).toBeCloseTo(234376759 * 0.003634899, 2);
    const off = grvtSnapshot(INSTRUMENTS.result[0], { ...T_BTC.result, status: "HALTED" }, "grvt", 0)!;
    expect(off.marketOpen).toBe(false);
  });

  it("book scaled per unit, funding history percent per interval, oldest first", async () => {
    const f = route(all());
    const g = createGrvt("https://x");
    const b = await g.fetchBook("PEPE");
    expect(b.bids[0][0]).toBeCloseTo(0.0000036361, 14);
    expect(b.bids[0][1]).toBe(99554000);
    expect(b.ts).toBe(1796940336700);
    const h = await g.fetchFundingHistory!("BTC", 24);
    expect(h.map((x) => x.ts)).toEqual([1796889600000, 1796918400000]);
    expect(h[1].hourly).toBeCloseTo(0.000063 / 8, 12);
    expect(String(f.mock.calls.at(-1)![1]?.body)).toMatch(/"start_time":"\d{19}"/);
  });
});
